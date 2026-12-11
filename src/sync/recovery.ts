import type { DatabaseTransaction } from '@/database/client';
import { canonicalJson } from './canonical';
import { assertDownloadDevice, decimalCursor, DownloadIntegrityError, scopedDownloadWrite, type DownloadScope, type RecoveryManifest } from './download';

type Row = Record<string, unknown>;
type Value = string | number | null;
interface Insert { table: string; row: Record<string, Value>; keys: string[] }
interface StagedRow { table_name: string; record_key: string; revision: string; row_json: string | null }
interface RecoveryRow { state: string; schema_version: number; snapshot_cursor: string; manifest_json: string }
export interface RecoveryResult { ready: false; writable: false; projected: boolean; blockers: string[]; records: number }
const unsupported = (code: string): never => { throw new DownloadIntegrityError(code); };
const FULL_PROJECTION_BLOCKERS = ['full_financial_document_projection_required', 'server_document_sequences_required', 'cloud_identity_reconciliation_required'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function text(row: Row, key: string, empty = true): string {
  const value = row[key];
  if (typeof value !== 'string' || (!empty && !value.trim())) return unsupported(`missing_text:${key}`);
  return value;
}
function id(row: Row, key = 'id'): string { const value = text(row, key, false); if (!UUID.test(value)) unsupported(`invalid_uuid:${key}`); return value; }
function integer(row: Row, key: string, min = 0): number {
  const value = row[key];
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min) return unsupported(`invalid_integer:${key}`);
  return value;
}
function nullableText(row: Row, key: string): string | null { return row[key] === null ? null : text(row, key); }
function timestamp(row: Row, key: string): string {
  const value = text(row, key, false);
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value) || !Number.isFinite(Date.parse(value))) unsupported(`invalid_timestamp:${key}`);
  return value;
}
function date(row: Row, key: string): string {
  const value = text(row, key, false);
  const parsed = new Date(`${value}T00:00:00.000Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) unsupported(`invalid_date:${key}`);
  return value;
}
function jsonObject(value: unknown): Row {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return unsupported('expected_object');
  return value as Row;
}
function flag(row: Row, key: string): number { if (typeof row[key] !== 'boolean') return unsupported(`invalid_boolean:${key}`); return row[key] ? 1 : 0; }
const ledgerId = (business: string, key: string) => `server-ledger:${business}:${key}`;
const cashLedgerId = (account: string) => `server-financial:${account}`;
const LEDGERS: Record<string, readonly [string, string, string]> = {
  cash: ['asset', 'debit', 'cash'], inventory: ['asset', 'debit', 'inventory'],
  accounts_receivable: ['asset', 'debit', 'accounts_receivable'], accounts_payable: ['liability', 'credit', 'accounts_payable'],
  customer_advances: ['liability', 'credit', 'customer_advances'], supplier_advances: ['asset', 'debit', 'supplier_advances'],
  owner_equity: ['equity', 'credit', 'owner_capital'], sales_revenue: ['income', 'credit', 'sales_revenue'],
  service_revenue: ['income', 'credit', 'service_revenue'], sales_returns: ['income', 'debit', 'sales_returns'],
  sales_tax_payable: ['liability', 'credit', 'sales_tax_payable'], cost_of_goods_sold: ['expense', 'debit', 'cost_of_goods_sold'],
  expense: ['expense', 'debit', 'other_expense'], inventory_losses: ['expense', 'debit', 'inventory_losses'], other_income: ['income', 'credit', 'other_income'],
};
const MASTER_COLUMNS: Record<string, { texts: string[]; numbers?: string[]; nullable?: string[]; flags?: string[] }> = {
  categories: { texts: ['name', 'kind', 'created_at', 'updated_at'], nullable: ['archived_at'] },
  units: { texts: ['name', 'short_name'] },
  customers: { texts: ['code', 'name', 'contact_person', 'phone', 'email', 'address', 'city', 'notes', 'created_at', 'updated_at'], numbers: ['credit_limit_minor', 'credit_days', 'version'], nullable: ['category_id', 'archived_at'] },
  suppliers: { texts: ['code', 'name', 'contact_person', 'phone', 'email', 'address', 'city', 'notes', 'created_at', 'updated_at'], numbers: ['payment_terms_days', 'version'], nullable: ['category_id', 'archived_at'] },
  warehouses: { texts: ['name', 'address', 'city', 'created_at'], nullable: ['archived_at'], flags: ['is_default'] },
  catalog_items: { texts: ['name', 'barcode', 'description', 'created_at', 'updated_at'], numbers: ['purchase_price_minor', 'retail_price_minor', 'wholesale_price_minor', 'minimum_price_minor', 'tax_rate_bps', 'low_stock_milli', 'version'], nullable: ['category_id', 'image_uri', 'archived_at'], flags: ['tracks_inventory'] },
};
const EVIDENCE_TABLES = new Set(['business_members']);

function planServiceInvoices(
  scope: DownloadScope, currency: string, rows: (table: string) => Row[],
  add: (table: string, row: Record<string, Value>) => void,
) {
  const invoices = new Map<string, { id: string; customer: string; transactionDate: string; total: number; net: number; tax: number }>();
  const items = new Map<string, Row[]>();
  for (const item of rows('financial_document_items')) {
    const document = id(item, 'document_id');
    const lines = items.get(document) ?? [];
    lines.push(item);
    items.set(document, lines);
  }
  const customers = new Set(rows('customers').map(row => row.id));
  const warehouses = new Set(rows('warehouses').map(row => row.id));
  const catalog = new Map(rows('catalog_items').map(row => [row.id, row.kind]));
  for (const row of rows('financial_documents')) {
    if (row.kind !== 'invoice' || row.state !== 'posted' || row.snapshot_status !== 'captured' || row.original_id !== null || row.party_type !== 'customer') {
      unsupported('unsupported_projection:financial_documents');
    }
    const document = id(row), operation = id(row, 'operation_id');
    const customer = id(row, 'party_id'), warehouse = id(row, 'warehouse_id');
    const lines = items.get(document) ?? unsupported('missing_invoice_lines');
    if (!customers.has(customer) || !warehouses.has(warehouse) || invoices.has(operation)) {
      unsupported('invalid_invoice_projection_references');
    }
    const transactionDate = date(row, 'transaction_date');
    const capturedAt = timestamp(row, 'captured_at');
    const number = text(row, 'document_number', false);
    const gross = integer(row, 'gross_minor'), discount = integer(row, 'item_discount_minor');
    const net = integer(row, 'subtotal_minor'), tax = integer(row, 'tax_minor'), total = integer(row, 'total_minor', 1);
    if (['document_discount_minor', 'shipping_minor', 'charges_minor', 'charge_tax_minor'].some(key => integer(row, key) !== 0)) {
      unsupported('unsupported_invoice_charges');
    }
    add('operations', { id: operation, business_id: scope.businessId, operation_type: 'server.invoice_import', entity_type: 'invoice', entity_id: document, state: 'completed', result_json: null, created_at: capturedAt, completed_at: null });
    add('invoices', { id: document, business_id: scope.businessId, invoice_number: number, customer_id: customer, warehouse_id: warehouse, operation_id: operation, currency_code: currency, transaction_date: transactionDate, due_date: transactionDate, state: 'finalized', subtotal_minor: gross, item_discount_minor: discount, document_discount_minor: 0, tax_minor: tax, shipping_minor: 0, charges_minor: 0, total_minor: total, finalized_at: capturedAt, created_at: capturedAt, updated_at: capturedAt, archived_at: null });
    const sums = { gross: 0n, discount: 0n, net: 0n, tax: 0n, total: 0n };
    for (const line of lines) {
      const item = id(line, 'catalog_item_id'), snapshot = jsonObject(line.catalog_snapshot);
      const grossMinor = integer(line, 'gross_minor'), discountMinor = integer(line, 'item_discount_minor');
      const taxable = integer(line, 'subtotal_minor'), taxMinor = integer(line, 'tax_minor'), lineTotal = integer(line, 'total_minor');
      const taxInclusive = flag(line, 'tax_inclusive'), taxRate = integer(line, 'tax_rate_bps');
      if (snapshot.id !== item || snapshot.kind !== 'service' || catalog.get(item) !== 'service' || line.snapshot_status !== 'captured' ||
        line.original_item_id !== null || line.restock !== false || line.cost_minor !== 0 || line.document_discount_minor !== 0 || line.landed_charges_minor !== 0 ||
        taxRate > 10000 || discountMinor > grossMinor || grossMinor - discountMinor !== taxable + (taxInclusive ? taxMinor : 0) || taxable + taxMinor !== lineTotal) {
        unsupported('unsupported_service_invoice_line');
      }
      sums.gross += BigInt(grossMinor); sums.discount += BigInt(discountMinor); sums.net += BigInt(taxable); sums.tax += BigInt(taxMinor); sums.total += BigInt(lineTotal);
      add('invoice_items', { id: id(line), business_id: scope.businessId, invoice_id: document, catalog_item_id: item, item_type: 'service', description_snapshot: text(snapshot, 'name', false), sku_snapshot: nullableText(snapshot, 'sku') ?? '', quantity_milli: integer(line, 'quantity_milli', 1), unit_price_minor: integer(line, 'unit_price_minor'), gross_minor: grossMinor, discount_minor: discountMinor, document_discount_minor: 0, taxable_minor: taxable, tax_rate_bps: taxRate, tax_minor: taxMinor, total_minor: lineTotal, cost_minor: 0, tax_inclusive: taxInclusive });
    }
    if (sums.gross !== BigInt(gross) || sums.discount !== BigInt(discount) || sums.net !== BigInt(net) || sums.tax !== BigInt(tax) || sums.total !== BigInt(total)) {
      unsupported('invoice_projection_total_mismatch');
    }
    invoices.set(operation, { id: document, customer, transactionDate, total, net, tax });
    items.delete(document);
  }
  if (items.size) unsupported('orphan_invoice_line');
  return invoices;
}

/**
 * Project master data, owner capital and a verified slice of service invoices.
 * Other financial histories stay staged until their effects can be reconciled.
 * All inserts are planned before writing and retain the production triggers.
 */
function planProjection(scope: DownloadScope, staged: StagedRow[]): Insert[] {
  const grouped = new Map<string, Row[]>();
  for (const record of staged) {
    decimalCursor(record.revision);
    if (record.row_json === null) unsupported('tombstone_projection_required');
    const row = jsonObject(JSON.parse(record.row_json!));
    if (record.table_name === 'businesses' ? row.id !== scope.businessId : row.business_id !== scope.businessId) unsupported('staged_business_mismatch');
    const rows = grouped.get(record.table_name) ?? [];
    rows.push(row); grouped.set(record.table_name, rows);
  }
  const rows = (table: string) => grouped.get(table) ?? [];
  const supported = new Set(['businesses', ...Object.keys(MASTER_COLUMNS), 'catalog_variant_links', 'business_settings', 'ledger_accounts', 'financial_accounts', 'financial_documents', 'financial_document_items', 'journal_entries', 'journal_lines', 'accounting_periods', ...EVIDENCE_TABLES]);
  for (const [table, records] of grouped) if (records.length && !supported.has(table)) unsupported(`unsupported_projection:${table}`);
  if (rows('businesses').length !== 1) unsupported('single_business_required');
  const business = rows('businesses')[0];
  const currency = text(business, 'currency_code');
  if (!/^[A-Z]{3}$/.test(currency)) unsupported('invalid_business_currency');
  const settings = rows('business_settings');
  const profileValue = settings.find(row => row.key === 'business_profile')?.value_json;
  const profile = profileValue === undefined ? {} : jsonObject(profileValue);
  if ((profile.name !== undefined && profile.name !== business.name) || (profile.currency_code !== undefined && profile.currency_code !== currency)) unsupported('profile_identity_mismatch');
  const businessRow: Record<string, Value> = {
    id: id(business), name: text(business, 'name', false), currency_code: currency,
    created_at: timestamp(business, 'created_at'), updated_at: timestamp(business, 'updated_at'),
    archived_at: nullableText(business, 'archived_at'), version: integer(business, 'version', 1),
  };
  for (const key of ['owner_name', 'phone', 'email', 'address', 'city', 'country', 'timezone', 'date_format', 'registration_no', 'ntn', 'strn', 'fiscal_year_start']) if (profile[key] !== undefined) businessRow[key] = text(profile, key);
  if (profile.logo_uri !== undefined) businessRow.logo_uri = nullableText(profile, 'logo_uri');
  const preferencesValue = settings.find(row => row.key === 'invoice_preferences')?.value_json;
  if (preferencesValue !== undefined) {
    const preferences = jsonObject(preferencesValue);
    for (const [source, target] of [['prefix', 'invoice_prefix'], ['notes', 'invoice_notes'], ['terms', 'terms']]) if (preferences[source] !== undefined) businessRow[target] = text(preferences, source);
  }
  const defaultTax = settings.find(row => row.key === 'default_tax_rate_bps');
  if (defaultTax) {
    const rate = integer(defaultTax, 'value_json');
    if (rate > 10_000) unsupported('invalid_default_tax_rate');
    businessRow.default_tax_rate_bps = rate;
  }
  const plan: Insert[] = [{ table: 'businesses', row: businessRow, keys: ['id'] }];
  const add = (table: string, row: Record<string, Value>, keys = ['id']) => plan.push({ table, row, keys });
  for (const [table, columns] of Object.entries(MASTER_COLUMNS)) for (const row of rows(table)) {
    // Local units have no archive field. Silently making an archived unit usable
    // would alter semantics, so that shape needs a later schema migration.
    if (table === 'units' && row.archived_at !== null) unsupported('archived_unit_projection_required');
    if (table === 'customers' && row.is_walk_in === true) unsupported('walk_in_customer_projection_required');
    const target: Record<string, Value> = { id: id(row), business_id: scope.businessId };
    columns.texts.forEach(key => { target[key] = text(row, key); });
    columns.numbers?.forEach(key => { target[key] = integer(row, key, key === 'version' ? 1 : 0); });
    columns.nullable?.forEach(key => { target[key] = nullableText(row, key); });
    columns.flags?.forEach(key => { target[key] = flag(row, key); });
    if (table === 'catalog_items') { target.item_type = text(row, 'kind'); target.unit_id = id(row, 'unit_id'); target.sku = row.sku === null ? '' : text(row, 'sku'); }
    add(table, target);
  }
  for (const row of rows('catalog_variant_links')) add('catalog_variant_links', { business_id: scope.businessId, parent_catalog_item_id: id(row, 'parent_catalog_item_id'), child_catalog_item_id: id(row, 'child_catalog_item_id'), label: text(row, 'label', false), created_at: timestamp(row, 'created_at') }, ['business_id', 'child_catalog_item_id']);
  const ledgerKeys = new Set<string>();
  for (const row of rows('ledger_accounts')) {
    const key = text(row, 'key');
    if (!Object.hasOwn(LEDGERS, key) || ledgerKeys.has(key)) unsupported('unknown_or_duplicate_ledger');
    ledgerKeys.add(key);
    const [type, side, systemKey] = LEDGERS[key];
    add('chart_of_accounts', { id: ledgerId(scope.businessId, key), business_id: scope.businessId, code: `S:${key}`, name: key, account_type: type, normal_side: side, system_key: systemKey });
  }
  const financial = new Map<string, Row>();
  const defaultAccount = settings.find(row => row.key === 'default_financial_account_id')?.value_json;
  for (const row of rows('financial_accounts')) {
    const accountId = id(row), type = text(row, 'account_type');
    if (!['cash', 'bank', 'wallet'].includes(type) || row.ledger_key !== 'cash' || !ledgerKeys.has('cash') || financial.has(accountId)) unsupported('unsupported_financial_account');
    financial.set(accountId, row);
    add('chart_of_accounts', { id: cashLedgerId(accountId), business_id: scope.businessId, code: `F:${accountId}`, name: text(row, 'name', false), account_type: 'asset', normal_side: 'debit', system_key: `financial:${accountId}` });
    add('financial_accounts', { id: accountId, business_id: scope.businessId, name: text(row, 'name', false), account_type: type, currency_code: currency, ledger_account_id: cashLedgerId(accountId), is_default: defaultAccount === accountId ? 1 : 0, created_at: timestamp(row, 'created_at'), updated_at: timestamp(row, 'updated_at'), archived_at: nullableText(row, 'archived_at') });
  }
  const invoices = planServiceInvoices(scope, currency, rows, add);
  const journals = new Map<string, Row>();
  const lines = rows('journal_lines');
  const linesByJournal = new Map<string, Row[]>();
  for (const line of lines) {
    const journalId = id(line, 'journal_entry_id');
    const linked = linesByJournal.get(journalId) ?? [];
    linked.push(line);
    linesByJournal.set(journalId, linked);
  }
  const operationIds = new Set<string>();
  for (const row of rows('journal_entries')) {
    const journalId = id(row), operationId = id(row, 'operation_id');
    const command = text(row, 'source_type');
    const invoice = invoices.get(operationId);
    if (row.state !== 'posted' || row.reversal_of_id !== null || journals.has(journalId) || operationIds.has(operationId)) unsupported('unsupported_capital_journal');
    journals.set(journalId, row);
    operationIds.add(operationId);
    const transactionDate = date(row, 'transaction_date');
    const journalLines = linesByJournal.get(journalId) ?? [];
    if (invoice) {
      if (command !== 'invoice' || transactionDate !== invoice.transactionDate) unsupported('invoice_journal_mismatch');
      let receivable = 0n, revenue = 0n, tax = 0n;
      for (const line of journalLines) {
        const key = text(line, 'account_key'), debit = integer(line, 'debit_minor'), credit = integer(line, 'credit_minor');
        if (!ledgerKeys.has(key) || line.financial_account_id !== null || (debit > 0) === (credit > 0)) unsupported('invoice_journal_mismatch');
        if (key === 'accounts_receivable' && credit === 0 && line.party_type === 'customer' && line.party_id === invoice.customer) {
          receivable += BigInt(debit);
        } else if (debit === 0 && line.party_type === null && line.party_id === null && key === 'service_revenue') {
          revenue += BigInt(credit);
        } else if (debit === 0 && line.party_type === null && line.party_id === null && key === 'sales_tax_payable') {
          tax += BigInt(credit);
        } else unsupported('invoice_journal_mismatch');
      }
      if (receivable !== BigInt(invoice.total) || revenue !== BigInt(invoice.net) || tax !== BigInt(invoice.tax)) unsupported('invoice_journal_mismatch');
      add('journal_entries', { id: journalId, business_id: scope.businessId, operation_id: operationId, entry_number: text(row, 'entry_number', false), transaction_date: transactionDate, description: text(row, 'source_type'), source_type: 'invoice', source_id: invoice.id, state: 'draft', currency_code: currency, created_at: timestamp(row, 'created_at'), posted_at: null });
      invoices.delete(operationId);
      continue;
    }
    if (!['owner_contribution', 'owner_withdrawal'].includes(command)) unsupported('unsupported_capital_journal');
    if (journalLines.length !== 2) unsupported('capital_journal_requires_two_lines');
    const cash = journalLines.find(line => line.account_key === 'cash') ?? unsupported('capital_cash_line_missing');
    const accountId = id(cash, 'financial_account_id');
    if (!financial.has(accountId)) unsupported('capital_financial_account_missing');
    const amount = integer(cash, command === 'owner_contribution' ? 'debit_minor' : 'credit_minor', 1);
    let debit = 0, credit = 0;
    const seenKeys = new Set<string>();
    for (const line of journalLines) {
      const key = text(line, 'account_key'), d = integer(line, 'debit_minor'), c = integer(line, 'credit_minor');
      if (!['cash', 'owner_equity'].includes(key) || !ledgerKeys.has(key) || seenKeys.has(key) || line.party_type !== null || line.party_id !== null || (d > 0) === (c > 0)) unsupported('unsupported_capital_line');
      seenKeys.add(key);
      const isDebit = (command === 'owner_contribution') === (key === 'cash');
      if ((isDebit ? d : c) !== amount || (isDebit ? c : d) !== 0 || (key === 'cash' ? line.financial_account_id !== accountId : line.financial_account_id !== null)) unsupported('capital_amount_mismatch');
      debit += d; credit += c;
    }
    if (!Number.isSafeInteger(debit) || debit !== credit || debit !== amount) unsupported('unbalanced_capital_journal');
    // Migration 016 intentionally excludes operations and command payloads. This
    // local FK/provenance row records only the delivered journal identity. It is
    // not an authoritative command receipt and carries no reconstructed result.
    // Insert already completed so the local update trigger creates no intent.
    add('operations', { id: operationId, business_id: scope.businessId, operation_type: 'server.journal_import', entity_type: 'journal', entity_id: journalId, state: 'completed', result_json: null, created_at: timestamp(row, 'created_at'), completed_at: null });
    add('journal_entries', { id: journalId, business_id: scope.businessId, operation_id: operationId, entry_number: text(row, 'entry_number', false), transaction_date: transactionDate, description: text(row, 'source_type'), source_type: text(row, 'source_type'), source_id: operationId, state: 'draft', currency_code: currency, created_at: timestamp(row, 'created_at'), posted_at: null });
  }
  if (invoices.size) unsupported('missing_invoice_journal');
  for (const line of lines) {
    if (!journals.has(id(line, 'journal_entry_id'))) unsupported('orphan_capital_line');
    const key = text(line, 'account_key');
    add('journal_lines', { id: id(line), business_id: scope.businessId, journal_entry_id: id(line, 'journal_entry_id'), account_id: key === 'cash' ? cashLedgerId(id(line, 'financial_account_id')) : ledgerId(scope.businessId, key), debit_minor: integer(line, 'debit_minor'), credit_minor: integer(line, 'credit_minor'), party_type: nullableText(line, 'party_type'), party_id: nullableText(line, 'party_id'), memo: '' });
  }
  for (const row of settings) {
    const key = text(row, 'key', false);
    if (!['default_warehouse_id', 'default_financial_account_id', 'default_tax_rate_bps', 'negative_stock_allowed', 'default_payment_method', 'invoice_preferences', 'business_profile', 'purchase_prefix'].includes(key)) unsupported('unsupported_business_setting');
    if (key === 'purchase_prefix' && (typeof row.value_json !== 'string' || !/^[A-Z0-9-]{1,12}$/.test(row.value_json))) unsupported('invalid_purchase_prefix');
    add('business_settings', { business_id: scope.businessId, key, value_json: canonicalJson(row.value_json), updated_at: timestamp(row, 'updated_at') }, ['business_id', 'key']);
  }
  const periods = rows('accounting_periods').map(row => {
    if (row.created_at == null || row.updated_at == null || row.closed_at == null) unsupported('accounting_period_history_required');
    const status = text(row, 'status');
    const startDate = date(row, 'start_date'), endDate = date(row, 'end_date');
    const createdAt = timestamp(row, 'created_at'), updatedAt = timestamp(row, 'updated_at');
    const closedAt = timestamp(row, 'closed_at');
    const reopenedAt = row.reopened_at === null ? null : timestamp(row, 'reopened_at');
    const actor = id(row, 'actor_user_id');
    if (endDate < startDate || !['closed', 'reopened'].includes(status) || (status === 'reopened') !== (reopenedAt !== null) ||
      Date.parse(createdAt) > Date.parse(closedAt) || Date.parse(updatedAt) < Date.parse(closedAt) ||
      (reopenedAt !== null && (Date.parse(reopenedAt) < Date.parse(closedAt) || Date.parse(reopenedAt) > Date.parse(updatedAt)))) {
      unsupported('invalid_accounting_period');
    }
    return { id: id(row), business_id: scope.businessId, start_date: startDate, end_date: endDate, status,
      authority_name: actor, reason: text(row, 'reason', false),
      closed_at: closedAt, reopened_at: reopenedAt, created_at: createdAt, updated_at: updatedAt };
  }).sort((a, b) => a.start_date.localeCompare(b.start_date));
  for (const [index, period] of periods.entries()) {
    if (index > 0 && periods[index - 1]!.end_date >= period.start_date) unsupported('overlapping_accounting_periods');
    add('accounting_periods', period);
  }
  return plan;
}

async function pendingLocal(tx: DatabaseTransaction, businessId: string): Promise<boolean> {
  return !!await tx.getFirstAsync("SELECT 1 FROM sync_outbox WHERE business_id=? AND status<>'confirmed' LIMIT 1", businessId);
}
async function verifyPlan(tx: DatabaseTransaction, plan: Insert[], businessId: string): Promise<string[]> {
  const blockers: string[] = [];
  for (const insert of plan) {
    const expected = insert.table === 'journal_entries' ? { ...insert.row, state: 'posted', posted_at: insert.row.created_at } : insert.row;
    const columns = Object.keys(expected);
    const actual = await tx.getFirstAsync<Record<string, Value>>(`SELECT ${columns.join(',')} FROM ${insert.table} WHERE ${insert.keys.map(key => `${key}=?`).join(' AND ')}`, ...insert.keys.map(key => insert.row[key]));
    if (!actual || canonicalJson(actual) !== canonicalJson(expected)) blockers.push(`projection_mismatch:${insert.table}`);
  }
  for (const table of new Set(plan.map(insert => insert.table))) {
    const count = await tx.getFirstAsync<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table} WHERE ${table === 'businesses' ? 'id' : 'business_id'}=?`, businessId);
    if (count?.n !== plan.filter(insert => insert.table === table).length) blockers.push(`projection_count_mismatch:${table}`);
  }
  if ((await tx.getAllAsync('PRAGMA foreign_key_check')).length) blockers.push('foreign_key_check_failed');
  if (await tx.getFirstAsync(`SELECT 1 FROM journal_entries e LEFT JOIN journal_lines l ON l.business_id=e.business_id AND l.journal_entry_id=e.id WHERE e.business_id=? GROUP BY e.id HAVING e.state<>'posted' OR COUNT(l.id)<2 OR SUM(l.debit_minor)<>SUM(l.credit_minor) LIMIT 1`, businessId)) blockers.push('journal_verification_failed');
  return [...new Set(blockers)];
}

