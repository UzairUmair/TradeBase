import { canonicalJson, utf8Bytes } from './canonical';
import { SyncFailure, type OutboxCommand, type SyncReceipt, type SyncScope } from './types';
import type { SyncDelivery } from './worker';

type Row = Record<string, unknown>;
export interface OperationEvidence {
  /** Posting-time rows, including chart/accounts and referenced invoice lines for returns. */
  tables: Record<string, readonly Row[]>;
  descendants?: readonly {
    operationId: string; commandType: string; result: unknown; payload: unknown; evidence: OperationEvidence;
  }[];
}
export interface ReceiptEffect { role: string; values: Row }
export interface IdentityBinding { role: string; entityType: string; localId: string }
export interface EntityMapping extends IdentityBinding { cloudId: string; operationId: string }
export interface PreparedSyncCommand {
  command: string; payload: Row; envelope: Row;
  expectedEffects: ReceiptEffect[];
  bindings: (IdentityBinding & { operationId: string })[];
  coveredOperationIds: string[];
}
export interface ProductionReceipt extends SyncReceipt {
  receiptVersion: 1 | 2;
  serverRevision: string;
  entityMappings: EntityMapping[];
  /** Authoritative shadow records; accepting these does not hydrate local financial tables. */
  serverRecords: unknown[];
}
export interface ProductionAdapterOptions {
  scope: SyncScope;
  assertCurrent(): void;
  eligibleBusinesses?(signal: AbortSignal): Promise<readonly string[]>;
  device(row: OutboxCommand): Promise<{ deviceId: string; deviceGeneration: number }>;
  evidence(row: OutboxCommand): Promise<OperationEvidence>;
  descendants(row: OutboxCommand): Promise<NonNullable<OperationEvidence['descendants']>>;
  resolve(row: OutboxCommand, entityType: string, localId: string): Promise<string>;
  loadPrepared(row: OutboxCommand): Promise<PreparedSyncCommand | null>;
  /** Atomically insert or compare-and-return an identical existing request. Never overwrite. */
  savePrepared(row: OutboxCommand, prepared: PreparedSyncCommand): Promise<PreparedSyncCommand>;
  /** Authenticated, bounded JSON RPC. Map HTTP failures to SyncFailure; honor abort. */
  request?(rpc: 'sync_post_command' | 'sync_command_receipt', args: Row, signal: AbortSignal): Promise<unknown>;
}

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
function fail(code: 'integrity' | 'unsupported' | 'authorization' = 'integrity'): never { throw new SyncFailure(code); }
function object(value: unknown): Row { if (!value || typeof value !== 'object' || Array.isArray(value)) fail(); return value as Row; }
function text(value: unknown): string { if (typeof value !== 'string') fail(); return value; }
function uuid(value: unknown): string { const id = text(value); if (!uuidPattern.test(id)) fail(); return id; }
function integer(value: unknown, min = 0): number { if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min) fail(); return value; }
function flag(value: unknown): boolean { if (![true, false, 0, 1].includes(value as boolean)) fail(); return value === true || value === 1; }
function pick(row: Row, keys: string[]): Row { return Object.fromEntries(keys.map(key => { if (row[key] === undefined) fail('unsupported'); return [key, row[key]]; })); }
function same(a: unknown, b: unknown): boolean { return canonicalJson(a) === canonicalJson(b); }
function ordered<T extends { role: string }>(rows: T[]): T[] {
  if (new Set(rows.map(row => row.role)).size !== rows.length) fail();
  return [...rows].sort((a, b) => a.role < b.role ? -1 : a.role > b.role ? 1 : 0);
}
function noText(row: Row, keys: string[]): void { if (keys.some(key => row[key] !== undefined && row[key] !== null && row[key] !== '')) fail('unsupported'); }

function purchaseItemsInPostingOrder(items: Row[], capturedItems: unknown): Row[] {
  if (!Array.isArray(capturedItems) || capturedItems.length !== items.length) return fail();
  const byInput = new Map<string, Row[]>();
  for (const item of items) {
    const key = canonicalJson([item.catalog_item_id, item.quantity_milli, item.unit_cost_minor, item.discount_minor, item.tax_rate_bps]);
    const group = byInput.get(key) ?? [];
    group.push(item);
    byInput.set(key, group);
  }
  // Local posting updates the catalog price on each line. SQLite evidence
  // row order is unspecified, so replay the original captured input order.
  return capturedItems.map(value => {
    const item = object(value);
    const key = canonicalJson([item.catalogItemId, item.quantityMilli, item.unitCostMinor, item.discountMinor ?? 0, item.taxRateBps ?? 0]);
    return byInput.get(key)?.pop() ?? fail();
  });
}

