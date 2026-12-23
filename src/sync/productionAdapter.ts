import { multiplyPriceByQuantity } from '@/domain/money';
import { storedPaymentMethods, type StoredPaymentMethod } from '@/services/paymentPreferences';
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
export interface DocumentNumberClaim {
  schemaVersion: 1;
  reservationId: string;
  numberValue: string;
  documentNumber: string;
  documentType: 'invoice' | 'purchase';
}
export interface PreparedSyncCommand {
  command: string; payload: Row; envelope: Row;
  expectedEffects: ReceiptEffect[];
  bindings: (IdentityBinding & { operationId: string })[];
  coveredOperationIds: string[];
  numberClaim?: DocumentNumberClaim;
}
export interface ProductionReceipt extends SyncReceipt {
  receiptVersion: 1 | 2;
  serverRevision: string;
  entityMappings: EntityMapping[];
  /** Authoritative shadow records; accepting these does not hydrate local financial tables. */
  serverRecords: unknown[];
  numberClaim?: DocumentNumberClaim;
}
export interface ConfirmedDocumentPreferencesReceipt {
  commandType: 'business.create' | 'business.update' | 'business_preferences.update';
  serverRecords: readonly unknown[];
}
export interface ProductionAdapterOptions {
  /** Local only: requires the financial-terms migration. Never upgrades saved commands. */
  financialTermsV1?: boolean;
  expenseRecoveryV1?: boolean;
  scope: SyncScope;
  assertCurrent(): void;
  eligibleBusinesses?(signal: AbortSignal): Promise<readonly string[]>;
  device(row: OutboxCommand): Promise<{ deviceId: string; deviceGeneration: number }>;
  evidence(row: OutboxCommand): Promise<OperationEvidence>;
  descendants(row: OutboxCommand): Promise<NonNullable<OperationEvidence['descendants']>>;
  resolve(row: OutboxCommand, entityType: string, localId: string): Promise<string>;
  confirmedDocumentPreferencesReceipt?(row: OutboxCommand, operationId: string): Promise<ConfirmedDocumentPreferencesReceipt>;
  loadPrepared(row: OutboxCommand): Promise<PreparedSyncCommand | null>;
  /** Atomically insert or compare-and-return an identical existing request. Never overwrite. */
  savePrepared(row: OutboxCommand, prepared: PreparedSyncCommand): Promise<PreparedSyncCommand>;
  /** Authenticated, bounded JSON RPC. Map HTTP failures to SyncFailure; honor abort. */
  request?(rpc: 'sync_post_command' | 'sync_post_reserved_document_v1' | 'sync_command_receipt', args: Row, signal: AbortSignal): Promise<unknown>;
}

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const inventoryCommands = ['opening_stock', 'stock_adjust', 'stock_reconcile', 'stock_transfer'];
const warehouseCommands: Readonly<Record<string, string>> = {
  'warehouse.update': 'warehouse_update', 'warehouse.set-default': 'warehouse_set_default',
  'warehouse.archive': 'warehouse_archive', 'warehouse.restore': 'warehouse_restore',
};
function warehouseProfile(row: Row): Row {
  return { ...pick(row, ['name', 'address', 'city']), is_default: flag(row.is_default), archived: row.archived_at != null };
}
function businessProfile(row: Row): Row {
  if (row.logo_uri !== null) fail('unsupported');
  return {
    business_profile: pick(row, ['name', 'currency_code', 'owner_name', 'phone', 'email', 'address', 'city',
      'country', 'timezone', 'fiscal_year_start', 'logo_uri']),
    invoice_preferences: { prefix: text(row.invoice_prefix), notes: text(row.invoice_notes), terms: text(row.terms) },
    default_tax_rate_bps: integer(row.default_tax_rate_bps),
  };
}
const documentPreferenceKeys = ['invoice_prefix', 'purchase_prefix', 'default_tax_rate_bps', 'default_payment_method'] as const;
const settingKeys = ['invoice_preferences', 'purchase_prefix', 'default_tax_rate_bps', 'default_payment_method'] as const;
type SettingKey = typeof settingKeys[number];
type SettingRevision = { id: string; version: number };
const documentPrefixPattern = /^[A-Z0-9-]{1,12}$/;
function preferenceKey(key: SettingKey) { return key === 'invoice_preferences' ? 'invoice_prefix' : key; }
function settingValue(record: Row, key: SettingKey): unknown {
  return key === 'invoice_preferences' ? object(record.value_json).prefix : record.value_json;
}
function settingRevision(value: unknown): SettingRevision | null {
  if (value === null) return null;
  const revision = object(value);
  if (Object.keys(revision).length !== 2) fail();
  return { id: uuid(revision.id), version: integer(revision.version, 1) };
}
function settingRevisions(value: unknown): Record<SettingKey, SettingRevision | null> {
  const row = object(value);
  if (Object.keys(row).length !== settingKeys.length) fail();
  return {
    invoice_preferences: settingRevision(row.invoice_preferences), purchase_prefix: settingRevision(row.purchase_prefix),
    default_tax_rate_bps: settingRevision(row.default_tax_rate_bps), default_payment_method: settingRevision(row.default_payment_method),
  };
}
function documentPreferences(row: Row): Row {
  const fields = pick(row, [...documentPreferenceKeys]);
  if (!documentPrefixPattern.test(text(fields.invoice_prefix)) || !documentPrefixPattern.test(text(fields.purchase_prefix)) ||
    integer(fields.default_tax_rate_bps) > 10_000 || !storedPaymentMethods.includes(fields.default_payment_method as StoredPaymentMethod)) fail();
  return fields;
}
const partyLifecycleCommands = ['customer_archive', 'customer_restore', 'supplier_archive', 'supplier_restore'];
const catalogLifecycleCommands = ['category_archive', 'category_restore', 'catalog_archive', 'catalog_restore'];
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
function numberedDocumentKind(command: string): DocumentNumberClaim['documentType'] | undefined {
  if (command === 'invoice' || command === 'cash_sale') return 'invoice';
  if (command === 'purchase') return 'purchase';
}
function numberClaimMatches(value: unknown, expected: DocumentNumberClaim): boolean {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const claim = value as Row;
  return Object.keys(claim).length === 5 && claim.schemaVersion === expected.schemaVersion &&
    claim.reservationId === expected.reservationId && claim.numberValue === expected.numberValue &&
    claim.documentNumber === expected.documentNumber && claim.documentType === expected.documentType;
}
function checkNumberClaim(claim: DocumentNumberClaim, kind: unknown, localNumber: unknown): void {
  if (!claim || Object.keys(claim).length !== 5 || claim.schemaVersion !== 1 ||
    claim.documentType !== kind || claim.documentNumber !== localNumber) fail();
  uuid(claim.reservationId);
  const value = text(claim.numberValue);
  const number = Number(value);
  if (!/^[1-9][0-9]{0,15}$/.test(value) || !Number.isSafeInteger(number) || number >= Number.MAX_SAFE_INTEGER) fail();
  const suffix = `-${value.padStart(6, '0')}`;
  const display = text(claim.documentNumber);
  if (!display.endsWith(suffix) || !/^[A-Z0-9-]{1,12}$/.test(display.slice(0, -suffix.length))) fail();
}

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
    if (prepared.numberClaim !== undefined) {
      const kind = numberedDocumentKind(prepared.command);
      const result = object(JSON.parse(row.localResultJson));
      if (!kind || row.commandType !== `${kind}.post` ||
        !prepared.bindings.some(binding => binding.role === 'document' && binding.entityType === kind &&
          binding.operationId === row.operationId && binding.localId === result.id)) fail();
      checkNumberClaim(prepared.numberClaim, kind, result.number);
    }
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
    const args = { business_id: row.businessId, operation_id: row.operationId,
      command: prepared.command, payload: prepared.payload, envelope: prepared.envelope };
    const claim = prepared.numberClaim;
    const receipt = claim
      ? await request('sync_post_reserved_document_v1', {
        ...args, reservation_id: claim.reservationId, number_value: claim.numberValue,
      }, signal)
      : await request('sync_post_command', args, signal);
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
    // Validate persisted fields against both the sealed effect and the source
    // row, even when retrying a saved request without the opt-in enabled.
    for (const [key, role, table] of [['due_date', 'document', 'financial_documents'], ['payment_method', 'payment', 'payments']] as const) {
      if (!Object.hasOwn(prepared.payload, key)) continue;
      const id = identities.find(identity => identity.role === role)?.serverId;
      const records = receipt.records.map(object).filter(record => record.table === table);
      const value = prepared.payload[key];
      if (!id || records.length !== 1 || typeof value !== 'string' ||
        prepared.expectedEffects.find(effect => effect.role === role)?.values[key] !== value) fail();
      const source = object(records[0]!.row);
      const result = object(receipt.result);
      const operation = prepared.command === 'cash_sale' ? result[role === 'document' ? 'invoice_operation_id' : 'receipt_operation_id'] : row.operationId;
      if (!operation || source.operation_id !== operation || source.id !== id || source.business_id !== row.businessId || source[key] !== value) fail();
    }
    if (prepared.numberClaim) {
      const claim = prepared.numberClaim;
      if (!numberClaimMatches(receipt.numberClaim, claim)) {
        throw new SyncFailure('integrity', 0, { field: 'document_number', reason: 'reservation_claim_mismatch' });
      }
      const result = object(receipt.result);
      const documentId = identities.find(identity => identity.role === 'document')?.serverId;
      const journalId = identities.find(identity => identity.role === 'journal')?.serverId;
      const documentOperation = prepared.command === 'cash_sale' ? result.invoice_operation_id : row.operationId;
      const records = receipt.records.map(object);
      const documents = records.filter(record => record.table === 'financial_documents');
      const document = documents.length === 1 ? object(documents[0]!.row) : null;
      const journals = records.filter(record => record.table === 'journal_entries' && object(record.row).id === journalId);
      const journal = journals.length === 1 ? object(journals[0]!.row) : null;
      if (!documentId || result.id !== documentId || !journalId || result.journal_id !== journalId ||
        result.operation_id !== row.operationId || result.command !== prepared.command ||
        identities.find(identity => identity.role === 'operation')?.serverId !== row.operationId ||
        (prepared.command === 'cash_sale' && (typeof documentOperation !== 'string' ||
          !uuidPattern.test(documentOperation) || documentOperation === row.operationId)) ||
        !document || document.id !== documentId || document.business_id !== row.businessId ||
        document.operation_id !== documentOperation || document.kind !== claim.documentType ||
        document.document_number !== claim.documentNumber || !journal ||
        journal.operation_id !== documentOperation || journal.business_id !== row.businessId) {
        throw new SyncFailure('integrity', 0, { field: 'document_number', reason: 'sealed_document_mismatch' });
      }
    } else if (receipt.numberClaim !== undefined) fail();
    if (prepared.command === 'correct') {
      const result = object(receipt.result);
      const records = receipt.records.map(object);
      const corrections = records.filter(record => record.table === 'financial_corrections').map(record => object(record.row));
      const journals = records.filter(record => record.table === 'journal_entries').map(record => object(record.row));
      const correction = corrections[0], journal = journals[0];
      const expected = prepared.expectedEffects.find(effect => effect.role === 'correction')?.values;
      if (corrections.length !== 1 || journals.length !== 1 || !correction || !journal ||
        result.command !== 'correct' || result.operation_id !== row.operationId || result.original_type !== 'invoice' ||
        result.original_id !== prepared.payload.original_id || correction.original_id !== result.original_id || correction.original_type !== 'invoice' ||
        correction.reason !== prepared.payload.reason || correction.business_id !== row.businessId || correction.actor_user_id !== row.accountId ||
        correction.operation_id !== row.operationId || correction.id !== result.id || correction.id !== identities.find(identity => identity.role === 'correction')?.serverId ||
        journal.id !== result.journal_id || journal.id !== correction.reversal_journal_id || journal.id !== identities.find(identity => identity.role === 'journal')?.serverId ||
        journal.business_id !== row.businessId || journal.operation_id !== row.operationId || journal.source_type !== 'correct' || journal.state !== 'posted' ||
        journal.transaction_date !== prepared.payload.transaction_date ||
        uuid(journal.reversal_of_id) !== correction.original_journal_id || journal.reversal_of_id !== result.original_journal_id ||
        journal.reversal_of_id !== expected?.original_journal_id) fail();
    }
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
    if (prepared.command === 'business_update') {
      const result = object(receipt.result);
      const business = object(result.business);
      const identity = identities.find(item => item.role === 'business');
      const updated = object(prepared.payload.updated);
      const profile = object(updated.business_profile);
      const settings = result.settings;
      if (!identity || business.id !== row.businessId || identity.serverId !== business.id || business.archived_at !== null ||
        business.name !== profile.name || business.currency_code !== profile.currency_code || !Array.isArray(settings) || settings.length !== 3 ||
        !same(receipt.records, [{ table: 'businesses', row: business },
          ...settings.map(setting => ({ table: 'business_settings', row: setting }))])) fail();
      const keys = new Set<string>();
      for (const setting of settings) {
        const record = object(setting);
        const key = text(record.key);
        if (record.business_id !== row.businessId || keys.has(key) || !Object.hasOwn(updated, key)) fail();
        keys.add(key);
        const expected = updated[key];
        const value = typeof expected === 'object' && expected !== null ? pick(object(record.value_json), Object.keys(expected)) : record.value_json;
        if (!same(value, expected)) fail();
      }
    }
    if (prepared.command === 'document_preferences_update' || prepared.command === 'document_preferences_update_v2') {
      const result = object(receipt.result);
      const business = object(result.business);
      const settings = result.settings;
      const identity = identities.find(item => item.role === 'business');
      const updated = documentPreferences(object(prepared.payload.updated));
      const revisions = prepared.command === 'document_preferences_update_v2' ? settingRevisions(prepared.payload.expected_setting_revisions) : null;
      if (!identity || identity.serverId !== row.businessId || business.id !== row.businessId || business.archived_at !== null ||
        identities.find(item => item.role === 'operation')?.serverId !== row.operationId ||
        !Array.isArray(settings) || settings.length !== documentPreferenceKeys.length ||
        !same(receipt.records, [{ table: 'businesses', row: business },
          ...settings.map(setting => ({ table: 'business_settings', row: setting }))])) fail();
      const keys = new Set<string>();
      const ids = new Set<string>();
      for (const setting of settings) {
        const record = object(setting);
        const key = text(record.key) as SettingKey;
        const id = uuid(record.id);
        if (!settingKeys.includes(key)) fail();
        const field = preferenceKey(key);
        if (record.business_id !== row.businessId || ids.has(id) || keys.has(field) ||
          !Object.hasOwn(updated, field)) fail();
        keys.add(field);
        ids.add(id);
        const value = settingValue(record, key);
        if (value === undefined || !same(value, updated[field])) fail();
        if (revisions) {
          const previous = revisions[key];
          const changed = !same(value, object(prepared.payload.expected)[field]);
          const expectedVersion = previous ? previous.version + Number(changed) : 1;
          if (integer(record.version, 1) !== expectedVersion || (previous && previous.id !== id)) {
            throw new SyncFailure('integrity', 0, { field: 'document_preferences', reason: 'unexpected_setting_revision', setting: key });
          }
        }
      }
    }
    if (Object.values(warehouseCommands).includes(prepared.command)) {
      const warehouse = object(receipt.result);
      const identity = identities.find(item => item.role === 'warehouse');
      const profile = prepared.expectedEffects.find(effect => effect.role === 'warehouse')?.values;
      const records = receipt.records.map(object);
      const warehouseRow = records.find(record => record.table === 'warehouses');
      const switchesDefault = prepared.command === 'warehouse_set_default';
      if (!identity || warehouse.id !== identity.serverId || warehouse.id !== prepared.payload.entity_id ||
        warehouse.business_id !== row.businessId || !Number.isSafeInteger(warehouse.version) || Number(warehouse.version) < 1 ||
        (warehouse.archived_at !== null && (typeof warehouse.archived_at !== 'string' || !warehouse.archived_at)) ||
        !same(warehouseProfile(warehouse), profile) ||
        !same(warehouseRow?.row ?? null, warehouse) || records.length !== (switchesDefault ? 2 : 1)) fail();
      if (switchesDefault) {
        const setting = object(records.find(record => record.table === 'business_settings')?.row);
        if (setting.business_id !== row.businessId || setting.key !== 'default_warehouse_id' || setting.value_json !== warehouse.id) fail();
      }
    }
    if (prepared.command === 'warehouse_create') {
      const result = object(receipt.result);
      const warehouse = identities.find(identity => identity.role === 'warehouse');
      if (!warehouse || result.id !== warehouse.serverId || result.business_id !== row.businessId ||
        receipt.records.length !== 1 || !same(receipt.records[0], { table: 'warehouses', row: result }) ||
        !same(pick(result, ['name', 'address', 'city', 'is_default']), prepared.payload) || result.archived_at !== null) fail();
    }
    if (prepared.command === 'customer_update' || prepared.command === 'supplier_update') {
      const entity = object(receipt.result);
      const identity = identities.find(item => item.role === 'entity');
      const table = prepared.command === 'customer_update' ? 'customers' : 'suppliers';
      const expected = { ...object(prepared.payload.expected), ...object(prepared.payload.changes) };
      if (!identity || identity.serverId !== prepared.payload.entity_id || entity.id !== identity.serverId ||
        entity.business_id !== row.businessId || entity.version !== integer(prepared.payload.expected_version, 1) + 1 ||
        !same(pick(entity, Object.keys(expected)), expected) || !same(receipt.records, [{ table, row: entity }])) fail();
    }
    if (partyLifecycleCommands.includes(prepared.command)) {
      const entity = object(receipt.result);
      const identity = identities.find(item => item.role === 'entity');
      const table = `${prepared.command.split('_')[0]}s`;
      const expected = object(prepared.payload.expected);
      const archived = prepared.command.endsWith('_archive');
      if (!identity || identity.serverId !== prepared.payload.entity_id || entity.id !== identity.serverId ||
        entity.business_id !== row.businessId || entity.version !== integer(prepared.payload.expected_version, 1) + 1 ||
        (archived ? typeof entity.archived_at !== 'string' || !entity.archived_at : entity.archived_at !== null) ||
        !same(pick(entity, Object.keys(expected)), expected) || !same(receipt.records, [{ table, row: entity }])) fail();
    }
    if (catalogLifecycleCommands.includes(prepared.command)) {
      const entity = object(receipt.result);
      const identity = identities.find(item => item.role === 'entity');
      const table = prepared.command.startsWith('category_') ? 'categories' : 'catalog_items';
      const expected = object(prepared.payload.expected);
      const archived = prepared.command.endsWith('_archive');
      if (!identity || identity.serverId !== prepared.payload.entity_id || entity.id !== identity.serverId ||
        entity.business_id !== row.businessId || integer(entity.version, 2) < 2 ||
        (archived ? typeof entity.archived_at !== 'string' || !entity.archived_at : entity.archived_at !== null) ||
        !same(pick(entity, Object.keys(expected)), expected) || !same(receipt.records, [{ table, row: entity }])) fail();
    }
    if (prepared.command === 'category_update' || prepared.command === 'unit_update') {
      const entity = object(receipt.result);
      const identity = identities.find(item => item.role === 'entity');
      const table = prepared.command === 'category_update' ? 'categories' : 'units';
      const expected = { ...object(prepared.payload.expected), ...object(prepared.payload.changes) };
      integer(entity.version, 2);
      if (!identity || identity.serverId !== prepared.payload.entity_id || entity.id !== identity.serverId ||
        entity.business_id !== row.businessId ||
        !same(pick(entity, Object.keys(expected)), expected) || !same(receipt.records, [{ table, row: entity }])) fail();
    }
    if (prepared.command === 'period_close' || prepared.command === 'period_reopen') {
      const result = object(receipt.result);
      const identity = identities.find(item => item.role === 'period');
      const record = object(receipt.records[0]);
      const period = object(record.row);
      const effect = prepared.expectedEffects.find(item => item.role === 'period')?.values;
      if (!identity || result.id !== identity.serverId || result.operation_id !== row.operationId || result.command !== prepared.command ||
        receipt.records.length !== 1 || record.table !== 'accounting_periods' || period.id !== identity.serverId ||
        (prepared.payload.expected_period_id !== null && prepared.payload.expected_period_id !== identity.serverId) ||
        period.business_id !== row.businessId || !same(pick(period, ['start_date', 'end_date', 'status', 'reason']), effect)) fail();
    }
    if (prepared.command === 'catalog_variant_create') {
      const result = object(receipt.result), item = object(result.catalog), link = object(result.link);
      if (item.business_id !== row.businessId || link.business_id !== row.businessId ||
        item.id !== identities.find(identity => identity.role === 'entity')?.serverId ||
        link.id !== identities.find(identity => identity.role === 'variant')?.serverId ||
        link.child_catalog_item_id !== item.id || link.parent_catalog_item_id !== prepared.payload.parent_catalog_item_id ||
        link.label !== prepared.payload.label || !same(receipt.records, [
          { table: 'catalog_items', row: item }, { table: 'catalog_variant_links', row: link },
        ])) fail();
    }
    if (prepared.command === 'catalog_update') {
      const entity = object(receipt.result);
      const identity = identities.find(item => item.role === 'entity' && item.entityType === 'catalog_item');
      const profile = { ...object(prepared.payload.expected), ...object(prepared.payload.changes) };
      integer(entity.version, 2);
      if (!identity || entity.id !== identity.serverId || identity.serverId !== prepared.payload.entity_id ||
        entity.business_id !== row.businessId || !same(pick(entity, Object.keys(profile)), profile) ||
        !same(receipt.records, [{ table: 'catalog_items', row: entity }])) fail();
    }
    if (inventoryCommands.includes(prepared.command)) {
      const result = object(receipt.result);
      const expected = ordered(prepared.expectedEffects.filter(effect => effect.role.startsWith('stock:')));
      const records = receipt.records.map(object);
      const moves = records.filter(record => record.table === 'stock_movements').map(record => object(record.row));
      if (result.operation_id !== row.operationId || result.command !== prepared.command || moves.length !== expected.length ||
        result.total_minor !== Math.abs(integer(expected[0]?.values.value_delta_minor, Number.MIN_SAFE_INTEGER))) fail();
      const journals = records.filter(record => record.table === 'journal_entries').map(record => object(record.row));
      const journalId = identities.find(identity => identity.role === 'journal')?.serverId ?? null;
      if (result.journal_id !== journalId || journals.length !== (journalId ? 1 : 0)) fail();
      if (journalId) {
        const journal = journals[0]!;
        if (journal.id !== journalId || journal.business_id !== row.businessId || journal.operation_id !== row.operationId ||
          journal.state !== 'posted' || journal.transaction_date !== prepared.payload.transaction_date || journal.source_type !== prepared.command) fail();
      }
      const actual = moves.map(move => {
        const role = `stock:${uuid(move.catalog_item_id)}:${uuid(move.warehouse_id)}`;
        const identity = identities.find(item => item.role === role);
        if (move.business_id !== row.businessId || move.operation_id !== row.operationId || identity?.serverId !== move.id) fail();
        return { role, values: pick(move, ['catalog_item_id', 'warehouse_id', 'transaction_date', 'quantity_delta_milli', 'value_delta_minor']) };
      });
      if (!same(ordered(actual), expected)) fail();
      if (prepared.payload.expected_positions !== undefined) {
        const positions = records.filter(record => record.table === 'stock_balances').map(record => {
          const balance = object(record.row);
          if (balance.business_id !== row.businessId) fail();
          return { role: `stock:${uuid(balance.catalog_item_id)}:${uuid(balance.warehouse_id)}`,
            values: pick(balance, ['catalog_item_id', 'warehouse_id', 'quantity_milli', 'inventory_value_minor']) };
        });
        if (!same(ordered(positions), prepared.payload.expected_positions)) fail();
      }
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
    if (prepared.command === 'payment_allocation') {
      const result = object(receipt.result);
      const journalId = identities.find(i => i.role === 'journal')?.serverId;
      const records = receipt.records.map(object);
      const sources = (table: string) => records.filter(r => r.table === table).map(r => object(r.row));
      const [allocation] = sources('payment_allocations');
      const [entry] = sources('journal_entries');
      const lines = sources('journal_lines');
      if (records.length !== 4 || lines.length !== 2 || !entry || !allocation || !journalId ||
          result.id !== row.operationId || result.operation_id !== row.operationId || result.command !== prepared.command ||
          result.total_minor !== prepared.payload.amount_minor || result.journal_id !== journalId ||
          entry.id !== journalId || entry.business_id !== row.businessId || entry.operation_id !== row.operationId ||
          entry.source_type !== prepared.command || entry.transaction_date !== prepared.payload.transaction_date ||
          entry.state !== 'posted' || entry.reversal_of_id !== null ||
          allocation.id !== row.operationId || identities.find(i => i.role === 'allocation')?.serverId !== allocation.id ||
          allocation.business_id !== row.businessId || allocation.payment_id !== prepared.payload.payment_id ||
          allocation.document_id !== prepared.payload.document_id || allocation.amount_minor !== prepared.payload.amount_minor ||
          lines.some(line => line.business_id !== row.businessId || line.journal_entry_id !== journalId) ||
          new Set(lines.map(line => uuid(line.id))).size !== 2) fail();
      const projected = lines.map(line => pick(line, ['account_key','party_type','party_id','financial_account_id','debit_minor','credit_minor']))
        .sort((a,b) => text(a.account_key).localeCompare(text(b.account_key)));
      if (!same(projected, prepared.expectedEffects.find(e => e.role === 'journal')?.values.lines)) fail();
    }
    if (['opening','opening_account','opening_settlement','advance_application'].includes(prepared.command)) {
      const result = object(receipt.result);
      const isCashOpening = prepared.command === 'opening_account';
      const isPartyOpening = prepared.command === 'opening';
      const role = isCashOpening ? 'opening' : isPartyOpening ? 'document' : 'payment';
      const table = isCashOpening ? 'operations' : isPartyOpening ? 'financial_documents' : 'payments';
      const sourceId = identities.find(identity => identity.role === role)?.serverId;
      const journalId = identities.find(identity => identity.role === 'journal')?.serverId ?? null;
      const records = receipt.records.map(object);
      const sources = records.filter(record => record.table === table);
      const journals = records.filter(record => record.table === 'journal_entries');
      if (!sourceId || sources.length !== 1 || journals.length !== (journalId === null ? 0 : 1) ||
        result.id !== sourceId || result.operation_id !== row.operationId || result.command !== prepared.command ||
        result.journal_id !== journalId || result.total_minor !== Math.abs(integer(prepared.payload.amount_minor, Number.MIN_SAFE_INTEGER))) fail();
      const source = object(sources[0]!.row);
      if (source.id !== sourceId || source.business_id !== row.businessId) fail();
      if (isCashOpening) {
        if (sourceId !== row.operationId || source.command !== prepared.command ||
          !same(source.payload, prepared.payload) || !same(source.result, result)) fail();
      } else {
        if (source.operation_id !== row.operationId || source.kind !== prepared.command || source.party_id !== prepared.payload.party_id ||
          source.party_type !== prepared.payload.party_type || source.transaction_date !== prepared.payload.transaction_date) fail();
        if (isPartyOpening ? source.total_minor !== prepared.payload.amount_minor || source.state !== 'posted' :
          source.amount_minor !== prepared.payload.amount_minor || source.opening_id !== prepared.payload.opening_id ||
          source.financial_account_id !== (prepared.payload.financial_account_id ?? null)) fail();
      }
      if (journalId !== null) {
        const journal = object(journals[0]!.row);
        if (journal.id !== journalId || journal.operation_id !== row.operationId || journal.business_id !== row.businessId ||
          journal.source_type !== prepared.command || journal.state !== 'posted' || journal.transaction_date !== prepared.payload.transaction_date) fail();
      }
    }
    const mappings = prepared.bindings.map(binding => {
      const identity = identities.find(item => item.role === binding.role && item.entityType === binding.entityType);
      if (!identity) fail();
      return { ...binding, cloudId: identity.serverId };
    });
    this.check(row, signal);
    return { accountId: row.accountId, projectUrl: row.projectUrl, businessId: row.businessId, operationId: row.operationId,
      payloadHash: row.payloadHash, commitReference: revision, result: receipt.result, coveredOperationIds: prepared.coveredOperationIds,
      entityMappings: mappings, serverRevision: revision, receiptVersion: usesLineIdentityV2 ? 2 : 1, serverRecords: receipt.records,
      ...(prepared.numberClaim ? { numberClaim: prepared.numberClaim } : {}) };
  }

  private async documentPreferencesRevisions(row: OutboxCommand, authority: Row, expected: Row) {
    if (authority.id !== row.businessId || Object.keys(authority).length !== settingKeys.length + 1) fail();
    const read = this.options.confirmedDocumentPreferencesReceipt;
    if (!read) fail('unsupported');
    const receipts = new Map<string, Promise<ConfirmedDocumentPreferencesReceipt>>();
    const revisions: Row = {};
    for (const key of settingKeys) {
      if (authority[key] === null) throw new SyncFailure('unsupported', 0, {
        field: 'document_preferences', reason: 'missing_authoritative_setting', setting: key,
      });
      const source = uuid(authority[key]);
      if (source === row.operationId) fail();
      const receipt = receipts.get(source) ?? read(row, source);
      receipts.set(source, receipt);
      const { commandType, serverRecords } = await receipt;
      if (commandType === 'business.update' && key !== 'invoice_preferences' && key !== 'default_tax_rate_bps') fail();
      const settings = serverRecords.map(object).filter(record => record.table === 'business_settings').map(record => object(record.row));
      if (settings.some(setting => setting.business_id !== row.businessId)) fail();
      const matches = settings.filter(setting => setting.key === key);
      if (!matches.length && key === 'purchase_prefix' && commandType === 'business.create' && expected.purchase_prefix === 'PUR') {
        revisions[key] = null;
        continue;
      }
      if (matches.length !== 1) fail();
      const setting = matches[0]!;
      if (settingValue(setting, key) !== expected[preferenceKey(key)]) throw new SyncFailure('integrity', 0, {
        field: 'document_preferences', reason: 'authoritative_preference_mismatch', setting: key,
      });
      revisions[key] = { id: uuid(setting.id), version: integer(setting.version, 1) };
    }
    return settingRevisions(revisions);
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
    const master = async (kind: string, source: Row, allowArchived = false): Promise<Row> => {
      if (!allowArchived && source.archived_at != null) fail('unsupported');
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
    let numberClaim: DocumentNumberClaim | undefined;
    const coveredOperationIds: string[] = [];
    if (row.commandType === 'business.update') {
      const before = one('master_before', row.businessId);
      const after = one('businesses', row.businessId);
      if (before.archived_at !== null || after.archived_at !== null || before.currency_code !== after.currency_code ||
        after.version !== integer(before.version, 1) + 1 || evidence.descendants.length ||
        rows('journal_entries').length || rows('stock_movements').length || await ref('business', row.businessId) !== row.businessId) fail();
      command = 'business_update';
      const expected = businessProfile(before);
      const updated = businessProfile(after);
      payload = { expected, updated };
      bind('business', 'business', row.businessId);
      add('business', pick(after, ['name', 'currency_code']));
      add('settings', updated);
    } else if (row.commandType === 'business_preferences.update') {
      const previousRows = evidence.tables.document_preferences_before;
      const updatedRows = evidence.tables.document_preferences_after;
      if (!previousRows || previousRows.length !== 1 || !updatedRows || updatedRows.length !== 1) fail('unsupported');
      const [before] = previousRows;
      const [after] = updatedRows;
      if (!before || !after || before.id !== row.businessId || after.id !== row.businessId ||
        Object.keys(before).length !== documentPreferenceKeys.length + 1 || Object.keys(after).length !== documentPreferenceKeys.length + 1 ||
        result.id !== row.businessId || evidence.descendants.length || rows('journal_entries').length ||
        rows('journal_lines').length || rows('stock_movements').length || await ref('business', row.businessId) !== row.businessId) fail();
      const expected = documentPreferences(before);
      const updated = documentPreferences(after);
      const prefixes = object(input.prefixes);
      const requested = {
        invoice_prefix: text(prefixes.invoice).trim().toUpperCase(),
        purchase_prefix: Object.hasOwn(prefixes, 'purchase') ? text(prefixes.purchase).trim().toUpperCase() : expected.purchase_prefix,
        default_tax_rate_bps: input.defaultTaxRateBps,
        default_payment_method: input.defaultPaymentMethod,
      };
      if (!same(updated, requested)) fail();
      const authority = evidence.tables.document_preferences_authority;
      if (!authority || authority.length !== 1) throw new SyncFailure('unsupported', 0, {
        field: 'document_preferences', reason: 'missing_authoritative_preferences',
      });
      command = 'document_preferences_update_v2';
      const expected_setting_revisions = await this.documentPreferencesRevisions(row, object(authority[0]), expected);
      payload = { expected, updated, expected_setting_revisions };
      bind('business', 'business', row.businessId);
      add('settings', updated);
    } else if (row.commandType === 'business.create') {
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
    } else if (partyLifecycleCommands.includes(row.commandType.replace('.', '_'))) {
      const [kind, action] = row.commandType.split('.');
      const id = uuid(result.id);
      const before = one('master_before', id), after = one(`${kind}s`, id);
      const archived = action === 'archive';
      const version = integer(before.version, 1);
      if (!kind || id !== input.id || kind !== input.kind || before.business_id !== row.businessId || after.business_id !== row.businessId ||
        (before.archived_at != null) === archived || (after.archived_at != null) !== archived ||
        before.created_at !== after.created_at || after.version !== version + 1 ||
        evidence.descendants.length || rows('journal_entries').length || rows('stock_movements').length) fail();
      const { archived_at: _, ...expected } = await master(kind, before, true);
      const { archived_at: __, ...updated } = await master(kind, after, true);
      if (!same(expected, updated)) fail();
      command = row.commandType.replace('.', '_');
      payload = { entity_id: await ref(kind, id), expected_version: version, expected };
      bind('entity', kind, id);
      add('entity', { ...expected, archived });
    } else if (['customer.update', 'supplier.update', 'customer.category', 'supplier.category'].includes(row.commandType)) {
      const kind = row.commandType.startsWith('customer.') ? 'customer' : 'supplier';
      const id = uuid(result.id);
      const before = one('master_before', id);
      const after = one(`${kind}s`, id);
      const version = integer(before.version, 1);
      if (id !== input.id || input.kind !== kind || before.business_id !== row.businessId || after.business_id !== row.businessId ||
        before.code !== after.code || before.created_at !== after.created_at || after.version !== version + 1 ||
        evidence.descendants.length || rows('journal_entries').length || rows('stock_movements').length) fail();
      const expected = await master(kind, before);
      const updated = await master(kind, after);
      const changes = row.commandType.endsWith('.category')
        ? { category_id: updated.category_id }
        : Object.fromEntries(Object.entries(updated).filter(([key, value]) => !same(value, expected[key])));
      if (row.commandType.endsWith('.category') && (after.category_id !== input.categoryId || !same(updated, { ...expected, ...changes }))) fail();
      if (!Object.keys(changes).length) changes.name = updated.name;
      command = kind === 'customer' ? 'customer_update' : 'supplier_update';
      payload = { entity_id: await ref(kind, id), expected_version: version, expected, changes };
      bind('entity', kind, id);
      add('entity', updated);
    } else if (row.commandType === 'period.close' || (typeof input.periodId === 'string' && row.commandType === `period.reopen:${input.periodId}`)) {
      const close = row.commandType === 'period.close';
      const status = close ? 'closed' : 'reopened';
      const id = uuid(result.id);
      const start = text(result.startDate), end = text(result.endDate);
      const reason = text(input.reason).trim(), authority = text(input.authorityName).trim();
      if (result.status !== status || result.businessId !== row.businessId || reason !== result.reason || authority !== result.authorityName ||
        !reason || !authority || evidence.descendants.length || rows('journal_entries').length || rows('stock_movements').length ||
        (close ? input.startDate !== start || input.endDate !== end : input.periodId !== id) ||
        input.confirmation !== `${close ? 'CLOSE' : 'REOPEN'} ${start} ${end}`) fail();
      command = close ? 'period_close' : 'period_reopen';
      let expectedPeriodId: string | null = null;
      try { expectedPeriodId = await ref('accounting_period', id); }
      catch (error) {
        if (!close || !(error instanceof SyncFailure) || error.code !== 'unsupported' ||
          !same(error.discrepancy ?? null, { missingMapping: { entityType: 'accounting_period', localId: id } })) throw error;
      }
      payload = { start_date: start, end_date: end, reason, confirmation: input.confirmation, authority_name: authority,
        expected_period_id: expectedPeriodId };
      bind('period', 'accounting_period', id);
      add('period', { start_date: start, end_date: end, reason, status });
    } else if (Object.hasOwn(warehouseCommands, row.commandType)) {
      const id = uuid(result.id);
      const before = one('master_before', id);
      const after = one('warehouses', id);
      const expected = warehouseProfile(before);
      const updated = warehouseProfile(after);
      if (id !== input.warehouseId || before.business_id !== row.businessId || after.business_id !== row.businessId ||
        before.created_at !== after.created_at || after.name !== result.number || result.totalMinor !== 0 ||
        evidence.descendants.length || rows('journal_entries').length || rows('stock_movements').length) fail();
      const mapped = await ref('warehouse', id);
      command = warehouseCommands[row.commandType]!;
      payload = { entity_id: mapped, expected };
      if (command === 'warehouse_update') {
        const changes = { name: text(input.name).trim(), address: text(input.address).trim(), city: text(input.city).trim() };
        if (expected.archived || !same(updated, { ...expected, ...changes })) fail();
        payload.changes = changes;
      } else if (command === 'warehouse_set_default') {
        if (!before.previous_default_warehouse_id) fail('unsupported');
        if (expected.archived || !same(updated, { ...expected, is_default: true })) fail();
        payload.expected_default_id = await ref('warehouse', before.previous_default_warehouse_id);
        if (expected.is_default !== (mapped === payload.expected_default_id)) fail();
        add('default_warehouse', { warehouse_id: mapped });
      } else {
        const archived = command === 'warehouse_archive';
        if (expected.archived === archived || expected.is_default ||
          !same(updated, { ...expected, archived })) fail();
      }
      bind('warehouse', 'warehouse', id);
      add('warehouse', updated);
    } else if (row.commandType === 'warehouse.create') {
      const warehouse = one('warehouses', result.id);
      const name = text(input.name).trim();
      if (!name || name !== warehouse.name || result.number !== name || result.totalMinor !== 0 ||
        warehouse.business_id !== row.businessId || warehouse.archived_at !== null || flag(warehouse.is_default) || evidence.descendants.length) fail();
      payload = { ...pick(warehouse, ['name', 'address', 'city']), is_default: false };
      command = 'warehouse_create';
      bind('warehouse', 'warehouse', uuid(warehouse.id));
      add('warehouse', { ...payload, archived_at: null });
    } else if (catalogLifecycleCommands.includes(row.commandType.replace('.', '_'))) {
      const category = row.commandType.startsWith('category.');
      const kind = category ? 'category' : 'catalog_item';
      const id = uuid(result.id);
      const before = one('master_before', id);
      const after = one(category ? 'categories' : 'catalog_items', id);
      const archived = row.commandType.endsWith('.archive');
      if (input.id !== id || before.business_id !== row.businessId || after.business_id !== row.businessId ||
        before.created_at !== after.created_at || (before.archived_at != null) === archived ||
        (after.archived_at != null) !== archived || evidence.descendants.length ||
        rows('journal_entries').length || rows('stock_movements').length ||
        (!category && after.version !== integer(before.version, 1) + 1)) fail();
      const profile = async (source: Row) => {
        if (category) return pick(source, ['name', 'kind']);
        const { archived_at: _, ...value } = await master(kind, source, true);
        return value;
      };
      const expected = await profile(before);
      if (!same(expected, await profile(after))) fail();
      command = row.commandType.replace('.', '_');
      payload = { entity_id: await ref(kind, id), expected };
      bind('entity', kind, id);
      add('entity', { ...expected, archived });
    } else if (row.commandType === 'category.update' || row.commandType === 'unit.update') {
      const category = row.commandType === 'category.update';
      const kind = category ? 'category' : 'unit';
      const id = uuid(result.id);
      const before = one('master_before', id);
      const after = one(category ? 'categories' : 'units', id);
      const edited = object(input.input);
      const fields = category ? ['name', 'kind'] : ['name', 'short_name'];
      if (input.id !== id || before.business_id !== row.businessId || after.business_id !== row.businessId ||
        before.created_at !== after.created_at || before.archived_at != null || after.archived_at != null ||
        after.name !== text(edited.name).trim() ||
        (category ? after.kind !== edited.kind : after.short_name !== text(edited.shortName).trim()) ||
        evidence.descendants.length || rows('journal_entries').length || rows('stock_movements').length) fail();
      const expected = { ...pick(before, fields), archived_at: null };
      const changes = pick(after, fields);
      command = category ? 'category_update' : 'unit_update';
      payload = { entity_id: await ref(kind, id), expected, changes };
      bind('entity', kind, id);
      add('entity', { ...changes, archived_at: null });
    } else if (row.commandType === 'category.create' || row.commandType === 'unit.create') {
      const category = row.commandType === 'category.create';
      const kind = category ? 'category' : 'unit';
      const masterRow = one(category ? 'categories' : 'units', result.id);
      const inputFields = object(input.input);
      if (masterRow.business_id !== row.businessId || masterRow.archived_at != null || evidence.descendants.length ||
        masterRow.name !== text(inputFields.name).trim() ||
        (category ? masterRow.kind !== inputFields.kind : masterRow.short_name !== text(inputFields.shortName).trim())) fail();
      command = category ? 'category_create' : 'unit_create';
      payload = pick(masterRow, category ? ['name', 'kind'] : ['name', 'short_name']);
      bind('entity', kind, uuid(masterRow.id));
      add('entity', { ...payload, archived_at: null });
    } else if (row.commandType === 'catalog.update') {
      const id = uuid(result.id);
      const before = one('master_before', id);
      const after = one('catalog_items', id);
      if (before.image_uri !== null || after.image_uri !== null) fail('unsupported');
      if (input.id !== id || object(input.input).itemType !== after.item_type || before.business_id !== row.businessId ||
        after.business_id !== row.businessId || before.created_at !== after.created_at || before.item_type !== after.item_type ||
        after.version !== integer(before.version, 1) + 1 || evidence.descendants.length ||
        rows('journal_entries').length || rows('stock_movements').length) fail();
      const expected = await master('catalog_item', before);
      const updated = await master('catalog_item', after);
      if (!expected.unit_id || !updated.unit_id) fail('unsupported');
      const changes = Object.fromEntries(Object.entries(updated).filter(([key, value]) => !same(value, expected[key])));
      if (!Object.keys(changes).length) changes.name = updated.name;
      command = 'catalog_update';
      payload = { entity_id: await ref('catalog_item', id), expected, changes };
      bind('entity', 'catalog_item', id);
      add('entity', updated);
    } else if (row.commandType === 'product_variant.create') {
      const item = one('catalog_items', result.id);
      const links = rows('catalog_variant_links');
      const link = links[0];
      const label = text(object(input.input).label).trim();
      const parent = await ref('catalog_item', input.parentId);
      if (!link || links.length !== 1 || link.business_id !== row.businessId || item.business_id !== row.businessId ||
        link.child_catalog_item_id !== item.id || link.parent_catalog_item_id !== input.parentId || link.label !== label ||
        item.item_type !== 'product' || evidence.descendants.length) fail();
      const value = await master('catalog_item', item);
      const { archived_at: _, ...fields } = value;
      command = 'catalog_variant_create';
      payload = { catalog: fields, parent_catalog_item_id: parent, label };
      bind('entity', 'catalog_item', uuid(item.id));
      bind('variant', 'catalog_variant_link', uuid(item.id));
      add('entity', value);
      add('variant', { parent_catalog_item_id: parent, child_catalog_item_id: '@entity', label });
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
      const openingStock = row.commandType === 'opening.post' && input.entityType === 'inventory';
      const docKind = row.commandType === 'purchase.post' ? 'purchase' : row.commandType === 'invoice.post' ? 'invoice' : row.commandType === 'expense.post' ? 'expense' : row.commandType === 'sales_return.post' ? 'sales_return' : row.commandType === 'purchase_return.post' ? 'purchase_return' : null;
      let document: Row | null = null;
      let items: Row[] = [];
      if (row.commandType.startsWith('correction:invoice:')) {
        const originalId = uuid(input.originalId);
        const reason = text(input.reason).trim();
        if (row.commandType !== `correction:invoice:${originalId}` || input.originalType !== 'invoice' || input.settlementPolicy !== undefined ||
          result.originalId !== originalId || result.originalType !== 'invoice' || result.replacementPaymentId !== undefined ||
          !Array.isArray(result.journalIds) || !same(result.journalIds, [result.journalId]) || !reason || reason.length > 1000 || evidence.descendants.length) fail('unsupported');
        const correction = one('transaction_corrections', result.id);
        const journal = one('journal_entries', result.journalId);
        if (correction.business_id !== row.businessId || correction.operation_id !== row.operationId || correction.original_id !== originalId ||
          correction.original_type !== 'invoice' || correction.correction_type !== 'cancellation' || correction.reason !== reason || correction.correction_journal_id !== journal.id ||
          journal.business_id !== row.businessId || journal.operation_id !== row.operationId || journal.source_type !== 'transaction_correction' ||
          journal.source_id !== originalId || journal.transaction_date !== date) fail();
        command = 'correct';
        const cloudInvoice = await ref('invoice', originalId);
        const originalJournal = await ref('journal', uuid(journal.reversal_of_id));
        payload = { ...payload, original_type: 'invoice', original_id: cloudInvoice, reason };
        bind('correction', 'transaction_correction', correction.id);
        add('correction', { original_type: 'invoice', original_id: cloudInvoice, original_journal_id: originalJournal, reason });
      } else if (docKind) {
        document = one(docKind === 'purchase' ? 'purchases' : docKind === 'invoice' ? 'invoices' : docKind === 'expense' ? 'expenses' : docKind === 'sales_return' ? 'sales_returns' : 'purchase_returns',result.id);
        if (document.operation_id !== row.operationId) fail();
        if (docKind === 'purchase' || docKind === 'invoice') {
          const claims = evidence.tables.sync_document_number_claims ?? [];
          if (claims.length > 1) fail();
          const claim = claims[0];
          if (claim) {
            if (claim.business_id !== row.businessId || claim.operation_id !== row.operationId ||
              claim.document_type !== docKind || claim.device_id !== device.deviceId ||
              claim.device_generation !== device.deviceGeneration || claim.document_number !== document[`${docKind}_number`]) fail();
            numberClaim = { schemaVersion: 1, reservationId: uuid(claim.reservation_id),
              numberValue: String(integer(claim.number_value, 1)), documentNumber: text(claim.document_number), documentType: docKind };
            checkNumberClaim(numberClaim, docKind, result.number);
          }
          noText(document, docKind === 'purchase' ? ['notes','supplier_bill_no'] : ['notes','terms']);
          const terms: Row = {};
          if (this.options.financialTermsV1 && document.due_date != null) {
            const due = text(document.due_date);
            if (!/^\d{4}-\d{2}-\d{2}$/.test(due) || due < date || !Number.isFinite(Date.parse(due)) ||
              new Date(due).toISOString().slice(0, 10) !== due) fail();
            terms.due_date = due;
          } else if (document.due_date && document.due_date !== date) fail('unsupported');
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
          payload = { ...payload, ...terms, party_id: party, warehouse_id: wh, items: wireItems,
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
          add('document',{ ...terms, kind: docKind, party_type: party ? docKind === 'purchase' ? 'supplier' : 'customer' : null, party_id: party, warehouse_id: wh,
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
          const expenseAccount = one('chart_of_accounts',document.expense_account_id);
          if (expenseAccount.system_key !== 'other_expense') fail('unsupported');
          const financialAccountId = await ref('financial_account',document.financial_account_id);
          command = 'expense';
          payload = {...payload, financial_account_id:financialAccountId,amount_minor:document.amount_minor,reason:document.title};
          const expected = blankDocument('expense',date,document.amount_minor);
          if (this.options.expenseRecoveryV1) {
            const details = {
              number: text(document.expense_number),
              category_id: document.category_id === null ? null : await ref('category',document.category_id),
              payee: text(document.payee), description: text(document.description), created_at: text(document.created_at),
            };
            payload.expense_details = details;
            expected.expense_details = {...details,title:document.title,financial_account_id:financialAccountId};
          } else {
            noText(document,['payee','description']); if (document.category_id) fail('unsupported');
          }
          add('document',expected);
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
      } else if (openingStock || ['stock.adjust', 'stock.reconcile', 'stock.transfer'].includes(row.commandType)) {
        const transfer = row.commandType === 'stock.transfer';
        const moves = own('stock_movements');
        if (moves.length !== (transfer ? 2 : 1)) fail('unsupported');
        const source = transfer ? moves.find(move => move.movement_type === 'transfer_out') : moves[0];
        const destination = transfer ? moves.find(move => move.movement_type === 'transfer_in') : undefined;
        if (!source || (transfer && !destination)) fail();
        const delta = integer(source.quantity_delta_milli, Number.MIN_SAFE_INTEGER);
        const value = integer(source.value_delta_minor, Number.MIN_SAFE_INTEGER);
        const requested = integer(input.quantityMilli, row.commandType === 'stock.adjust' ? Number.MIN_SAFE_INTEGER : 0);
        const catalog = openingStock ? input.entityId : input.catalogItemId;
        const note = text(openingStock ? input.reason : input.note).trim();
        if (!note || !delta || Math.abs(value) !== result.totalMinor || Math.sign(delta) * value < 0 ||
          (!openingStock && row.commandType !== `stock.${input.mode}`) || (input.warehouseId && input.warehouseId !== source.warehouse_id)) fail();
        for (const move of moves) {
          if (move.business_id !== row.businessId || move.transaction_date !== date || move.source_id !== result.id ||
            move.source_type !== (openingStock ? 'opening' : 'stock') || move.catalog_item_id !== catalog) fail();
        }
        if (openingStock && (source.movement_type !== 'opening' || requested <= 0 || delta !== requested || input.amountMinor !== value)) fail();
        if (row.commandType === 'stock.adjust' && (delta !== requested || source.movement_type !== (delta > 0 ? 'adjustment_in' : 'adjustment_out'))) fail();
        if (row.commandType === 'stock.reconcile' && source.movement_type !== 'reconciliation') fail();
        command = openingStock ? 'opening_stock' : row.commandType.replace('.', '_');
        payload = { ...payload, catalog_item_id: await ref('catalog_item', catalog), warehouse_id: await ref('warehouse', source.warehouse_id),
          quantity_milli: requested, reason: note };
        if (destination) {
          if (delta !== -requested || destination.warehouse_id === source.warehouse_id || destination.quantity_delta_milli !== -delta ||
            destination.value_delta_minor !== -value || (input.destinationWarehouseId && input.destinationWarehouseId !== destination.warehouse_id)) fail();
          payload.destination_warehouse_id = await ref('warehouse', destination.warehouse_id);
          if (payload.destination_warehouse_id === payload.warehouse_id) fail();
        } else if (delta > 0) {
          const cost = integer(input.unitCostMinor ?? source.unit_cost_snapshot_minor);
          if ((openingStock && source.unit_cost_snapshot_minor !== cost) || multiplyPriceByQuantity(cost, delta) !== value) fail();
          payload.unit_cost_minor = cost;
        }
        if (command === 'stock_adjust' && input.reason !== undefined) payload.adjustment_kind = text(input.reason);
      } else if (row.commandType === 'capital.contribute') {
        command = 'owner_contribution'; payload = {...payload,financial_account_id:await ref('financial_account',input.financialAccountId),amount_minor:input.amountMinor};
      } else if (row.commandType === 'opening.post' && input.entityType !== 'inventory') {
        const type = text(input.entityType);
        const id = uuid(result.id);
        const reason = text(input.reason).trim();
        const amount = integer(input.amountMinor, type === 'account' ? 0 : Number.MIN_SAFE_INTEGER);
        if (!reason || result.totalMinor !== Math.abs(amount) || (amount === 0) !== (result.journalId === null)) fail();
        if (Object.hasOwn(evidence.tables, 'opening_balances')) {
          const opening = one('opening_balances', id);
          if (rows('opening_balances').length !== 1 || opening.business_id !== row.businessId || opening.operation_id !== row.operationId ||
            opening.entity_type !== type || opening.entity_id !== input.entityId || opening.warehouse_id !== '' || opening.quantity_milli !== 0 ||
            opening.amount_minor !== amount || opening.reason !== reason || opening.transaction_date !== date || opening.journal_id !== result.journalId) fail();
        }
        if (type === 'account') {
          command = 'opening_account';
          payload = { ...payload, financial_account_id: await ref('financial_account', input.entityId), amount_minor: amount, reason };
          bind('opening','opening',id);
          add('opening',payload);
        } else if (type === 'customer' || type === 'supplier') {
          command = 'opening';
          const party = await ref(type, input.entityId);
          payload = { ...payload, party_type: type, party_id: party, amount_minor: amount, reason };
          bind('document','opening',id);
          add('document',{ ...blankDocument('opening',date,amount), party_type: type, party_id: party });
        } else fail('unsupported');
      } else if (row.commandType === `opening.settle:${input.openingBalanceId}`) {
        command = 'opening_settlement';
        if (result.openingBalanceId !== input.openingBalanceId) fail();
        const reason = text(input.reason).trim();
        if (!reason) fail();
        payload = { ...payload, opening_id: await ref('opening', input.openingBalanceId), reason };
      } else if (row.commandType === `payment.allocate:${input.paymentId}`) {
        const journal = own('journal_entries')[0];
        if (journal?.source_type === 'payment_allocation') {
          command = 'payment_allocation';
          if (journal.id !== result.journalId || journal.business_id !== row.businessId || journal.source_id !== input.paymentId ||
            journal.transaction_date !== date || result.id !== input.paymentId || !Array.isArray(input.allocations) ||
            input.allocations.length !== 1) fail('unsupported');
          const match = object(input.allocations[0]);
          const payment = one('payments', input.paymentId);
          const incoming = payment.direction === 'in';
          const allocations = rows('payment_allocations').filter(a => a.payment_id === payment.id &&
            a[incoming ? 'invoice_id' : 'purchase_id'] === match.documentId);
          const allocation = allocations[0];
          if (!allocation || allocations.length !== 1 || payment.state !== 'posted' || payment.business_id !== row.businessId ||
            payment.party_type !== (incoming ? 'customer' : 'supplier') || allocation.business_id !== row.businessId ||
            allocation.amount_minor !== match.amountMinor || result.totalMinor !== match.amountMinor) fail();
          const values = { payment_id: await ref('payment', payment.id),
            document_id: await ref(incoming ? 'invoice' : 'purchase', match.documentId),
            amount_minor: integer(match.amountMinor, 1) };
          bind('allocation', 'payment_allocation', uuid(allocation.id));
          add('allocation', values);
          payload = { ...payload, ...values };
        } else {
          if (journal?.source_type !== 'opening_advance_application') fail('unsupported');
          command = 'advance_application';
          payload = { ...payload, opening_id: await ref('opening', input.paymentId) };
        }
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

      const openingPayment = command === 'opening_settlement' || command === 'advance_application';
      const paymentId = row.commandType === 'payment.post' || row.commandType === 'refund.post' || openingPayment ? result.id : result.paymentId;
      if (paymentId) {
        const payment = one('payments',paymentId);
        const child = evidence.descendants.find(value => object(value.result).id === paymentId);
        const paymentOperation = child?.operationId ?? row.operationId;
        if (payment.operation_id !== paymentOperation) fail();
        // Cash-sale generated note is represented by the compound operation.
        noText(payment,['method_reference']);
        if (command !== 'cash_sale' && !openingPayment) noText(payment,['note']);
        const method: Row = {};
        if (this.options.financialTermsV1) {
          if (!storedPaymentMethods.includes(payment.payment_method as StoredPaymentMethod)) fail('unsupported');
          method.payment_method = payment.payment_method;
          payload.payment_method = payment.payment_method;
        } else if (payment.payment_method !== (command === 'refund' || command === 'advance_application' ? 'other' : 'cash')) fail('unsupported');
        if (openingPayment && (payment.business_id !== row.businessId || payment.amount_minor !== result.totalMinor ||
          payment.transaction_date !== date || payment.direction !== (payment.party_type === 'customer' ? 'in' : 'out'))) fail();
        if (command === 'opening_settlement' && (payment.financial_account_id !== input.financialAccountId ||
          payment.amount_minor !== input.amountMinor || payment.party_type !== result.partyType || payment.party_id !== result.partyId)) fail();
        if (command === 'refund' && (payment.party_type !== input.partyType || payment.direction !== (input.partyType === 'customer' ? 'out' : 'in'))) fail();
        const party = await nullableRef(text(payment.party_type),payment.party_id);
        const account = command === 'advance_application' ? null : await ref('financial_account',payment.financial_account_id);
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
        add('payment',{...method,kind:command === 'refund' || openingPayment ? command : payment.direction === 'in' ? 'receipt' : 'supplier_payment',party_type:party ? payment.party_type : null,
          party_id:party,financial_account_id:account,opening_id:openingPayment ? payload.opening_id : null,transaction_date:payment.transaction_date,amount_minor:payment.amount_minor});
        if (command !== 'cash_sale') payload = {...payload,party_type:payment.party_type,party_id:party,...(account === null ? {} : { financial_account_id: account }),
          amount_minor:payment.amount_minor,allocations:wireAllocations,...(command === 'refund' ? {opening_id:null} : {})};
      }
      if (command !== 'cash_sale' && evidence.descendants.length) fail('unsupported');
      const operationIds = [row.operationId,...coveredOperationIds];
      const journals = rows('journal_entries').filter(journal => operationIds.includes(text(journal.operation_id)));
      const inventoryPosting = inventoryCommands.includes(command);
      const isOpeningBalance = command === 'opening' || command === 'opening_account';
      const needsNoJournal = (inventoryPosting && (command === 'stock_transfer' || result.totalMinor === 0)) ||
        (isOpeningBalance && result.journalId === null);
      const journalCount = command === 'cash_sale' ? 2 : needsNoJournal ? 0 : 1;
      if (journals.length !== journalCount) fail('unsupported');
      if ((isOpeningBalance || openingPayment) && journalCount === 1) {
        const journal = journals[0]!;
        const expectedSource = isOpeningBalance ? 'opening' : command === 'advance_application' ? 'opening_advance_application' : 'opening_settlement';
        if (journal.id !== result.journalId || journal.business_id !== row.businessId || journal.source_id !== result.id ||
          journal.source_type !== expectedSource || journal.transaction_date !== date) fail();
      }
      if (inventoryPosting && journals.some(journal => journal.source_id !== result.id || journal.transaction_date !== date ||
        journal.source_type !== (openingStock ? 'opening' : 'stock') || (openingStock && journal.id !== result.journalId))) fail();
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
          else if (key === 'owner_capital' || (key === 'owner_drawings' && command === 'owner_withdrawal') ||
            (key === 'opening_balance_equity' && (openingStock || isOpeningBalance))) key = 'owner_equity';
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
        if (inventoryPosting) bind(role, 'stock_movement', uuid(movement.id));
        const current = stockEffects.get(key) ?? {role,values:{catalog_item_id:catalog,warehouse_id:warehouse,transaction_date:movement.transaction_date,quantity_delta_milli:0,value_delta_minor:0}};
        current.values.quantity_delta_milli = integer(current.values.quantity_delta_milli,Number.MIN_SAFE_INTEGER) + integer(movement.quantity_delta_milli,Number.MIN_SAFE_INTEGER);
        current.values.value_delta_minor = integer(current.values.value_delta_minor,Number.MIN_SAFE_INTEGER) + integer(movement.value_delta_minor,Number.MIN_SAFE_INTEGER);
        stockEffects.set(key,current);
      }
      for (const effect of stockEffects.values()) add(effect.role,effect.values);
      if (inventoryPosting) {
        payload.expected_movements = ordered([...stockEffects.values()]);
        if (Object.hasOwn(evidence.tables, 'stock_balances')) {
          const positions = await Promise.all(rows('stock_balances').map(async balance => {
            if (balance.business_id !== row.businessId) fail();
            const catalog = await ref('catalog_item', balance.catalog_item_id);
            const warehouse = await ref('warehouse', balance.warehouse_id);
            const role = `stock:${catalog}:${warehouse}`;
            if (!stockEffects.has(`${role}:${date}`)) fail();
            return { role, values: { catalog_item_id: catalog, warehouse_id: warehouse,
              quantity_milli: integer(balance.quantity_milli), inventory_value_minor: integer(balance.inventory_value_minor) } };
          }));
          if (positions.length !== stockEffects.size) fail();
          payload.expected_positions = ordered(positions);
        }
      }
      if (!docKind && row.commandType === 'capital.contribute' && !journals.some(journal => journal.id === result.id)) fail();
      // own() is intentionally evaluated to reject duplicate operation documents.
       if (docKind && own(docKind === 'invoice' ? 'invoices' : docKind === 'purchase' ? 'purchases' : docKind === 'expense' ? 'expenses' : docKind === 'sales_return' ? 'sales_returns' : 'purchase_returns').length !== 1) fail();
    }
    if ((!numberClaim && evidence.tables.sync_document_number_claims?.length) ||
      evidence.descendants.some(child => child.evidence.tables.sync_document_number_claims?.length)) fail();
    const sortedBindings = ordered(bindings);
    const envelope = {schemaVersion:1,accountId:row.accountId,businessId:row.businessId,operationId:row.operationId,
      localCommandType:row.commandType,payloadHash:row.payloadHash,...device,bindings:sortedBindings.map(({operationId:_,...binding}) => binding)};
    return {command,payload,envelope,expectedEffects:ordered(effects),bindings:sortedBindings,coveredOperationIds:[...coveredOperationIds].sort(),
      ...(numberClaim ? { numberClaim } : {})};
  }
}

function blankDocument(kind: string, date: string, total: unknown): Row {
  return {kind,party_type:null,party_id:null,warehouse_id:null,original_id:null,transaction_date:date,total_minor:total,state:'posted',
    gross_minor:null,item_discount_minor:null,document_discount_minor:null,subtotal_minor:null,tax_minor:null,shipping_minor:null,charges_minor:null,charge_tax_minor:null};
}
export function createProductionAdapter(options: ProductionAdapterOptions): ProductionAdapter { return new ProductionAdapter(options); }
