import type { DatabaseTransaction } from '@/database/client';
import { roundRatio } from '@/domain/money';
import { storedPaymentMethods } from '@/services/paymentPreferences';
import { canonicalJson } from './canonical';
import { assertDownloadDevice, decimalCursor, DownloadIntegrityError, scopedDownloadWrite, type DownloadScope, type RecoveryManifest } from './download';

type Row = Record<string, unknown>;
type Value = string | number | null;
interface Insert { table: string; row: Record<string, Value>; keys: string[] }
export interface StagedRow { table_name: string; record_key: string; revision: string; row_json: string | null }
interface RecoveryRow { state: string; schema_version: number; snapshot_cursor: string; manifest_json: string }
export interface RecoveryResult { ready: false; writable: false; projected: boolean; blockers: string[]; records: number }
const unsupported = (code: string): never => { throw new DownloadIntegrityError(code); };
export const FULL_PROJECTION_BLOCKERS = ['full_financial_document_projection_required', 'server_document_sequences_required', 'cloud_identity_reconciliation_required'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function text(row: Row, key: string, empty = true): string {
  const value = row[key];
  if (typeof value !== 'string' || (!empty && !value.trim())) return unsupported(`missing_text:${key}`);
  return value;
}
// PostgreSQL financial child operations are MD5 digests cast to uuid (migration
// 005), as is the walk-in customer. Other entity and scope IDs stay strict.
function derivedUuid(row: Row, key: 'operation_id' | 'id' = 'operation_id'): string {
  const value = text(row, key, false);
  if (UUID.test(value)) return value;
  if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(value) || value === '00000000-0000-0000-0000-000000000000') {
    unsupported('invalid_uuid:' + key);
  }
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
const EVIDENCE_TABLES = new Set(['business_members', 'attachment_metadata']);
type StockEffect = { quantity: bigint; value: bigint };
type ProjectedDocument = { id: string; party: string; kind: 'invoice' | 'purchase'; warehouse: string; transactionDate: string;
  capturedAt: string; total: number; serviceNet: bigint; productNet: bigint; tax: number; stockCost: bigint; stock: Map<string, StockEffect>; walkIn: boolean };
type RecoveredReturn = {
  id: string; operation: string; kind: 'sales_return' | 'purchase_return'; original: ProjectedDocument;
  date: string; created: string; number: string; total: bigint; net: bigint; tax: bigint; cost: bigint; stock: Map<string, StockEffect>;
};
type RecoveredCorrection = {
  id: string; operation: string; originalJournal: string; reversal: string;
  date: string; created: string; reason: string; originalType: string; target: string;
};
type RecoveredCancellation = {
  id: string; operation: string; originalJournal: string; reversal: string;
  date: string; created: string; reason: string; document: ProjectedDocument;
};
type RecoveredOpening = {
  id: string; party: string; partyType: 'customer' | 'supplier'; date: string; amount: number; created: string;
};
type ProjectedPayment = { id: string; party: string; partyType: 'customer' | 'supplier'; account: string; date: string; amount: number; allocated: bigint; command: string };

function planTradeDocuments(
  scope: DownloadScope, currency: string, rows: (table: string) => Row[],
  add: (table: string, row: Record<string, Value>) => void,
  cancelledDates: ReadonlyMap<string, string>,
) {
  const documents = new Map<string, ProjectedDocument>();
  const items = new Map<string, Row[]>();
  for (const item of rows('financial_document_items')) {
    const document = id(item, 'document_id');
    const lines = items.get(document) ?? [];
    lines.push(item);
    items.set(document, lines);
  }
  const customers = new Map(rows('customers').map(row => [row.id, row]));
  const suppliers = new Set(rows('suppliers').map(row => row.id));
  const warehouses = new Set(rows('warehouses').map(row => row.id));
  const catalog = new Map(rows('catalog_items').map(row => [row.id, row]));
  for (const row of rows('financial_documents')) {
    const kind = row.kind;
    if (kind === 'expense' || kind === 'opening' || kind === 'sales_return' || kind === 'purchase_return') continue;
    if ((kind !== 'invoice' && kind !== 'purchase') || row.state !== 'posted' || row.snapshot_status !== 'captured' ||
      row.original_id !== null || row.party_type !== (kind === 'invoice' ? 'customer' : 'supplier')) return unsupported('unsupported_projection:financial_documents');
    const purchase = kind === 'purchase';
    const document = id(row), operation = purchase ? id(row, 'operation_id') : derivedUuid(row);
    const party = text(row, 'party_id', false), warehouse = id(row, 'warehouse_id');
    const walkIn = !purchase && customers.get(party)?.is_walk_in === true;
    if (!walkIn) id(row, 'party_id');
    const lines = items.get(document) ?? unsupported('missing_invoice_lines');
    if (!(purchase ? suppliers : customers).has(party) || !warehouses.has(warehouse) || documents.has(operation)) {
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
    add('operations', { id: operation, business_id: scope.businessId, operation_type: `server.${kind}_import`, entity_type: kind, entity_id: document, state: 'completed', result_json: null, created_at: capturedAt, completed_at: null });
    const cancelledAt = cancelledDates.get(document);
    const header = { id: document, business_id: scope.businessId, warehouse_id: warehouse, operation_id: operation, currency_code: currency,
      transaction_date: transactionDate, due_date: row.due_date == null ? null : date(row, 'due_date'), state: cancelledAt ? 'cancelled' : 'finalized', subtotal_minor: gross, tax_minor: tax, shipping_minor: 0,
      charges_minor: 0, total_minor: total, finalized_at: capturedAt, created_at: capturedAt, updated_at: cancelledAt ?? capturedAt };
    if (purchase) add('purchases', { ...header, purchase_number: number, supplier_id: party, discount_minor: discount });
    else add('invoices', { ...header, invoice_number: number, customer_id: walkIn ? null : party, item_discount_minor: discount, document_discount_minor: 0, archived_at: null });
    const sums = { gross: 0n, discount: 0n, net: 0n, tax: 0n, total: 0n };
    const stock = new Map<string, StockEffect>();
    let productNet = 0n, serviceNet = 0n, stockCost = 0n;
    for (const line of lines) {
      const item = id(line, 'catalog_item_id'), snapshot = jsonObject(line.catalog_snapshot);
      const grossMinor = integer(line, 'gross_minor'), discountMinor = integer(line, 'item_discount_minor');
      const taxable = integer(line, 'subtotal_minor'), taxMinor = integer(line, 'tax_minor'), lineTotal = integer(line, 'total_minor');
      const taxInclusive = flag(line, 'tax_inclusive'), taxRate = integer(line, 'tax_rate_bps');
      const product = snapshot.kind === 'product', catalogItem = catalog.get(item);
      const tracked = product && snapshot.tracks_inventory === true;
      const cost = integer(line, 'cost_minor'), quantity = integer(line, 'quantity_milli', 1), price = integer(line, 'unit_price_minor');
      if (snapshot.id !== item || (snapshot.kind !== 'service' && !product) || catalogItem?.kind !== snapshot.kind || line.snapshot_status !== 'captured' ||
        (product && (typeof snapshot.tracks_inventory !== 'boolean' || catalogItem?.tracks_inventory !== snapshot.tracks_inventory)) ||
        (!tracked && (purchase || cost !== 0)) ||
        (purchase && (taxInclusive || cost !== lineTotal)) ||
        line.original_item_id !== null || line.restock !== false || line.document_discount_minor !== 0 || line.landed_charges_minor !== 0 ||
        taxRate > 10000 || discountMinor > grossMinor || grossMinor - discountMinor !== taxable + (taxInclusive ? taxMinor : 0) || taxable + taxMinor !== lineTotal) {
        unsupported('unsupported_trade_document_line');
      }
      sums.gross += BigInt(grossMinor); sums.discount += BigInt(discountMinor); sums.net += BigInt(taxable); sums.tax += BigInt(taxMinor); sums.total += BigInt(lineTotal);
      if (product) productNet += BigInt(taxable);
      else serviceNet += BigInt(taxable);
      if (tracked) {
        stockCost += BigInt(cost);
        const effect = stock.get(item) ?? { quantity: 0n, value: 0n };
        const direction = purchase ? 1n : -1n;
        effect.quantity += BigInt(quantity) * direction;
        effect.value += BigInt(cost) * direction;
        stock.set(item, effect);
      }
      const common = { id: id(line), business_id: scope.businessId, catalog_item_id: item, description_snapshot: text(snapshot, 'name', false),
        quantity_milli: quantity, gross_minor: grossMinor, discount_minor: discountMinor, tax_rate_bps: taxRate, tax_minor: taxMinor, total_minor: lineTotal };
      if (purchase) add('purchase_items', { ...common, purchase_id: document, unit_cost_minor: price });
      else add('invoice_items', { ...common, invoice_id: document, item_type: product ? 'product' : 'service', sku_snapshot: nullableText(snapshot, 'sku') ?? '',
        unit_price_minor: price, document_discount_minor: 0, taxable_minor: taxable, cost_minor: cost, tax_inclusive: taxInclusive });
    }
    if (sums.gross !== BigInt(gross) || sums.discount !== BigInt(discount) || sums.net !== BigInt(net) || sums.tax !== BigInt(tax) || sums.total !== BigInt(total)) {
      unsupported('invoice_projection_total_mismatch');
    }
    documents.set(operation, { id: document, party, kind, warehouse, transactionDate, capturedAt, total, serviceNet, productNet, tax, stockCost, stock, walkIn });
    items.delete(document);
  }
  for (const row of rows('financial_documents')) {
    if (row.kind === 'sales_return' || row.kind === 'purchase_return') items.delete(id(row));
  }
  if (items.size) unsupported('orphan_invoice_line');
  return documents;
}

function projectReturns(
  businessId: string, rows: (table: string) => Row[], documents: ReadonlyMap<string, ProjectedDocument>,
  cancelled: ReadonlyMap<string, string>, add: (table: string, row: Record<string, Value>) => void,
) {
  const returns = new Map<string, RecoveredReturn>();
  const byId = new Map([...documents.values()].map(document => [document.id, document]));
  const documentItems = rows('financial_document_items');
  const itemById = new Map(documentItems.map(line => [id(line), line]));
  const used = new Map<string, { quantity: bigint; net: bigint; tax: bigint; cost: bigint }>();
  const returnRows = rows('financial_documents').filter(row => row.kind === 'sales_return' || row.kind === 'purchase_return');
  returnRows.sort((a, b) => Date.parse(timestamp(a, 'captured_at')) - Date.parse(timestamp(b, 'captured_at')));
  for (const row of returnRows) {
    const kind = row.kind === 'sales_return' ? 'sales_return' : 'purchase_return';
    const sale = kind === 'sales_return';
    const original = byId.get(id(row, 'original_id')) ?? unsupported('return_original_missing');
    const operation = id(row, 'operation_id'), documentId = id(row), transactionDate = date(row, 'transaction_date');
    const number = text(row, 'document_number', false);
    if (original.kind !== (sale ? 'invoice' : 'purchase') || row.party_type !== (sale ? 'customer' : 'supplier') ||
      row.party_id !== original.party || row.warehouse_id !== original.warehouse || original.walkIn ||
      row.state !== 'posted' || row.snapshot_status !== 'inherited' || cancelled.has(original.id) ||
      transactionDate < original.transactionDate || returns.has(operation) || documents.has(operation)) unsupported('return_projection_mismatch');
    const created = timestamp(row, 'captured_at');
    const total = BigInt(integer(row, 'total_minor', 1));
    const stock = new Map<string, StockEffect>();
    const lines = documentItems.filter(line => line.document_id === documentId);
    if (!lines.length) unsupported('return_lines_missing');
    add('operations', { id: operation, business_id: businessId, operation_type: 'server.return_import',
      entity_type: kind, entity_id: documentId, state: 'completed', result_json: null, created_at: created, completed_at: null });
    add(sale ? 'sales_returns' : 'purchase_returns', { id: documentId, business_id: businessId, return_number: number,
      operation_id: operation, transaction_date: transactionDate, total_minor: Number(total), refund_minor: 0, created_at: created,
      ...(sale ? {invoice_id: original.id, customer_id: original.party} : {purchase_id: original.id, supplier_id: original.party}) });
    let net = 0n, tax = 0n, cost = 0n;
    for (const line of lines) {
      const sourceId = id(line, 'original_item_id'), item = id(line, 'catalog_item_id');
      const source = itemById.get(sourceId) ?? unsupported('return_original_line_missing');
      const quantity = integer(line, 'quantity_milli', 1), subtotal = integer(line, 'subtotal_minor');
      const lineTax = integer(line, 'tax_minor'), value = integer(line, 'cost_minor');
      const restock = flag(line, 'restock');
      const carriesStock = !sale || (restock === 1 && original.stock.has(item));
      if (source.document_id !== original.id || source.catalog_item_id !== item || line.unit_price_minor !== source.unit_price_minor ||
          line.snapshot_status !== 'inherited' || line.total_minor !== subtotal + lineTax ||
          (!sale && (restock || lineTax)) || (!carriesStock && value)) unsupported('return_line_mismatch');
      const previous = used.get(sourceId) ?? {quantity: 0n, net: 0n, tax: 0n, cost: 0n};
      const originalQuantity = integer(source, 'quantity_milli', 1);
      const portion = (amount: number) => roundRatio(BigInt(amount) * (previous.quantity + BigInt(quantity)), originalQuantity) -
        roundRatio(BigInt(amount) * previous.quantity, originalQuantity);
      if (subtotal !== portion(integer(source, sale ? 'subtotal_minor' : 'total_minor')) ||
          (sale && (lineTax !== portion(integer(source, 'tax_minor')) ||
            (carriesStock && value !== portion(integer(source, 'cost_minor')))))) unsupported('return_allocation_mismatch');
      previous.quantity += BigInt(quantity);
      previous.net += BigInt(subtotal);
      previous.tax += BigInt(lineTax);
      previous.cost += BigInt(value);
      if (previous.quantity > BigInt(integer(source, 'quantity_milli', 1)) ||
        previous.net > BigInt(integer(source, sale ? 'subtotal_minor' : 'total_minor')) ||
        previous.tax > BigInt(integer(source, 'tax_minor')) ||
        (sale && previous.cost > BigInt(integer(source, 'cost_minor')))) unsupported('return_exceeds_original');
      used.set(sourceId, previous);
      net += BigInt(subtotal);
      tax += BigInt(lineTax);
      cost += BigInt(value);
      if (carriesStock) {
        const effect = stock.get(item) ?? {quantity: 0n, value: 0n};
        const direction = sale ? 1n : -1n;
        effect.quantity += BigInt(quantity) * direction;
        effect.value += BigInt(value) * direction;
        stock.set(item, effect);
      }
      add(sale ? 'sales_return_items' : 'purchase_return_items', { id: id(line), business_id: businessId,
        return_id: documentId, quantity_milli: quantity, total_minor: subtotal + lineTax,
        ...(sale ? {invoice_item_id: sourceId, subtotal_minor: subtotal, tax_minor: lineTax, cost_minor: value, restockable: restock}
          : {purchase_item_id: sourceId}) });
    }
    if (net + tax !== total) unsupported('return_total_mismatch');
    returns.set(operation, {id: documentId, operation, kind, original, date: transactionDate, created, number, total, net, tax, cost, stock});
  }
  return returns;
}

function verifyReturnJournal(returned: RecoveredReturn, lines: Row[], ledgers: ReadonlySet<string>) {
  const sale = returned.kind === 'sales_return';
  const control = sale ? 'accounts_receivable' : 'accounts_payable';
  const advance = sale ? 'customer_advances' : 'supplier_advances';
  const adjustment = returned.cost > returned.total ? 'inventory_losses' : 'other_income';
  const amounts = sale ? new Map([['sales_returns', returned.net], ['sales_tax_payable', returned.tax],
    ['inventory', returned.cost], ['cost_of_goods_sold', -returned.cost]])
    : new Map([['inventory', -returned.cost], [adjustment, returned.cost - returned.total]]);
  let partyAmount = 0n;
  for (const line of lines) {
    const key = text(line, 'account_key'), debit = integer(line, 'debit_minor'), credit = integer(line, 'credit_minor');
    const effect = BigInt(debit) - BigInt(credit);
    if (!ledgers.has(key) || line.financial_account_id !== null || (debit > 0) === (credit > 0)) unsupported('return_journal_mismatch');
    if (key === control || key === advance) {
      if (line.party_id !== returned.original.party || line.party_type !== (sale ? 'customer' : 'supplier') ||
          (sale ? effect >= 0n : effect <= 0n)) unsupported('return_journal_party_mismatch');
      partyAmount += effect;
      continue;
    }
    const left = amounts.get(key);
    if (line.party_type !== null || line.party_id !== null || left === undefined ||
        (effect > 0n ? left < effect : left > effect)) unsupported('return_journal_mismatch');
    amounts.set(key, left! - effect);
  }
  if (partyAmount !== (sale ? -returned.total : returned.total) || [...amounts.values()].some(value => value !== 0n)) unsupported('return_journal_mismatch');
}

function projectStock(
  businessId: string, rows: (table: string) => Row[], documents: ReadonlyMap<string, ProjectedDocument>,
  add: (table: string, row: Record<string, Value>, keys?: string[]) => void,
  cancellations: ReadonlyMap<string, RecoveredCancellation>,
  returns: ReadonlyMap<string, RecoveredReturn>,
) {
  const byOperation = new Map<string, StockEffect>();
  const positions = new Map<string, StockEffect & { updated: string }>();
  const inventory = new Map<string, { command: string; item: string; warehouse: string; destination: string | null;
    reason: string; created: string; date: string; moves: Map<string, StockEffect> }>();
  const products = new Set(rows('catalog_items').filter(row => row.kind === 'product' && row.tracks_inventory === true).map(row => row.id));
  const warehouses = new Set(rows('warehouses').map(row => row.id));
  for (const row of rows('stock_movements')) {
    const operation = derivedUuid(row), item = id(row, 'catalog_item_id'), warehouse = id(row, 'warehouse_id');
    const cancellation = cancellations.get(operation);
    const returned = returns.get(operation);
    const document = documents.get(operation) ?? cancellation?.document;
    const quantity = integer(row, 'quantity_delta_milli', -Number.MAX_SAFE_INTEGER), value = integer(row, 'value_delta_minor', -Number.MAX_SAFE_INTEGER);
    const movementDate = date(row, 'transaction_date');
    if (!quantity || (quantity > 0 ? value < 0 : value > 0)) unsupported('stock_movement_projection_mismatch');
    let movementType: string, sourceType: string, sourceId: string, created: string, reason = '';
    if (document) {
      if (!document.stock.has(item) || document.warehouse !== warehouse ||
        (cancellation?.date ?? document.transactionDate) !== movementDate ||
        ((document.kind === 'purchase') !== !!cancellation ? quantity < 0 : quantity > 0)) unsupported('stock_movement_projection_mismatch');
      const operationKey = `${operation}:${item}`;
      const effect = byOperation.get(operationKey) ?? { quantity: 0n, value: 0n };
      effect.quantity += BigInt(quantity);
      effect.value += BigInt(value);
      byOperation.set(operationKey, effect);
      movementType = cancellation ? 'reversal' : document.kind === 'purchase' ? 'purchase' : 'sale';
      sourceType = cancellation ? 'transaction_correction' : document.kind;
      sourceId = document.id;
      created = cancellation?.created ?? document.capturedAt;
      reason = cancellation?.reason ?? '';
    } else if (returned) {
      if (!returned.stock.has(item) || returned.original.warehouse !== warehouse || returned.date !== movementDate ||
        (returned.kind === 'sales_return' ? quantity < 0 : quantity > 0)) unsupported('return_stock_mismatch');
      const key = `${operation}:${item}`;
      const effect = byOperation.get(key) ?? { quantity: 0n, value: 0n };
      effect.quantity += BigInt(quantity);
      effect.value += BigInt(value);
      byOperation.set(key, effect);
      movementType = sourceType = returned.kind;
      sourceId = returned.id;
      created = returned.created;
    } else {
      if (!row.stock_recovery_v1) unsupported('unsupported_stock_operation');
      const evidence = jsonObject(row.stock_recovery_v1);
      const command = text(evidence, 'command'), from = id(evidence, 'warehouse_id');
      const destination = evidence.destination_id === null ? null : id(evidence, 'destination_id');
      const transfer = command === 'stock_transfer';
      created = timestamp(evidence, 'created_at');
      reason = text(evidence, 'reason', false);
      if (!['opening_stock','stock_adjust','stock_reconcile','stock_transfer'].includes(command) ||
        !products.has(item) || !warehouses.has(warehouse) || !warehouses.has(from) || evidence.item_id !== item ||
        (command === 'opening_stock' && quantity < 0) ||
        (transfer ? destination === from || !warehouses.has(destination) ||
          (warehouse === from ? quantity >= 0 : warehouse !== destination || quantity <= 0)
          : destination !== null || warehouse !== from)) unsupported('stock_movement_projection_mismatch');
      const prior = inventory.get(operation);
      if (prior && (prior.command !== command || prior.item !== item || prior.warehouse !== from ||
        prior.destination !== destination || prior.date !== movementDate || prior.created !== created || prior.reason !== reason ||
        prior.moves.has(warehouse))) unsupported('stock_movement_projection_mismatch');
      const group = prior ?? { command, item, warehouse: from, destination, reason, created, date: movementDate, moves: new Map() };
      group.moves.set(warehouse, { quantity: BigInt(quantity), value: BigInt(value) });
      inventory.set(operation, group);
      if (!prior) add('operations', { id: operation, business_id: businessId, operation_type: 'server.stock_import',
        entity_type: 'stock_movement', entity_id: id(row), state: 'completed', result_json: null, created_at: created, completed_at: null });
      movementType = command === 'opening_stock' ? 'opening' : command === 'stock_reconcile' ? 'reconciliation' :
        transfer ? (quantity > 0 ? 'transfer_in' : 'transfer_out') : (quantity > 0 ? 'adjustment_in' : 'adjustment_out');
      sourceType = command;
      sourceId = operation;
    }
    const positionKey = `${item}:${warehouse}`;
    const position = positions.get(positionKey) ?? { quantity: 0n, value: 0n, updated: created };
    position.quantity += BigInt(quantity);
    position.value += BigInt(value);
    if (Date.parse(created) > Date.parse(position.updated)) position.updated = created;
    positions.set(positionKey, position);
    add('stock_movements', { id: id(row), business_id: businessId, catalog_item_id: item, warehouse_id: warehouse, operation_id: operation,
      movement_type: movementType, quantity_delta_milli: quantity, value_delta_minor: value,
      unit_cost_snapshot_minor: roundRatio(BigInt(Math.abs(value)) * 1000n, Math.abs(quantity)), source_type: sourceType,
      source_id: sourceId, transaction_date: movementDate, created_at: created, ...(reason ? { reason } : {}) });
  }
  for (const group of inventory.values()) {
    const first = group.moves.get(group.warehouse)!;
    if (group.destination !== null) {
      const last = group.moves.get(group.destination);
      if (!first || !last || group.moves.size !== 2 || first.value + last.value !== 0n ||
        first.quantity + last.quantity !== 0n) unsupported('stock_transfer_projection_mismatch');
    } else if (!first || group.moves.size !== 1) unsupported('stock_movement_projection_mismatch');
  }
  for (const [operation, document] of documents) for (const [item, expected] of document.stock) {
    const actual = byOperation.get(`${operation}:${item}`);
    if (actual?.quantity !== expected.quantity || actual.value !== expected.value) unsupported('stock_movement_projection_mismatch');
  }
  for (const [operation, { document }] of cancellations) for (const [item, expected] of document.stock) {
    const actual = byOperation.get(`${operation}:${item}`);
    if (actual?.quantity !== -expected.quantity || actual.value !== -expected.value) unsupported('cancellation_stock_mismatch');
  }
  for (const [operation, returned] of returns) for (const [item, expected] of returned.stock) {
    const actual = byOperation.get(`${operation}:${item}`);
    if (actual?.quantity !== expected.quantity || actual.value !== expected.value) unsupported('return_stock_mismatch');
  }
  for (const row of rows('stock_balances')) {
    const item = id(row, 'catalog_item_id'), warehouse = id(row, 'warehouse_id');
    const quantity = integer(row, 'quantity_milli'), value = integer(row, 'inventory_value_minor');
    const key = `${item}:${warehouse}`;
    const position = positions.get(key) ?? unsupported('stock_balance_projection_mismatch');
    if (position.quantity !== BigInt(quantity) || position.value !== BigInt(value) || (quantity === 0 && value !== 0)) unsupported('stock_balance_projection_mismatch');
    add('stock_balances', { business_id: businessId, catalog_item_id: item, warehouse_id: warehouse, quantity_milli: quantity,
      inventory_value_minor: value, updated_at: position.updated }, ['business_id', 'catalog_item_id', 'warehouse_id']);
    positions.delete(key);
  }
  if (positions.size) unsupported('stock_balance_projection_mismatch');
  return inventory;
}

function projectOpenings(rows: (table: string) => Row[]) {
  const openings = new Map<string, RecoveredOpening>();
  const parties = new Set<string>();
  const customers = new Set(rows('customers').filter(row => row.is_walk_in !== true).map(row => row.id));
  const suppliers = new Set(rows('suppliers').map(row => row.id));
  for (const row of rows('financial_documents')) {
    if (row.kind !== 'opening') continue;
    const openingId = id(row), party = id(row, 'party_id'), operation = id(row, 'operation_id');
    const partyType = row.party_type === 'customer' ? 'customer' : row.party_type === 'supplier' ? 'supplier' : unsupported('opening_party_invalid');
    const amount = integer(row, 'total_minor', -Number.MAX_SAFE_INTEGER);
    const key = `${partyType}:${party}`;
    if (!amount || openings.has(operation) || parties.has(key) || !(partyType === 'customer' ? customers : suppliers).has(party) ||
      row.state !== 'posted' || row.original_id !== null || row.warehouse_id !== null || row.snapshot_status !== 'captured') {
      unsupported('opening_projection_mismatch');
    }
    parties.add(key);
    openings.set(operation, { id: openingId, party, partyType, amount, date: date(row, 'transaction_date'), created: timestamp(row, 'captured_at') });
  }
  return openings;
}

function projectPayments(
  business: string, currency: string, rows: (table: string) => Row[],
  documents: ReadonlyMap<string, ProjectedDocument>, accounts: ReadonlyMap<string, Row>,
  openings: ReadonlyMap<string, RecoveredOpening>, reversedPayments: ReadonlyMap<string, string>,
  add: (table: string, row: Record<string, Value>) => void,
) {
  const payments = new Map<string, ProjectedPayment>();
  const allocations = new Map<string, Row[]>();
  for (const row of rows('payment_allocations')) {
    const paymentId = id(row, 'payment_id');
    const linked = allocations.get(paymentId) ?? [];
    linked.push(row);
    allocations.set(paymentId, linked);
  }
  const parties = {
    customer: new Set(rows('customers').map(row => row.id)),
    supplier: new Set(rows('suppliers').map(row => row.id)),
  };
  const byId = new Map([...documents.values()].map(document => [document.id, document]));
  const walkInCustomers = new Set(rows('customers').filter(row => row.is_walk_in === true).map(row => row.id));
  const allocatedByDocument = new Map<string, bigint>();
  const journalDates = new Map(rows('journal_entries').map(row => [row.operation_id, row]));
  const openingById = new Map([...openings.values()].map(opening => [opening.id, opening]));
  const settled = new Map<string, bigint>();
  const paymentRows = [...rows('payments')].sort((a, b) =>
    Number(reversedPayments.has(id(b))) - Number(reversedPayments.has(id(a))));
  for (const row of paymentRows) {
    const command = text(row, 'kind');
    const refund = command === 'refund', settlement = command === 'opening_settlement', application = command === 'advance_application';
    const partyType = row.party_type === 'customer' || row.party_type === 'supplier' ? row.party_type : undefined;
    if (!partyType || !['receipt', 'supplier_payment', 'refund', 'opening_settlement', 'advance_application'].includes(command) ||
      (command === 'receipt' && partyType !== 'customer') || (command === 'supplier_payment' && partyType !== 'supplier') ||
      (!refund && !settlement && !application && row.opening_id !== null) || row.snapshot_status !== 'captured') {
      return unsupported('unsupported_projection:payments');
    }
    const operation = command === 'receipt' ? derivedUuid(row) : id(row, 'operation_id');
    const payment = id(row), party = text(row, 'party_id', false);
    // This local FK is a display reference only. The application has no cash effect.
    const account = application
      ? text({ defaultAccount: rows('business_settings').find(row => row.key === 'default_financial_account_id')?.value_json }, 'defaultAccount', false)
      : id(row, 'financial_account_id');
    if (application && row.financial_account_id !== null) unsupported('unexpected_application_cash_account');
    const walkIn = partyType === 'customer' && walkInCustomers.has(party);
    if (!walkIn) id(row, 'party_id');
    if (payments.has(operation) || documents.has(operation) || !accounts.has(account) || !parties[partyType].has(party)) unsupported('payment_projection_references');
    const transactionDate = date(row, 'transaction_date'), amount = integer(row, 'amount_minor', 1);
    const reversedAt = reversedPayments.get(payment) ?? null;
    if (((refund || settlement) && allocations.has(payment)) || ((refund || settlement || application) && walkIn)) unsupported('settlement_projection_mismatch');
    if (settlement || row.opening_id !== null) {
      const opening = openingById.get(id(row, 'opening_id')) ?? unsupported('settlement_opening_missing');
      if (opening.party !== party || opening.partyType !== partyType || opening.date > transactionDate ||
          (settlement ? opening.amount <= 0 : opening.amount >= 0)) unsupported('settlement_opening_mismatch');
      const used = (settled.get(opening.id) ?? 0n) + (reversedAt ? 0n : BigInt(amount));
      if (used > BigInt(Math.abs(opening.amount))) unsupported('settlement_exceeds_opening');
      settled.set(opening.id, used);
    }
    const journal = journalDates.get(operation) ?? unsupported('missing_payment_journal');
    const created = timestamp(journal, 'created_at');
    add('operations', { id: operation, business_id: business, operation_type: 'server.payment_import', entity_type: 'payment', entity_id: payment, state: 'completed', result_json: null, created_at: created, completed_at: null });
    // Old receipts can prove the posting without recording the tender. Retain that
    // distinction through the required storage enum, presentation and later corrections.
    const missingMethod = row.payment_method == null;
    const method = missingMethod ? 'other' :
      storedPaymentMethods.find(value => value === row.payment_method) ?? unsupported('missing_or_invalid_payment_method');
    add('payments', { id: payment, business_id: business, payment_number: text(row, 'document_number', false), operation_id: operation,
      direction: (partyType === 'customer') !== refund ? 'in' : 'out', party_type: walkIn ? 'other' : partyType, party_id: walkIn ? null : party, financial_account_id: account,
      currency_code: currency, payment_method: method, historical_method_missing: missingMethod ? 1 : 0, transaction_date: transactionDate, amount_minor: amount, state: reversedAt ? 'reversed' : 'posted', created_at: created, reversed_at: reversedAt });
    let matchedLater = 0n;
    let allocated = 0n;
    const linkedDocuments = new Set<string>();
    for (const allocation of allocations.get(payment) ?? []) {
      const documentId = id(allocation, 'document_id'), value = integer(allocation, 'amount_minor', 1);
      const document = byId.get(documentId) ?? unsupported('payment_projection_references');
      const matchId = id(allocation);
      const journal = journalDates.get(matchId);
      const later = journal?.source_type === 'payment_allocation';
      const effectiveDate = later ? date(journal, 'transaction_date') : transactionDate;
      if (later) {
        if (walkIn || application || settlement || refund || reversedAt || effectiveDate < transactionDate ||
          payments.has(matchId) || documents.has(matchId)) unsupported('invalid_payment_allocation');
        matchedLater += BigInt(value);
        payments.set(matchId, { id: payment, party, partyType, account, date: effectiveDate,
          amount: value, allocated: BigInt(value), command: 'payment_allocation' });
        add('operations', { id: matchId, business_id: business, operation_type: 'server.allocation_import',
          entity_type: 'payment', entity_id: payment, state: 'completed', result_json: null,
          created_at: timestamp(journal, 'created_at'), completed_at: null });
      }
      if (linkedDocuments.has(documentId) || document.party !== party || document.transactionDate > effectiveDate ||
        document.kind !== (partyType === 'customer' ? 'invoice' : 'purchase')) unsupported('payment_projection_references');
      linkedDocuments.add(documentId);
      const cumulative = (allocatedByDocument.get(documentId) ?? 0n) + (reversedAt ? 0n : BigInt(value));
      if (cumulative > BigInt(document.total)) unsupported('payment_projection_overallocation');
      allocatedByDocument.set(documentId, cumulative);
      allocated += BigInt(value);
      add('payment_allocations', { id: id(allocation), business_id: business, payment_id: payment, invoice_id: document.kind === 'invoice' ? documentId : null,
        purchase_id: document.kind === 'purchase' ? documentId : null, amount_minor: value, created_at: later ? timestamp(journal, 'created_at') : created });
    }
    if (allocated > BigInt(amount) || (application && allocated !== BigInt(amount))) unsupported('payment_projection_overallocation');
    if (walkIn) {
      const documentId = [...linkedDocuments][0];
      const document = documentId ? byId.get(documentId) : undefined;
      if (linkedDocuments.size !== 1 || !document?.walkIn || document.transactionDate !== transactionDate ||
        amount !== document.total || allocated !== BigInt(amount)) unsupported('walk_in_settlement_mismatch');
    }
    payments.set(operation, { id: payment, party, partyType, account, date: transactionDate, amount, allocated: allocated - matchedLater, command });
    allocations.delete(payment);
  }
  if (allocations.size) unsupported('orphan_payment_allocation');
  for (const document of documents.values()) {
    if (document.walkIn && allocatedByDocument.get(document.id) !== BigInt(document.total)) {
      unsupported('walk_in_settlement_mismatch');
    }
  }
  return payments;
}

function verifyPaymentJournal(payment: ProjectedPayment, lines: Row[], ledgers: ReadonlySet<string>) {
  const customer = payment.partyType === 'customer';
  const sign = customer ? 1n : -1n;
  const control = customer ? 'accounts_receivable' : 'accounts_payable';
  const advance = customer ? 'customer_advances' : 'supplier_advances';
  const amount = BigInt(payment.amount) * sign;
  const expected = payment.command === 'refund' ? new Map([['cash', -amount], [advance, amount]])
    : payment.command === 'opening_settlement' ? new Map([['cash', amount], [control, -amount]])
    : payment.command === 'advance_application' || payment.command === 'payment_allocation' ? new Map([[control, -amount], [advance, amount]])
    : new Map([['cash', amount], [control, -payment.allocated * sign], [advance, payment.allocated * sign - amount]]);
  for (const line of lines) {
    const key = text(line, 'account_key'), debit = integer(line, 'debit_minor'), credit = integer(line, 'credit_minor');
    if (!ledgers.has(key) || (debit > 0) === (credit > 0) || expected.get(key) !== BigInt(debit) - BigInt(credit)) unsupported('payment_journal_mismatch');
    if (key === 'cash' ? line.financial_account_id !== payment.account || line.party_type !== null || line.party_id !== null
      : line.financial_account_id !== null || line.party_type !== payment.partyType || line.party_id !== payment.party) unsupported('payment_journal_mismatch');
    expected.delete(key);
  }
  if ([...expected.values()].some(value => value !== 0n)) unsupported('payment_journal_mismatch');
}

function verifyTradeJournal(document: ProjectedDocument, lines: Row[], ledgers: ReadonlySet<string>) {
  const purchase = document.kind === 'purchase';
  const control = purchase ? 'accounts_payable' : 'accounts_receivable';
  const expected = purchase ? new Map([[control, -BigInt(document.total)], ['inventory', BigInt(document.total)]])
    : new Map([[control, BigInt(document.total)], ['service_revenue', -document.serviceNet], ['sales_revenue', -document.productNet],
      ['sales_tax_payable', -BigInt(document.tax)], ['inventory', -document.stockCost], ['cost_of_goods_sold', document.stockCost]]);
  for (const line of lines) {
    const key = text(line, 'account_key'), debit = integer(line, 'debit_minor'), credit = integer(line, 'credit_minor');
    const remaining = expected.get(key);
    const amount = BigInt(debit) - BigInt(credit);
    const partyMatches = key === control ? line.party_type === (purchase ? 'supplier' : 'customer') && line.party_id === document.party
      : line.party_type === null && line.party_id === null;
    if (remaining === undefined || !ledgers.has(key) || line.financial_account_id !== null || (debit > 0) === (credit > 0) || !partyMatches ||
      (amount > 0n ? remaining < amount : remaining > amount)) return unsupported('invoice_journal_mismatch');
    expected.set(key, remaining - amount);
  }
  if ([...expected.values()].some(value => value !== 0n)) unsupported('invoice_journal_mismatch');
}

/**
 * Project master data, owner capital and verified sales, purchases and payments.
 * Other financial histories stay staged until their effects can be reconciled.
 * All inserts are planned before writing and retain the production triggers.
 */
export function planProjection(scope: DownloadScope, staged: StagedRow[]): Insert[] {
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
  const supported = new Set(['businesses', ...Object.keys(MASTER_COLUMNS), 'catalog_variant_links', 'business_settings', 'ledger_accounts', 'financial_accounts', 'financial_documents', 'financial_document_items', 'payments', 'payment_allocations', 'stock_movements', 'stock_balances', 'journal_entries', 'journal_lines', 'accounting_periods', 'financial_corrections', ...EVIDENCE_TABLES]);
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
  const walkInCustomers = new Set(rows('customers').filter(row => row.is_walk_in === true).map(row => derivedUuid(row, 'id')));
  if (walkInCustomers.size > 1) unsupported('multiple_walk_in_customers');
  for (const [table, columns] of Object.entries(MASTER_COLUMNS)) for (const row of rows(table)) {
    // Local units have no archive field. Silently making an archived unit usable
    // would alter semantics, so that shape needs a later schema migration.
    if (table === 'units' && row.archived_at !== null) unsupported('archived_unit_projection_required');
    if (table === 'customers' && row.is_walk_in === true) continue;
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
  const correctionRows = rows('financial_corrections');
  const cancelledDates = new Map<string, string>();
  const reversedPayments = new Map<string, string>();
  const reversedExpenses = new Map<string, string>();
  for (const row of correctionRows) {
    const target = id(row, 'original_id');
    const kind = text(row, 'original_type');
    const index = kind === 'payment' ? reversedPayments : kind === 'expense' ? reversedExpenses
      : kind === 'invoice' || kind === 'purchase' ? cancelledDates : null;
    if (!index) {
      if (kind !== 'owner_contribution' && kind !== 'owner_withdrawal') unsupported('unsupported_financial_correction');
      continue;
    }
    if (index.has(target)) unsupported('duplicate_financial_correction');
    index.set(target, timestamp(row, 'created_at'));
  }
  const documents = planTradeDocuments(scope, currency, rows, add, cancelledDates);
  const documentsById = new Map([...documents.values()].map(document => [document.id, document]));
  const journalsById = new Map(rows('journal_entries').map(row => [id(row), row]));
  const cancellations = new Map<string, RecoveredCancellation>();
  const corrections = new Map<string, RecoveredCorrection>();
  const allocated = new Set(rows('payment_allocations').filter(row => !reversedPayments.has(text(row, 'payment_id'))).map(row => row.document_id));
  const financialById = new Map(rows('financial_documents').map(row => [row.id, row]));
  const paymentsById = new Map(rows('payments').map(row => [row.id, row]));
  for (const row of correctionRows) {
    const target = id(row, 'original_id');
    const originalType = text(row, 'original_type');
    const document = documentsById.get(target);
    const operation = id(row, 'operation_id'), originalJournal = id(row, 'original_journal_id'), reversal = id(row, 'reversal_journal_id');
    const original = journalsById.get(originalJournal) ?? unsupported('cancellation_original_journal_missing');
    const entry = journalsById.get(reversal) ?? unsupported('cancellation_reversal_missing');
    const reversalDate = date(entry, 'transaction_date');
    const created = timestamp(row, 'created_at'), reason = text(row, 'reason', false);
    if (corrections.has(operation) || documents.has(operation) || original.reversal_of_id !== null ||
        entry.operation_id !== operation || entry.reversal_of_id !== originalJournal || entry.source_type !== 'correct' ||
        reversalDate < date(original, 'transaction_date')) unsupported('correction_projection_mismatch');
    const correction = { id: id(row), operation, originalJournal, reversal, date: reversalDate, created, reason, originalType, target };
    if (originalType === 'invoice' || originalType === 'purchase') {
      if (!document || allocated.has(target) || document.walkIn || financialById.get(target)?.operation_id !== original.operation_id ||
          original.source_type !== document.kind || document.kind !== originalType ||
          document.transactionDate !== original.transaction_date) return unsupported('cancellation_projection_mismatch');
      cancellations.set(operation, { ...correction, document });
    } else if (originalType === 'payment') {
      const payment = paymentsById.get(target);
      if (!payment || payment.operation_id !== original.operation_id || payment.kind !== original.source_type ||
          payment.transaction_date !== original.transaction_date ||
          rows('customers').some(customer => customer.id === payment.party_id && customer.is_walk_in === true)) unsupported('reversed_payment_mismatch');
    } else if (originalType === 'expense') {
      const expense = financialById.get(target);
      if (!expense || expense.kind !== 'expense' || expense.operation_id !== original.operation_id ||
          original.source_type !== 'expense' || expense.transaction_date !== original.transaction_date) unsupported('reversed_expense_mismatch');
    } else if (originalType !== original.source_type || originalJournal !== target) unsupported('capital_reversal_mismatch');
    corrections.set(operation, correction);
    add('operations', { id: operation, business_id: scope.businessId, operation_type: 'server.correction_import',
      entity_type: 'transaction_correction', entity_id: correction.id, state: 'completed', result_json: null, created_at: created, completed_at: null });
  }
  const returns = projectReturns(scope.businessId, rows, documents, cancelledDates, add);
  const inventory = projectStock(scope.businessId, rows, documents, add, cancellations, returns);
  const openings = projectOpenings(rows);
  const payments = projectPayments(scope.businessId, currency, rows, documents, financial, openings, reversedPayments, add);
  const expenses = new Map<string, Row>();
  for (const row of rows('financial_documents')) if (row.kind === 'expense') {
    const operation = id(row, 'operation_id');
    if (expenses.has(operation) || documents.has(operation) || payments.has(operation)) unsupported('duplicate_expense_operation');
    if (row.expense_details == null) unsupported('expense_recovery_details_required');
    expenses.set(operation, row);
  }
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
    const command = text(row, 'source_type');
    const journalId = id(row), operationId = command === 'invoice' || command === 'receipt' ? derivedUuid(row) : id(row, 'operation_id');
    const document = documents.get(operationId);
    const payment = payments.get(operationId);
    const correction = corrections.get(operationId);
    if (row.state !== 'posted' || (!correction && row.reversal_of_id !== null) || journals.has(journalId) || operationIds.has(operationId)) unsupported('unsupported_capital_journal');
    journals.set(journalId, row);
    operationIds.add(operationId);
    const transactionDate = date(row, 'transaction_date');
    const journalLines = linesByJournal.get(journalId) ?? [];
    if (correction) {
      const originalLines = linesByJournal.get(correction.originalJournal) ?? [];
      const signatures = (rows: Row[], reverse: boolean) => rows.map(line => canonicalJson([
        text(line, 'account_key'), integer(line, reverse ? 'credit_minor' : 'debit_minor'),
        integer(line, reverse ? 'debit_minor' : 'credit_minor'), nullableText(line, 'party_type'),
        nullableText(line, 'party_id'), nullableText(line, 'financial_account_id'),
      ])).sort();
      if (correction.reversal !== journalId || originalLines.length < 2 ||
        canonicalJson(signatures(originalLines, true)) !== canonicalJson(signatures(journalLines, false))) {
        unsupported('correction_journal_mismatch');
      }
      add('journal_entries', { id: journalId, business_id: scope.businessId, operation_id: operationId,
        entry_number: text(row, 'entry_number', false), transaction_date: transactionDate, description: correction.reason,
        source_type: 'transaction_correction', source_id: correction.target, reversal_of_id: correction.originalJournal,
        state: 'draft', currency_code: currency, created_at: timestamp(row, 'created_at'), posted_at: null });
      add('transaction_corrections', { id: correction.id, business_id: scope.businessId, original_type: correction.originalType,
        original_id: correction.target, correction_type: cancellations.has(operationId) ? 'cancellation' : 'reversal', reason: correction.reason,
        operation_id: operationId, correction_journal_id: journalId, created_at: correction.created });
      continue;
    }
    const returned = returns.get(operationId);
    if (returned) {
      if (returned.kind !== command || returned.date !== transactionDate) unsupported('return_journal_mismatch');
      verifyReturnJournal(returned, journalLines, ledgerKeys);
      add('journal_entries', { id: journalId, business_id: scope.businessId, operation_id: operationId,
        entry_number: text(row, 'entry_number', false), transaction_date: transactionDate, description: returned.number,
        source_type: command, source_id: returned.id, state: 'draft', currency_code: currency,
        created_at: timestamp(row, 'created_at'), posted_at: null });
      continue;
    }
    const stock = inventory.get(operationId);
    if (stock) {
      const value = stock.moves.get(stock.warehouse)!.value;
      const offset = command === 'opening_stock' ? 'owner_equity' : value > 0n ? 'other_income' : 'inventory_losses';
      const expected = new Map([['inventory', value], [offset, -value]]);
      if (stock.command !== command || stock.destination !== null || stock.date !== transactionDate || !value ||
        journalLines.length !== 2) unsupported('stock_journal_projection_mismatch');
      for (const line of journalLines) {
        const key = text(line, 'account_key');
        const debit = integer(line, 'debit_minor'), credit = integer(line, 'credit_minor');
        if (!ledgerKeys.has(key) || line.party_type !== null || line.party_id !== null || line.financial_account_id !== null ||
          (debit > 0) === (credit > 0) || expected.get(key) !== BigInt(debit) - BigInt(credit)) unsupported('stock_journal_projection_mismatch');
        expected.delete(key);
      }
      if (expected.size) unsupported('stock_journal_projection_mismatch');
      add('journal_entries', { id: journalId, business_id: scope.businessId, operation_id: operationId,
        entry_number: text(row, 'entry_number', false), transaction_date: transactionDate, description: stock.reason,
        source_type: command, source_id: operationId, state: 'draft', currency_code: currency,
        created_at: timestamp(row, 'created_at'), posted_at: null });
      continue;
    }
    const opening = openings.get(operationId);
    if (opening) {
      const customer = opening.partyType === 'customer';
      const control = opening.amount > 0 ? (customer ? 'accounts_receivable' : 'accounts_payable')
        : (customer ? 'customer_advances' : 'supplier_advances');
      const signed = BigInt(opening.amount) * (customer ? 1n : -1n);
      const expected = new Map([[control, signed], ['owner_equity', -signed]]);
      if (command !== 'opening' || transactionDate !== opening.date || journalLines.length !== 2) unsupported('opening_journal_mismatch');
      for (const line of journalLines) {
        const key = text(line, 'account_key'), debit = integer(line, 'debit_minor'), credit = integer(line, 'credit_minor');
        if (!ledgerKeys.has(key) || line.financial_account_id !== null || (debit > 0) === (credit > 0) ||
          expected.get(key) !== BigInt(debit) - BigInt(credit) ||
          (key === control ? line.party_type !== opening.partyType || line.party_id !== opening.party
            : line.party_type !== null || line.party_id !== null)) unsupported('opening_journal_mismatch');
        expected.delete(key);
      }
      if (expected.size) unsupported('opening_journal_mismatch');
      add('operations', { id: operationId, business_id: scope.businessId, operation_type: 'server.opening_import',
        entity_type: 'opening_balance', entity_id: opening.id, state: 'completed', result_json: null, created_at: opening.created, completed_at: null });
      add('journal_entries', { id: journalId, business_id: scope.businessId, operation_id: operationId,
        entry_number: text(row, 'entry_number', false), transaction_date: transactionDate, description: 'Opening balance',
        source_type: 'opening', source_id: opening.id, state: 'draft', currency_code: currency,
        created_at: timestamp(row, 'created_at'), posted_at: null });
      add('opening_balances', { id: opening.id, business_id: scope.businessId, entity_type: opening.partyType,
        entity_id: opening.party, amount_minor: opening.amount, operation_id: operationId, journal_id: journalId,
        transaction_date: transactionDate, reason: 'Opening balance restored from cloud', created_at: opening.created });
      continue;
    }
    if (payment) {
      if (command !== payment.command || transactionDate !== payment.date) unsupported('payment_journal_mismatch');
      verifyPaymentJournal(payment, journalLines, ledgerKeys);
      add('journal_entries', { id: journalId, business_id: scope.businessId, operation_id: operationId, entry_number: text(row, 'entry_number', false), transaction_date: transactionDate, description: command, source_type: command === 'advance_application' ? 'opening_advance_application' : command === 'payment_allocation' || command === 'refund' || command === 'opening_settlement' ? command : 'payment', source_id: payment.id, state: 'draft', currency_code: currency, created_at: timestamp(row, 'created_at'), posted_at: null });
      payments.delete(operationId);
      continue;
    }
    if (document) {
      if (command !== document.kind || transactionDate !== document.transactionDate) unsupported('invoice_journal_mismatch');
      verifyTradeJournal(document, journalLines, ledgerKeys);
      add('journal_entries', { id: journalId, business_id: scope.businessId, operation_id: operationId, entry_number: text(row, 'entry_number', false), transaction_date: transactionDate, description: command, source_type: command, source_id: document.id, state: 'draft', currency_code: currency, created_at: timestamp(row, 'created_at'), posted_at: null });
      documents.delete(operationId);
      continue;
    }
    const expense = expenses.get(operationId);
    if (expense) {
      const details = jsonObject(expense.expense_details);
      const financialId = id(details, 'financial_account_id');
      const amount = integer(expense, 'total_minor', 1);
      const category = nullableText(details, 'category_id');
      const expenseId = id(expense);
      const title = text(details, 'title', false);
      if (command !== 'expense' || expense.state !== 'posted' || expense.snapshot_status !== 'captured' ||
        expense.original_id !== null || expense.party_type !== null || expense.party_id !== null ||
        expense.warehouse_id !== null || transactionDate !== date(expense, 'transaction_date') ||
        !financial.has(financialId) || !ledgerKeys.has('expense') || !ledgerKeys.has('cash') ||
        (category !== null && !rows('categories').some(row => row.id === category && row.kind === 'expense'))) {
        unsupported('expense_recovery_scope_mismatch');
      }
      const cash = journalLines.find(line => line.account_key === 'cash');
      const cost = journalLines.find(line => line.account_key === 'expense');
      if (journalLines.length !== 2 || !cash || !cost || cash.financial_account_id !== financialId ||
        cost.financial_account_id !== null || cash.credit_minor !== amount || cash.debit_minor !== 0 ||
        cost.debit_minor !== amount || cost.credit_minor !== 0 ||
        journalLines.some(line => line.party_type !== null || line.party_id !== null)) unsupported('expense_journal_mismatch');
      const createdAt = timestamp(details, 'created_at');
      add('operations', { id: operationId, business_id: scope.businessId, operation_type: 'server.expense_import',
        entity_type: 'expense', entity_id: expenseId, state: 'completed', result_json: null, created_at: createdAt, completed_at: null });
      add('expenses', { id: expenseId, business_id: scope.businessId, operation_id: operationId,
        expense_number: text(details, 'number', false), category_id: category, expense_account_id: ledgerId(scope.businessId, 'expense'),
        financial_account_id: financialId, currency_code: currency, transaction_date: transactionDate, title,
        payee: text(details, 'payee'), description: text(details, 'description'), amount_minor: amount,
        state: reversedExpenses.has(expenseId) ? 'reversed' : 'posted',
        reversed_at: reversedExpenses.get(expenseId) ?? null, created_at: createdAt });
      add('journal_entries', { id: journalId, business_id: scope.businessId, operation_id: operationId,
        entry_number: text(row, 'entry_number', false), transaction_date: transactionDate, description: title,
        source_type: 'expense', source_id: expenseId, state: 'draft', currency_code: currency, created_at: timestamp(row, 'created_at'), posted_at: null });
      expenses.delete(operationId);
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
  if ([...corrections.keys()].some(operation => !operationIds.has(operation))) unsupported('correction_journal_missing');
  if ([...returns.keys()].some(operation => !operationIds.has(operation))) unsupported('return_journal_missing');
  if ([...openings.keys()].some(operation => !operationIds.has(operation))) unsupported('opening_journal_missing');
  if (documents.size) unsupported('missing_invoice_journal');
  if (expenses.size) unsupported('missing_expense_journal');
  if (payments.size) unsupported('missing_payment_journal');
  for (const [operation, stock] of inventory) {
    if ((stock.destination === null && stock.moves.get(stock.warehouse)!.value !== 0n) !== operationIds.has(operation)) {
      unsupported('stock_journal_projection_mismatch');
    }
  }
  for (const line of lines) {
    if (!journals.has(id(line, 'journal_entry_id'))) unsupported('orphan_capital_line');
    const key = text(line, 'account_key');
    const partyId = nullableText(line, 'party_id');
    const walkIn = partyId !== null && walkInCustomers.has(partyId);
    add('journal_lines', { id: id(line), business_id: scope.businessId, journal_entry_id: id(line, 'journal_entry_id'), account_id: key === 'cash' ? cashLedgerId(id(line, 'financial_account_id')) : ledgerId(scope.businessId, key), debit_minor: integer(line, 'debit_minor'), credit_minor: integer(line, 'credit_minor'), party_type: walkIn ? null : nullableText(line, 'party_type'), party_id: walkIn ? null : partyId, memo: '' });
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
export async function verifyPlan(tx: DatabaseTransaction, plan: Insert[], businessId: string, exhaustive = false): Promise<string[]> {
  const blockers: string[] = [];
  // The reader compares projected columns only. Before handoff also verify
  // omitted SQLite columns retain their migration defaults (including NULL).
  const defaults = new Map<string, Record<string, Value>>();
  if (exhaustive) for (const table of new Set(plan.map(insert => insert.table))) {
    const columns = await tx.getAllAsync<{ name: string; dflt_value: string | null }>(`PRAGMA table_info(${table})`);
    const values: Record<string, Value> = {};
    for (const { name, dflt_value: raw } of columns) {
      if (raw === null || raw === 'NULL') values[name] = null;
      else if (/^'[^']*'$/.test(raw)) values[name] = raw.slice(1, -1);
      else if (/^\d+$/.test(raw)) values[name] = Number(raw);
      else unsupported('unknown_projection_default');
    }
    defaults.set(table, values);
  }
  for (const insert of plan) {
    const projected = insert.table === 'journal_entries' ? { ...insert.row, state: 'posted', posted_at: insert.row.created_at } : insert.row;
    const expected = { ...defaults.get(insert.table), ...projected };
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
    projectSupportedSnapshot: (verifyPublication?: (tx: DatabaseTransaction, manifest: RecoveryManifest) => Promise<void>) => write(async tx => {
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
        const result = await save(tx, manifest, [...blockers, ...FULL_PROJECTION_BLOCKERS], blockers.length === 0, plan.length);
        if (result.projected) await verifyPublication?.(tx, manifest);
        return result;
      }
      const insertPlanned = async (insert: Insert) => {
        const columns = Object.keys(insert.row);
        await tx.runAsync(`INSERT INTO ${insert.table}(${columns.join(',')}) VALUES(${columns.map(() => '?').join(',')})`, ...columns.map(key => insert.row[key]));
      };
      const reversalIds = new Set(plan.filter(item => item.table === 'journal_entries' && item.row.reversal_of_id).map(item => item.row.id));
      const isDeferred = (item: Insert) => item.table === 'transaction_corrections' ||
        (item.table === 'journal_entries' && reversalIds.has(item.row.id)) ||
        (item.table === 'journal_lines' && reversalIds.has(item.row.journal_entry_id));
      const post = (insert: Insert) => tx.runAsync("UPDATE journal_entries SET state='posted',posted_at=? WHERE business_id=? AND id=? AND state='draft'", insert.row.created_at, scope.businessId, insert.row.id);
      const allocationsByPayment = new Map<Value, Insert[]>();
      for (const insert of plan) if (insert.table === 'payment_allocations') {
        const key = insert.row.payment_id!;
        const allocations = allocationsByPayment.get(key) ?? [];
        allocations.push(insert);
        allocationsByPayment.set(key, allocations);
      }
      for (const insert of plan) {
        if (insert.table === 'accounting_periods' || insert.table === 'payment_allocations' || isDeferred(insert)) continue;
        const cancelled = (insert.table === 'invoices' || insert.table === 'purchases') && insert.row.state === 'cancelled';
        const reversed = insert.table === 'payments' && insert.row.state === 'reversed';
        await insertPlanned(cancelled ? { ...insert, row: { ...insert.row, state: 'finalized' } }
          : reversed ? { ...insert, row: { ...insert.row, state: 'posted', reversed_at: null } } : insert);
        if (insert.table === 'payments') {
          for (const allocation of allocationsByPayment.get(insert.row.id!) ?? []) await insertPlanned(allocation);
          if (reversed) await tx.runAsync("UPDATE payments SET state='reversed',reversed_at=? WHERE business_id=? AND id=?",
            insert.row.reversed_at, scope.businessId, insert.row.id);
        }
      }
      for (const insert of plan) if ((insert.table === 'invoices' || insert.table === 'purchases') && insert.row.state === 'cancelled') {
        await tx.runAsync(`UPDATE ${insert.table} SET state='cancelled' WHERE business_id=? AND id=?`, scope.businessId, insert.row.id);
      }
      // SQLite enforces a posted original before inserting its reversal.
      for (const insert of plan) if (insert.table === 'journal_entries' && !isDeferred(insert)) await post(insert);
      for (const insert of plan) if (isDeferred(insert)) await insertPlanned(insert);
      for (const insert of plan) if (insert.table === 'journal_entries' && isDeferred(insert)) await post(insert);
      // Import exact locks after historical journals have passed posting
      // triggers. Both are written within the same transaction.
      for (const insert of plan) if (insert.table === 'accounting_periods') await insertPlanned(insert);
      const blockers = await verifyPlan(tx, plan, scope.businessId);
      if (blockers.length) unsupported(blockers[0]); // rolls back the ENTIRE projection
      await tx.runAsync(`INSERT INTO sync_business_state(business_id,account_id,project_url,state,reason,download_cursor,updated_at) VALUES(?,?,?,'gated',?,?,?)
        ON CONFLICT(business_id) DO UPDATE SET state='gated',reason=excluded.reason,download_cursor=excluded.download_cursor,updated_at=excluded.updated_at`, scope.businessId, scope.accountId, scope.projectUrl, 'Full financial recovery and write authority verification required.', manifest.download!.cursor, new Date().toISOString());
      const result = await save(tx, manifest, [...FULL_PROJECTION_BLOCKERS], true, plan.length);
      await verifyPublication?.(tx, manifest);
      return result;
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