/** Opt-in delivery only: this class never enrolls a business or enables a device. */
export class ProductionAdapter implements SyncDelivery {
  private readonly scope: SyncScope;
  constructor(private readonly options: ProductionAdapterOptions) { this.scope = { ...options.scope }; }
  assertCurrent = (): void => { this.options.assertCurrent(); };
  eligibleBusinesses = (signal: AbortSignal): Promise<readonly string[]> => { this.assertCurrent(); return this.options.eligibleBusinesses?.(signal) ?? Promise.resolve([]); };
  private check(row: OutboxCommand, signal?: AbortSignal): void {
    this.assertCurrent();
    if (row.accountId !== this.scope.accountId || row.projectUrl !== this.scope.projectUrl) fail('authorization');
    if (signal?.aborted) throw new SyncFailure('network');
  }
  async prepare(row: OutboxCommand): Promise<PreparedSyncCommand> {
    this.check(row);
    if (row.payloadVersion !== 1 || !/^[a-f0-9]{64}$/.test(row.payloadHash)) fail('unsupported');
    const device = await this.options.device(row);
    uuid(device.deviceId); integer(device.deviceGeneration, 1);
    const saved = await this.options.loadPrepared(row);
    if (saved) { this.validatePrepared(row, saved, device); return saved; }
    const rawEvidence = await this.options.evidence(row);
    const evidence = { ...rawEvidence, descendants: await this.options.descendants(row) };
    const prepared = await this.build(row, evidence, device);
    this.check(row);
    const persisted = await this.options.savePrepared(row, prepared);
    if (!same(prepared, persisted)) fail();
    this.validatePrepared(row, persisted, device);
    return persisted;
  }
  private validatePrepared(row: OutboxCommand, prepared: PreparedSyncCommand, device: { deviceId: string; deviceGeneration: number }): void {
    this.check(row);
    const e = object(prepared.envelope);
    if (e.schemaVersion !== 1 || e.accountId !== row.accountId || e.businessId !== row.businessId || e.operationId !== row.operationId ||
      e.localCommandType !== row.commandType || e.payloadHash !== row.payloadHash || e.deviceId !== device.deviceId || e.deviceGeneration !== device.deviceGeneration) fail('authorization');
    if (!same(e.bindings, prepared.bindings.map(({ operationId: _, ...binding }) => binding))) fail();
    if (utf8Bytes(canonicalJson(prepared)) > 1024 * 1024) fail('unsupported');
  }
  async upload(row: OutboxCommand, signal: AbortSignal): Promise<unknown> {
    this.check(row, signal);
    const request = this.options.request;
    if (!request) fail('unsupported');
    const prepared = await this.prepare(row);
    const read = async () => {
      this.check(row, signal);
      const found = await request('sync_command_receipt', { business_id: row.businessId, operation_id: row.operationId,
        device_id: prepared.envelope.deviceId, device_generation: prepared.envelope.deviceGeneration }, signal);
      this.check(row, signal); return found;
    };
    // Always query first, including the first locally visible attempt after restore.
    const existing = await read();
    if (existing !== null) return { prepared, receipt: existing };
    this.check(row, signal);
    // This RPC returns the receipt it sealed in the posting transaction.
    const receipt = await request('sync_post_command', { business_id: row.businessId, operation_id: row.operationId,
      command: prepared.command, payload: prepared.payload, envelope: prepared.envelope }, signal);
    this.check(row, signal);
    if (receipt === null) fail();
    return { prepared, receipt };
  }
  async validate(row: OutboxCommand, rawReceipt: unknown, signal: AbortSignal): Promise<ProductionReceipt> {
    return this.reconcile(row, { prepared: await this.prepare(row), receipt: rawReceipt }, signal);
  }
  async reconcile(row: OutboxCommand, response: unknown, signal: AbortSignal): Promise<ProductionReceipt> {
    this.check(row, signal);
    const delivered = object(response);
    const prepared = await this.prepare(row);
    if (!same(delivered.prepared, prepared)) fail();
    const receipt = object(delivered.receipt);
    const usesLineIdentityV2 = prepared.bindings.some(binding => binding.role.startsWith('line:') || binding.role.startsWith('return_line:'));
    if (receipt.receiptVersion !== (usesLineIdentityV2 ? 2 : 1) || (usesLineIdentityV2 && receipt.identityVersion !== 2) ||
      receipt.accountId !== row.accountId || receipt.businessId !== row.businessId || receipt.operationId !== row.operationId ||
      receipt.command !== prepared.command || !same(receipt.payload, prepared.payload) || !same(receipt.envelope, prepared.envelope) || !receipt.result) fail();
    const revision = uuid(receipt.serverRevision);
    if (!Array.isArray(receipt.effects)) fail();
    const actualEffects = ordered(receipt.effects.map(value => {
      const effect = object(value);
      const role = text(effect.role);
      const values = object(effect.values);
      // Receipts sealed by 019/020 for earlier prepared commands may carry
      // this additional null column. All historical financial fields still match.
      if (receipt.receiptVersion === 1 && role.startsWith('item:') && values.client_line_id === null) {
        const expected = prepared.expectedEffects.find(item => item.role === role);
        if (expected && !Object.hasOwn(expected.values, 'client_line_id')) {
          const { client_line_id: _, ...legacyValues } = values;
          return { role, values: legacyValues };
        }
      }
      return { role, values };
    }));
    if (!same(actualEffects, ordered(prepared.expectedEffects))) throw new SyncFailure('integrity', 0, {field:'effects',expected:prepared.expectedEffects,actual:actualEffects});
    if (!Array.isArray(receipt.identities) || !Array.isArray(receipt.records)) fail();
    const identities = ordered(receipt.identities.map(value => {
      const identity = object(value); return { role: text(identity.role), entityType: text(identity.entityType), serverId: uuid(identity.serverId) };
    })).filter(identity => {
      // The v1 cash-sale receipt exposed the server's separate invoice child.
      // The local invoice already owns the root operation and cannot bind it twice.
      if (receipt.receiptVersion === 1 && prepared.command === 'cash_sale' && identity.role === 'invoice_operation' &&
        !prepared.bindings.some(binding => binding.role === 'invoice_operation')) {
        if (identity.entityType !== 'operation' || identity.serverId !== object(receipt.result).invoice_operation_id) fail();
        return false;
      }
      return true;
    });
    const identityKeys = identities.map(identity => `${identity.role}\u0000${identity.entityType}`);
    const bindingKeys = prepared.bindings.map(binding => `${binding.role}\u0000${binding.entityType}`);
    const bindingKeySet = new Set(bindingKeys);
    if (identities.length !== prepared.bindings.length || new Set(identityKeys).size !== identities.length ||
      new Set(bindingKeys).size !== prepared.bindings.length || !identityKeys.every(key => bindingKeySet.has(key))) fail('integrity');
    if (prepared.command === 'account_create') {
      const result = object(receipt.result);
      const accountId = identities.find(identity => identity.role === 'account')?.serverId;
      const accountRows = receipt.records.map(object).filter(record => record.table === 'financial_accounts');
      if (!accountId || result.id !== accountId || result.operation_id !== row.operationId || result.command !== prepared.command ||
        result.total_minor !== 0 || accountRows.length !== 1) fail();
      const account = object(accountRows[0]!.row);
      if (account.id !== accountId || account.business_id !== row.businessId || account.name !== prepared.payload.name ||
        account.account_type !== prepared.payload.account_type || account.ledger_key !== 'cash' || account.archived_at !== null) fail();
    }
    if (prepared.command === 'account_transfer') {
      const result = object(receipt.result);
      const journalId = identities.find(identity => identity.role === 'journal')?.serverId;
      const transferId = identities.find(identity => identity.role === 'transfer')?.serverId;
      const journals = receipt.records.map(object).filter(record => record.table === 'journal_entries');
      if (!journalId || transferId !== journalId || result.id !== journalId || result.journal_id !== journalId ||
        result.operation_id !== row.operationId || result.command !== prepared.command ||
        result.total_minor !== prepared.payload.amount_minor || journals.length !== 1) fail();
      const journal = object(journals[0]!.row);
      if (journal.id !== journalId || journal.operation_id !== row.operationId || journal.business_id !== row.businessId ||
        journal.source_type !== 'account_transfer' || journal.state !== 'posted' || journal.transaction_date !== prepared.payload.transaction_date) fail();
    }
    const mappings = prepared.bindings.map(binding => {
      const identity = identities.find(item => item.role === binding.role && item.entityType === binding.entityType);
      if (!identity) fail();
      return { ...binding, cloudId: identity.serverId };
    });
    this.check(row, signal);
    return { accountId: row.accountId, projectUrl: row.projectUrl, businessId: row.businessId, operationId: row.operationId,
      payloadHash: row.payloadHash, commitReference: revision, result: receipt.result, coveredOperationIds: prepared.coveredOperationIds,
      entityMappings: mappings, serverRevision: revision, receiptVersion: usesLineIdentityV2 ? 2 : 1, serverRecords: receipt.records };
  }