/** Readiness is intentionally fail-closed until the entire financial schema and
 * document-number authority have a reviewed projection. A staging count alone
 * can never establish a usable business. Call from the existing sync runtime. */
export function createBusinessRecovery(requestedScope: DownloadScope, assertCurrent?: () => void) {
  const scope = { ...requestedScope }, write = scopedDownloadWrite(scope, assertCurrent);
  const params = [scope.projectUrl, scope.accountId, scope.businessId] as const;
  const load = async (tx: DatabaseTransaction) => {
    await assertDownloadDevice(tx, scope);
    const recovery = await tx.getFirstAsync<RecoveryRow>('SELECT state,schema_version,snapshot_cursor,manifest_json FROM sync_recovery_state WHERE project_url=? AND account_id=? AND business_id=?', ...params);
    if (!recovery || recovery.schema_version !== 1) unsupported('recovery_not_staged');
    const manifest = JSON.parse(recovery!.manifest_json) as RecoveryManifest;
    if ((manifest.snapshotRequest && !manifest.snapshot) ||
      (manifest.snapshot && manifest.snapshot.ordinal !== manifest.snapshot.rowCount)) unsupported('download_incomplete_or_scope_changed');
    const checkpoint = await tx.getFirstAsync<{ cursor: string; schema_version: number; device_id: string; device_generation: number }>('SELECT cursor,schema_version,device_id,device_generation FROM sync_download_checkpoints WHERE project_url=? AND account_id=? AND business_id=?', ...params);
    if (!checkpoint || checkpoint.schema_version !== 1 || checkpoint.device_id !== scope.deviceId || checkpoint.device_generation !== scope.generation || !manifest.download?.complete || manifest.download.cursor !== checkpoint.cursor || manifest.download.deviceId !== scope.deviceId || manifest.download.generation !== scope.generation) unsupported('download_incomplete_or_scope_changed');
    if (!manifest.download?.snapshotCursor || manifest.download.snapshotCursor !== checkpoint!.cursor || recovery!.snapshot_cursor !== checkpoint!.cursor) unsupported('consistent_snapshot_required');
    const staged = await tx.getAllAsync<StagedRow>('SELECT table_name,record_key,revision,row_json FROM sync_server_records WHERE project_url=? AND account_id=? AND business_id=? ORDER BY table_name,record_key', ...params);
    return { manifest, staged };
  };
  const save = async (tx: DatabaseTransaction, manifest: RecoveryManifest, blockers: string[], projected: boolean, records: number): Promise<RecoveryResult> => {
    manifest.projection = { version: 1, status: projected ? 'projected' : 'blocked', blockers, records };
    await tx.runAsync("UPDATE sync_recovery_state SET state='verifying',manifest_json=?,updated_at=? WHERE project_url=? AND account_id=? AND business_id=?", canonicalJson(manifest), new Date().toISOString(), ...params);
    return { ready: false, writable: false, projected, blockers, records };
  };
  return {
    projectSupportedSnapshot: () => write(async tx => {
      const { manifest, staged } = await load(tx);
      if (await pendingLocal(tx, scope.businessId)) return save(tx, manifest, ['pending_local_operations'], false, 0);
      let plan: Insert[];
      try { plan = planProjection(scope, staged); } catch (error) {
        if (!(error instanceof DownloadIntegrityError)) throw error;
        return save(tx, manifest, [error.code], false, 0);
      }
      const existing = await tx.getFirstAsync('SELECT id FROM businesses WHERE id=?', scope.businessId);
      if (existing) {
        if (manifest.projection?.status !== 'projected') return save(tx, manifest, ['existing_local_business_requires_reconciliation'], false, 0);
        const blockers = await verifyPlan(tx, plan, scope.businessId);
        return save(tx, manifest, [...blockers, ...FULL_PROJECTION_BLOCKERS], blockers.length === 0, plan.length);
      }
      const insertPlanned = async (insert: Insert) => {
        const columns = Object.keys(insert.row);
        await tx.runAsync(`INSERT INTO ${insert.table}(${columns.join(',')}) VALUES(${columns.map(() => '?').join(',')})`, ...columns.map(key => insert.row[key]));
      };
      for (const insert of plan) if (insert.table !== 'accounting_periods') await insertPlanned(insert);
      // Lines are inserted while the parent is a draft. Normal production balance
      // and immutability triggers validate the transition; none are disabled.
      for (const insert of plan.filter(item => item.table === 'journal_entries')) await tx.runAsync("UPDATE journal_entries SET state='posted',posted_at=? WHERE business_id=? AND id=? AND state='draft'", insert.row.created_at, scope.businessId, insert.row.id);
      // Import exact locks after historical journals have passed posting
      // triggers. Both are written within the same transaction.
      for (const insert of plan) if (insert.table === 'accounting_periods') await insertPlanned(insert);
      const blockers = await verifyPlan(tx, plan, scope.businessId);
      if (blockers.length) unsupported(blockers[0]); // rolls back the ENTIRE projection
      await tx.runAsync(`INSERT INTO sync_business_state(business_id,account_id,project_url,state,reason,download_cursor,updated_at) VALUES(?,?,?,'gated',?,?,?)
        ON CONFLICT(business_id) DO UPDATE SET state='gated',reason=excluded.reason,download_cursor=excluded.download_cursor,updated_at=excluded.updated_at`, scope.businessId, scope.accountId, scope.projectUrl, 'Full financial recovery and write authority verification required.', manifest.download!.cursor, new Date().toISOString());
      return save(tx, manifest, [...FULL_PROJECTION_BLOCKERS], true, plan.length);
    }),
    verifyReady: () => write(async tx => {
      const { manifest, staged } = await load(tx);
      const blockers: string[] = [];
      if (await pendingLocal(tx, scope.businessId)) blockers.push('pending_local_operations');
      if (manifest.projection?.status !== 'projected') blockers.push('production_projection_missing');
      let count = 0;
      try { const plan = planProjection(scope, staged); count = plan.length; blockers.push(...await verifyPlan(tx, plan, scope.businessId)); }
      catch (error) { if (!(error instanceof DownloadIntegrityError)) throw error; blockers.push(error.code); }
      return save(tx, manifest, [...new Set([...blockers, ...FULL_PROJECTION_BLOCKERS])], blockers.length === 0, count);
    }),
  };
}