  private async build(row: OutboxCommand, evidence: OperationEvidence & { descendants: NonNullable<OperationEvidence['descendants']> }, device: { deviceId: string; deviceGeneration: number }): Promise<PreparedSyncCommand> {
    const input = object(JSON.parse(row.payloadJson));
    if (canonicalJson(input) !== row.payloadJson) fail();
    const result = object(JSON.parse(row.localResultJson));
    uuid(row.businessId); uuid(row.operationId);
    const bindings: PreparedSyncCommand['bindings'] = [];
    const effects: ReceiptEffect[] = [];
    const add = (role: string, values: Row) => { effects.push({ role, values }); };
    const bind = (role: string, entityType: string, localId: unknown, operationId = row.operationId) => bindings.push({ role, entityType, localId: text(localId), operationId });
    bind('operation', 'operation', row.operationId);
    const ref = async (kind: string, value: unknown): Promise<string> => {
      const mapped = await this.options.resolve(row, kind, text(value));
      if (!mapped) fail('unsupported'); return uuid(mapped);
    };
    const nullableRef = async (kind: string, value: unknown) => value === null || value === undefined ? null : ref(kind, value);
    const allEvidence = [evidence, ...evidence.descendants.map(child => child.evidence)];
    const rows = (table: string): Row[] => {
      const unique = new Map<string, Row>();
      for (const source of allEvidence) for (const record of source.tables[table] ?? []) {
        const key = typeof record.id === 'string' ? record.id : canonicalJson(record);
        const previous = unique.get(key);
        if (previous && !same(previous, record)) fail(); unique.set(key, record);
      }
      return [...unique.values()];
    };
    const one = (table: string, id: unknown): Row => { const found = rows(table).filter(value => value.id === id); if (found.length !== 1) fail('unsupported'); return found[0]!; };
    const own = (table: string): Row[] => rows(table).filter(value => value.operation_id === row.operationId);
    const master = async (kind: string, source: Row): Promise<Row> => {
      if (source.archived_at !== null && source.archived_at !== undefined) fail('unsupported');
      if (kind === 'customer' || kind === 'supplier') {
        const value = pick(source, ['name','code','contact_person','phone','email','address','city','notes', ...(kind === 'customer' ? ['credit_limit_minor','credit_days'] : ['payment_terms_days'])]);
        return { ...value, category_id: await nullableRef('category', source.category_id), archived_at: null, ...(kind === 'customer' ? { is_walk_in: false } : {}) };
      }
      const value = pick(source, ['name','sku','barcode','description','image_uri','purchase_price_minor','retail_price_minor','wholesale_price_minor','minimum_price_minor','tax_rate_bps','low_stock_milli']);
      const kindValue = text(source.item_type);
      if (!['product','service'].includes(kindValue) || flag(source.tracks_inventory) !== (kindValue === 'product') || source.image_uri) fail('unsupported');
      return { ...value, kind: kindValue, tracks_inventory: flag(source.tracks_inventory), category_id: await nullableRef('category', source.category_id), unit_id: await nullableRef('unit', source.unit_id), archived_at: null };
    };
    let command: string;
    let payload: Row;
    const coveredOperationIds: string[] = [];
    if (row.commandType === 'business.create') {
      const b = one('businesses', row.businessId);
      if (evidence.descendants.length) fail('unsupported');
      bind('business','business',row.businessId);
      const profile = { owner_name: '', phone: '', email: '', address: '', city: '', country: 'Pakistan', timezone: 'Asia/Karachi',
        date_format: 'DD MMM YYYY', registration_no: '', ntn: '', strn: '', fiscal_year_start: '01-01', logo_uri: null,
        ...pick(b,['name','currency_code','owner_name','phone','email','address','city','country','timezone','fiscal_year_start','logo_uri']) };
      if (profile.logo_uri) fail('unsupported');
      const preferences = { prefix: b.invoice_prefix, notes: b.invoice_notes, terms: b.terms, tax_inclusive: false };
      const accounts = rows('financial_accounts'); const warehouses = rows('warehouses');
      if (accounts.length !== 1 || warehouses.length !== 1 || !flag(accounts[0]!.is_default) || !flag(warehouses[0]!.is_default)) fail('unsupported');
      const account = accounts[0]!; const warehouse = warehouses[0]!;
      if (account.account_type !== 'cash') fail('unsupported');
      bind('default_financial_account','financial_account',account.id); bind('default_warehouse','warehouse',warehouse.id);
      const wh = { ...pick(warehouse,['name','address','city']), is_default: true };
      add('business',pick(b,['name','currency_code']));
      add('default_financial_account',{ name: account.name, account_type: 'cash', ledger_key: 'cash', archived_at: null });
      add('default_warehouse',{ ...wh, archived_at: null });
      const units = rows('units').map(unit => { const role = `unit:${text(unit.short_name)}`; bind(role,'unit',unit.id); const fields = pick(unit,['name','short_name']); add(role,{...fields,archived_at:null}); return fields; });
      const categories = rows('categories').map(category => { const role = `category:${text(category.kind)}:${text(category.name)}`; bind(role,'category',category.id); const fields = pick(category,['name','kind']); add(role,{...fields,archived_at:null}); return fields; });
      add('settings',{ business_profile: profile, invoice_preferences: preferences, default_tax_rate_bps: b.default_tax_rate_bps,
        negative_stock_allowed: false, default_payment_method: 'cash', default_warehouse_id: '@default_warehouse', default_financial_account_id: '@default_financial_account' });
      command = 'business_init'; payload = { name: account.name, warehouse: wh, units, categories, profile, preferences, default_tax_rate_bps: b.default_tax_rate_bps };
    } else if (['customer.create','supplier.create','catalog.create'].includes(row.commandType)) {
      const kind = row.commandType === 'catalog.create' ? 'catalog_item' : row.commandType.split('.')[0]!;
      const source = one(kind === 'catalog_item' ? 'catalog_items' : `${kind}s`,result.id);
      const value = await master(kind,source);
      bind('entity',kind,source.id); add('entity',value);
      const { archived_at: _, is_walk_in: __, ...fields } = value;
      command = kind === 'catalog_item' ? 'catalog_create' : `${kind}_create`; payload = fields;
    } else if (row.commandType === 'account.create') {
      const name = text(input.name).trim();
      const type = text(input.type);
      const id = uuid(result.id);
      if (!name || !['cash', 'bank', 'wallet'].includes(type) || result.number !== name || result.totalMinor !== 0 ||
        evidence.descendants.length || rows('journal_entries').length || rows('stock_movements').length) fail();
      const accounts = rows('financial_accounts');
      // Older captures retained the immutable account input and result but had
      // no account row. Newly captured rows must match both before delivery.
      if (accounts.length && (accounts.length !== 1 || accounts[0]!.id !== id || accounts[0]!.name !== name ||
        accounts[0]!.account_type !== type || accounts[0]!.archived_at !== null || flag(accounts[0]!.is_default))) fail();
      command = 'account_create';
      payload = { name, account_type: type };
      bind('account', 'financial_account', id);
      add('account', { ...payload, ledger_key: 'cash', archived_at: null });
    } else {
      const date = text(input.transactionDate);
      payload = { transaction_date: date };
      const docKind = row.commandType === 'purchase.post' ? 'purchase' : row.commandType === 'invoice.post' ? 'invoice' : row.commandType === 'expense.post' ? 'expense' : row.commandType === 'sales_return.post' ? 'sales_return' : row.commandType === 'purchase_return.post' ? 'purchase_return' : null;
      let document: Row | null = null;
      let items: Row[] = [];
      if (docKind) {
        document = one(docKind === 'purchase' ? 'purchases' : docKind === 'invoice' ? 'invoices' : docKind === 'expense' ? 'expenses' : docKind === 'sales_return' ? 'sales_returns' : 'purchase_returns',result.id);
        if (document.operation_id !== row.operationId) fail();
        if (docKind === 'purchase' || docKind === 'invoice') {
          noText(document, docKind === 'purchase' ? ['notes','supplier_bill_no'] : ['notes','terms']);
          if (document.due_date && document.due_date !== date) fail('unsupported');
          if (docKind === 'purchase' && (integer(document.shipping_minor ?? 0) !== 0 || integer(document.charges_minor ?? 0) !== 0)) fail('unsupported');
          const party = await nullableRef(docKind === 'purchase' ? 'supplier' : 'customer',document[docKind === 'purchase' ? 'supplier_id' : 'customer_id']);
          const wh = await ref('warehouse',document.warehouse_id);
          items = rows(docKind === 'purchase' ? 'purchase_items' : 'invoice_items').filter(item => item[`${docKind}_id`] === document!.id);
          if (!items.length) fail('unsupported');
          if (docKind === 'purchase') items = purchaseItemsInPostingOrder(items, input.items);
          const wireItems = await Promise.all(items.map(async item => ({ line_id: uuid(item.id), catalog_item_id: await ref('catalog_item',item.catalog_item_id),
            quantity_milli: item.quantity_milli, unit_price_minor: item[docKind === 'purchase' ? 'unit_cost_minor' : 'unit_price_minor'],
            discount_minor: item.discount_minor, tax_rate_bps: item.tax_rate_bps, tax_inclusive: docKind === 'invoice' ? flag(item.tax_inclusive) : false })));
          // UUID remapping changes largest-remainder ties. Exact line effects below
          // catch that, but reject document discounts before delivery in this slice.
          if ((document.document_discount_minor ?? 0) !== 0) fail('unsupported');
          payload = { ...payload, party_id: party, warehouse_id: wh, items: wireItems,
            document_discount_minor: 0, shipping_minor: document.shipping_minor, charges_minor: document.charges_minor };
          command = docKind;
          if (docKind === 'invoice' && result.paymentId) {
            command = 'cash_sale'; const payment = one('payments',result.paymentId);
            payload.financial_account_id = await ref('financial_account',payment.financial_account_id);
            const children = evidence.descendants;
            if (children.length !== 1 || children[0]!.commandType !== 'payment.post' || object(children[0]!.result).id !== result.paymentId || children[0]!.evidence.descendants?.length) fail('unsupported');
            coveredOperationIds.push(children[0]!.operationId);
            bind('payment_operation','operation',children[0]!.operationId,children[0]!.operationId);
          } else if (!party) fail('unsupported');
          add('document',{ kind: docKind, party_type: party ? docKind === 'purchase' ? 'supplier' : 'customer' : null, party_id: party, warehouse_id: wh,
            original_id: null, transaction_date: date, total_minor: document.total_minor, state: 'posted', gross_minor: document.subtotal_minor,
            item_discount_minor: document[docKind === 'purchase' ? 'discount_minor' : 'item_discount_minor'], document_discount_minor: 0,
            subtotal_minor: docKind === 'purchase' ? integer(document.subtotal_minor) - integer(document.discount_minor) : items.reduce((sum,item) => sum + integer(item.taxable_minor),0),
            tax_minor: document.tax_minor, shipping_minor: document.shipping_minor, charges_minor: document.charges_minor, charge_tax_minor: 0 });
          const purchasePrices = new Map<string, number>();
          for (const item of items) {
            const catalog = await ref('catalog_item',item.catalog_item_id); const lineId = uuid(item.id); const role = `line:${lineId}`;
            bind(role,'document_item',item.id);
            add(role,{ catalog_item_id: catalog, original_item_id: null, client_line_id: lineId, quantity_milli: item.quantity_milli,
              unit_price_minor: item[docKind === 'purchase' ? 'unit_cost_minor' : 'unit_price_minor'],
              subtotal_minor: docKind === 'purchase' ? integer(item.gross_minor) - integer(item.discount_minor) : item.taxable_minor,
              tax_minor: item.tax_minor, total_minor: item.total_minor, cost_minor: docKind === 'purchase' ? item.total_minor : item.cost_minor,
              restock: false, gross_minor: item.gross_minor, item_discount_minor: item.discount_minor, document_discount_minor: 0,
              tax_rate_bps: item.tax_rate_bps, tax_inclusive: docKind === 'invoice' ? flag(item.tax_inclusive) : false, landed_charges_minor: 0 });
            if (docKind === 'purchase') purchasePrices.set(catalog,integer(item.unit_cost_minor));
          }
          for (const [catalog, purchasePrice] of purchasePrices) add(`purchase_price:${catalog}`,{purchase_price_minor:purchasePrice});
        } else if (docKind === 'expense') {
          noText(document,['payee','description']); if (document.category_id) fail('unsupported');
          const expenseAccount = one('chart_of_accounts',document.expense_account_id);
          if (expenseAccount.system_key !== 'other_expense') fail('unsupported');
          command = 'expense'; payload = {...payload, financial_account_id: await ref('financial_account',document.financial_account_id),amount_minor:document.amount_minor,reason:document.title};
          add('document',blankDocument('expense',date,document.amount_minor));
        } else if (docKind === 'sales_return') {
          // A return needs the original immutable line snapshots in evidence.
          command = 'sales_return'; const originalDoc = one('invoices',document.invoice_id);
          if (!document.customer_id || integer(document.refund_minor) !== 0) fail('unsupported');
          const returnItems = rows('sales_return_items').filter(item => item.return_id === document!.id);
          const wireItems: Row[] = [];
          for (const item of returnItems) {
            const original = one('invoice_items',item.invoice_item_id); const catalog = await ref('catalog_item',original.catalog_item_id);
            const originalId = await ref('document_item',item.invoice_item_id); const role = `return_line:${originalId}`;
            wireItems.push({invoice_item_id:originalId,quantity_milli:item.quantity_milli,restock:flag(item.restockable)});
            bind(role,'document_item',item.id);
            add(role,{catalog_item_id:catalog,original_item_id:originalId,client_line_id:null,quantity_milli:item.quantity_milli,unit_price_minor:original.unit_price_minor,
              subtotal_minor:item.subtotal_minor,tax_minor:item.tax_minor,total_minor:item.total_minor,cost_minor:item.cost_minor,restock:flag(item.restockable),
              gross_minor:null,item_discount_minor:null,document_discount_minor:null,tax_rate_bps:original.tax_rate_bps,tax_inclusive:flag(original.tax_inclusive),landed_charges_minor:null});
          }
          if (!wireItems.length) fail('unsupported');
          const originalId = await ref('invoice',document.invoice_id);
          payload = {...payload,invoice_id:originalId,items:wireItems};
          add('document',{...blankDocument('sales_return',date,document.total_minor), party_type:'customer',party_id:await ref('customer',document.customer_id),warehouse_id:await ref('warehouse',originalDoc.warehouse_id),original_id:originalId});
        } else {
          command = 'purchase_return'; const originalDoc = one('purchases',document.purchase_id);
          const returnItems = rows('purchase_return_items').filter(item => item.return_id === document!.id);
          const wireItems: Row[] = [];
          for (const item of returnItems) {
            const original = one('purchase_items',item.purchase_item_id); const catalog = await ref('catalog_item',original.catalog_item_id);
            const originalId = await ref('document_item',item.purchase_item_id); const role = `return_line:${originalId}`;
            wireItems.push({purchase_item_id:originalId,quantity_milli:item.quantity_milli});
            bind(role,'document_item',item.id);
            add(role,{catalog_item_id:catalog,original_item_id:originalId,client_line_id:null,quantity_milli:item.quantity_milli,
              unit_price_minor:original.unit_cost_minor,subtotal_minor:item.total_minor,tax_minor:0,total_minor:item.total_minor,
              cost_minor:integer(item.cost_minor),restock:false,gross_minor:null,item_discount_minor:null,document_discount_minor:null,
              tax_rate_bps:0,tax_inclusive:false,landed_charges_minor:null});
          }
          if (!wireItems.length) fail('unsupported');
          const originalId = await ref('purchase',document.purchase_id);
          payload = {...payload,purchase_id:originalId,items:wireItems};
          add('document',{...blankDocument('purchase_return',date,document.total_minor),party_type:'supplier',party_id:await ref('supplier',document.supplier_id),warehouse_id:await ref('warehouse',originalDoc.warehouse_id),original_id:originalId});
        }
        bind('document',docKind,document.id);
      } else if (row.commandType === 'capital.contribute') {
        command = 'owner_contribution'; payload = {...payload,financial_account_id:await ref('financial_account',input.financialAccountId),amount_minor:input.amountMinor};
      } else if (row.commandType === 'owner.adjust') {
        if (input.kind !== 'deposit' && input.kind !== 'withdrawal') fail('unsupported');
        command = input.kind === 'deposit' ? 'owner_contribution' : 'owner_withdrawal';
        const note = input.note === undefined ? '' : text(input.note).trim();
        payload = { ...payload, financial_account_id: await ref('financial_account', input.financialAccountId),
          amount_minor: integer(input.amountMinor, 1), ...(note ? { reason: note } : {}) };
      } else if (row.commandType === 'account.transfer') {
        command = 'account_transfer';
        const id = uuid(result.id);
        const amount = integer(input.amountMinor, 1);
        const from = await ref('financial_account', input.fromAccountId);
        const to = await ref('financial_account', input.toAccountId);
        if (from === to || result.totalMinor !== amount) fail();
        const transfers = rows('account_transfers');
        if (Object.hasOwn(evidence.tables, 'account_transfers')) {
          const transfer = one('account_transfers', id);
          if (transfers.length !== 1 || transfer.business_id !== row.businessId || transfer.operation_id !== row.operationId || transfer.from_account_id !== input.fromAccountId ||
            transfer.to_account_id !== input.toAccountId || transfer.amount_minor !== amount || transfer.transaction_date !== date) fail();
        }
        const note = input.note === undefined ? '' : text(input.note).trim();
        payload = { ...payload, from_account_id: from, to_account_id: to, amount_minor: amount, ...(note ? { reason: note } : {}) };
        bind('transfer', 'account_transfer', id);
      } else if (row.commandType === 'refund.post') {
        if (input.openingBalanceId) fail('unsupported');
        command = 'refund';
        payload = {transaction_date:date,party_type:text(input.partyType),party_id:await ref(text(input.partyType),input.partyId),
          financial_account_id:await ref('financial_account',input.financialAccountId),amount_minor:integer(input.amountMinor,1),allocations:[],opening_id:null};
      } else if (row.commandType === 'payment.post') {
        command = input.direction === 'in' ? 'receipt' : input.direction === 'out' ? 'supplier_payment' : fail('unsupported');
        if (!input.partyId) fail('unsupported');
      } else fail('unsupported');

      const paymentId = row.commandType === 'payment.post' || row.commandType === 'refund.post' ? result.id : result.paymentId;
      if (paymentId) {
        const payment = one('payments',paymentId);
        const child = evidence.descendants.find(value => object(value.result).id === paymentId);
        const paymentOperation = child?.operationId ?? row.operationId;
        if (payment.operation_id !== paymentOperation) fail();
        // Cash-sale generated note is represented by the compound operation.
        noText(payment,['method_reference']);
        if (command !== 'cash_sale') noText(payment,['note']);
        if (payment.payment_method !== (command === 'refund' ? 'other' : 'cash')) fail('unsupported');
        if (command === 'refund' && (payment.party_type !== input.partyType || payment.direction !== (input.partyType === 'customer' ? 'out' : 'in'))) fail();
        const party = await nullableRef(text(payment.party_type),payment.party_id);
        const account = await ref('financial_account',payment.financial_account_id);
        const allocations = rows('payment_allocations').filter(allocation => allocation.payment_id === paymentId);
        const wireAllocations: Row[] = [];
        for (const allocation of allocations) {
          const id = allocation.invoice_id ?? allocation.purchase_id;
          const ownDocument = document?.id === id;
          const cloudDoc = ownDocument ? '@document' : await ref(allocation.invoice_id ? 'invoice' : 'purchase',id);
          const role = `allocation:${ownDocument ? 'document' : cloudDoc}`;
          bind(role,'payment_allocation',allocation.id,paymentOperation);
          add(role,{document_id:cloudDoc,amount_minor:allocation.amount_minor});
          wireAllocations.push({document_id:cloudDoc,amount_minor:allocation.amount_minor});
        }
        bind('payment','payment',payment.id,paymentOperation);
        add('payment',{kind:command === 'refund' ? 'refund' : payment.direction === 'in' ? 'receipt' : 'supplier_payment',party_type:party ? payment.party_type : null,
          party_id:party,financial_account_id:account,opening_id:null,transaction_date:payment.transaction_date,amount_minor:payment.amount_minor});
        if (command !== 'cash_sale') payload = {...payload,party_type:payment.party_type,party_id:party,financial_account_id:account,
          amount_minor:payment.amount_minor,allocations:wireAllocations,...(command === 'refund' ? {opening_id:null} : {})};
      }
      if (command !== 'cash_sale' && evidence.descendants.length) fail('unsupported');
      const operationIds = [row.operationId,...coveredOperationIds];
      const journals = rows('journal_entries').filter(journal => operationIds.includes(text(journal.operation_id)));
      if (journals.length !== (command === 'cash_sale' ? 2 : 1)) fail('unsupported');
      if (command === 'account_transfer' && (journals[0]!.id !== result.journalId || journals[0]!.business_id !== row.businessId || journals[0]!.source_type !== command ||
        journals[0]!.source_id !== result.id || journals[0]!.transaction_date !== date)) fail();
      for (const journal of journals) {
        const role = journal.operation_id === row.operationId ? 'journal' : 'payment_journal';
        bind(role,'journal',journal.id,text(journal.operation_id));
        const lines: Row[] = [];
        for (const line of rows('journal_lines').filter(line => line.journal_entry_id === journal.id)) {
          const ledger = one('chart_of_accounts',line.account_id);
          const account = rows('financial_accounts').find(value => value.ledger_account_id === ledger.id);
          let key = text(ledger.system_key);
          if (account) key = 'cash';
          else if (key === 'owner_capital' || (key === 'owner_drawings' && command === 'owner_withdrawal')) key = 'owner_equity';
          else if (key === 'other_expense' && command === 'expense') key = 'expense';
          const party = line.party_id ? await ref(text(line.party_type),line.party_id) : null;
          const value = {account_key:key,party_type:line.party_type ?? null,party_id:party,financial_account_id:account ? await ref('financial_account',account.id) : null,
            debit_minor:integer(line.debit_minor),credit_minor:integer(line.credit_minor)};
          const existing = lines.find(other => same({...other,debit_minor:0,credit_minor:0},{...value,debit_minor:0,credit_minor:0}));
          if (existing) { existing.debit_minor = integer(existing.debit_minor) + value.debit_minor; existing.credit_minor = integer(existing.credit_minor) + value.credit_minor; }
          else lines.push(value);
        }
        lines.sort((a,b) => {
          for (const key of ['account_key','party_type','party_id','financial_account_id']) {
            if (a[key] === b[key]) continue; if (a[key] === null) return 1; if (b[key] === null) return -1;
            return text(a[key]) < text(b[key]) ? -1 : 1;
          } return 0;
        });
        if (journal.state !== 'posted' || !lines.length) fail('unsupported');
        add(role,{transaction_date:journal.transaction_date,state:'posted',lines});
      }
      const stockEffects = new Map<string,{ role:string; values:Row }>();
      for (const movement of rows('stock_movements').filter(value => operationIds.includes(text(value.operation_id)))) {
        const catalog = await ref('catalog_item',movement.catalog_item_id); const warehouse = await ref('warehouse',movement.warehouse_id);
        const role = `stock:${catalog}:${warehouse}`; const key = `${role}:${text(movement.transaction_date)}`;
        const current = stockEffects.get(key) ?? {role,values:{catalog_item_id:catalog,warehouse_id:warehouse,transaction_date:movement.transaction_date,quantity_delta_milli:0,value_delta_minor:0}};
        current.values.quantity_delta_milli = integer(current.values.quantity_delta_milli,Number.MIN_SAFE_INTEGER) + integer(movement.quantity_delta_milli,Number.MIN_SAFE_INTEGER);
        current.values.value_delta_minor = integer(current.values.value_delta_minor,Number.MIN_SAFE_INTEGER) + integer(movement.value_delta_minor,Number.MIN_SAFE_INTEGER);
        stockEffects.set(key,current);
      }
      for (const effect of stockEffects.values()) add(effect.role,effect.values);
      if (!docKind && row.commandType === 'capital.contribute' && !journals.some(journal => journal.id === result.id)) fail();
      // own() is intentionally evaluated to reject duplicate operation documents.
       if (docKind && own(docKind === 'invoice' ? 'invoices' : docKind === 'purchase' ? 'purchases' : docKind === 'expense' ? 'expenses' : docKind === 'sales_return' ? 'sales_returns' : 'purchase_returns').length !== 1) fail();
    }
    const sortedBindings = ordered(bindings);
    const envelope = {schemaVersion:1,accountId:row.accountId,businessId:row.businessId,operationId:row.operationId,
      localCommandType:row.commandType,payloadHash:row.payloadHash,...device,bindings:sortedBindings.map(({operationId:_,...binding}) => binding)};
    return {command,payload,envelope,expectedEffects:ordered(effects),bindings:sortedBindings,coveredOperationIds:[...coveredOperationIds].sort()};
  }
}

function blankDocument(kind: string, date: string, total: unknown): Row {
  return {kind,party_type:null,party_id:null,warehouse_id:null,original_id:null,transaction_date:date,total_minor:total,state:'posted',
    gross_minor:null,item_discount_minor:null,document_discount_minor:null,subtotal_minor:null,tax_minor:null,shipping_minor:null,charges_minor:null,charge_tax_minor:null};
}
export function createProductionAdapter(options: ProductionAdapterOptions): ProductionAdapter { return new ProductionAdapter(options); }
