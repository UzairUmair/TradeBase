import { afterAll, beforeEach, expect, jest, test } from '@jest/globals';

// Real file-backed SQLite, production migrations, and production transaction
// queue. Only the native Expo boundary is adapted for this Node test host.
jest.mock('expo-sqlite', () => {
  const { DatabaseSync } = jest.requireActual('node:sqlite');
  const fs = jest.requireActual('node:fs');
  const path = jest.requireActual('node:path');
  const directory = fs.mkdtempSync(path.join(jest.requireActual('node:os').tmpdir(), 'tradebase-download-'));
  const handles = [];
  let installation = 1;
  return {
    openDatabaseAsync: async name => {
      const native = new DatabaseSync(path.join(directory, installation + "-" + name)); handles.push(native);
      return {
        execAsync: async sql => native.exec(sql),
        runAsync: async (sql, ...params) => native.prepare(sql).run(...params),
        getFirstAsync: async (sql, ...params) => native.prepare(sql).get(...params) ?? null,
        getAllAsync: async (sql, ...params) => native.prepare(sql).all(...params),
        closeAsync: async () => { if (native.isOpen) native.close(); },
        withTransactionAsync: async work => { native.exec('BEGIN'); try { await work(); native.exec('COMMIT'); } catch (error) { native.exec('ROLLBACK'); throw error; } },
      };
    },
    __useInstallation: value => { installation = value; },
    __cleanup: () => { handles.forEach(handle => { if (handle.isOpen) handle.close(); }); fs.rmSync(directory, { recursive: true }); },
  };
});
jest.mock('expo-secure-store', () => {
  const keys = new Map();
  return { getItemAsync: async key => keys.get(key) ?? null, setItemAsync: async (key, value) => keys.set(key, value) };
});
jest.mock('expo-crypto', () => ({
  getRandomBytesAsync: async n => jest.requireActual('node:crypto').randomBytes(n),
  randomUUID: () => jest.requireActual('node:crypto').randomUUID(),
  CryptoDigestAlgorithm: { SHA256: 'sha256' },
  digestStringAsync: async (_, value) => jest.requireActual('node:crypto').createHash('sha256').update(value).digest('hex'),
}));

const mockCloudAuth = { captureAccount: jest.fn(), assertAccount: jest.fn(), preparePilotSession: jest.fn(), requestRecoverySnapshot: jest.fn(), requestInvoiceTemplate: jest.fn() };
const mockRecoverySession = { getState: jest.fn() };
jest.mock('@/cloud/runtime', () => ({ cloudAuth: mockCloudAuth }));
jest.mock('@/stores/accountSessionStore', () => ({ useAccountSessionStore: mockRecoverySession }));

const { randomUUID: uuid } = require('node:crypto');
const { Buffer } = require('node:buffer');
const db = require('@/database/client');
const { createDownloadStore, validateDownloadPage, DOWNLOAD_TABLES } = require('../download');
const { createBusinessRecovery } = require('../recovery');
const { createProductionDelivery } = require('../productionDelivery');
const { readRecoveredBusiness, readRecoveredInvoice, recoverCloudBusiness, refreshPublishedRecovery } = require('../recoveredBusiness');
const { getFinancialReport } = require('@/services/reportService');
const now = '2026-12-08T10:00:00.000Z';
let scope;
const read = work => db.inReadTransaction(work);
function page(changes, overrides = {}) {
  return { ...scope, schemaVersion: 1, fromCursor: '0', nextCursor: String(changes.length), snapshotCursor: String(changes.length), hasMore: false,
    changes: changes.map(([table, row], index) => ({ revision: String(index + 1), table, key: row?.id ?? `${table}:${index}`, row })), ...overrides };
}
function capitalSnapshot() {
  const accountId = uuid(), operationId = uuid(), journalId = uuid();
  const b = scope.businessId;
  const business = { id: b, name: 'Cloud capital business', currency_code: 'PKR', owner_user_id: scope.accountId, created_at: now, updated_at: now, archived_at: null, version: 1 };
  const changes = [
    ['businesses', business],
    ['ledger_accounts', { business_id: b, key: 'cash' }],
    ['ledger_accounts', { business_id: b, key: 'owner_equity' }],
    ['financial_accounts', { id: accountId, business_id: b, name: 'Cloud cash', account_type: 'cash', ledger_key: 'cash', created_at: now, updated_at: now, archived_at: null, version: 1 }],
    ['journal_entries', { id: journalId, business_id: b, operation_id: operationId, transaction_date: '2026-12-08', source_type: 'owner_contribution', state: 'posted', reversal_of_id: null, entry_number: 'JE-000001', created_at: now }],
    ['journal_lines', { id: uuid(), business_id: b, journal_entry_id: journalId, account_key: 'cash', financial_account_id: accountId, debit_minor: 12000, credit_minor: 0, party_type: null, party_id: null }],
    ['journal_lines', { id: uuid(), business_id: b, journal_entry_id: journalId, account_key: 'owner_equity', financial_account_id: null, debit_minor: 0, credit_minor: 12000, party_type: null, party_id: null }],
  ];
  return { changes, business, accountId, operationId, journalId };
}
beforeEach(async () => {
  await db.detachAccountDatabase();
  scope = { accountId: uuid(), projectUrl: 'https://download-synthetic.supabase.co', businessId: uuid(), deviceId: uuid(), generation: 1 };
  await db.openAccountDatabase(scope.projectUrl, scope.accountId);
});
afterAll(async () => { await db.detachAccountDatabase(); require('expo-sqlite').__cleanup(); });

test('page rows and business cursor commit atomically; SQLite failure leaves both unchanged', async () => {
  const store = createDownloadStore(scope), fixture = capitalSnapshot();
  await db.inWriteTransaction(tx => tx.execAsync("CREATE TRIGGER reject_download_checkpoint BEFORE INSERT ON sync_download_checkpoints BEGIN SELECT RAISE(ABORT,'forced checkpoint failure'); END"));
  await expect(store.applyPage(page(fixture.changes))).rejects.toThrow('forced checkpoint failure');
  expect(await read(tx => tx.getAllAsync('SELECT * FROM sync_server_records'))).toEqual([]);
  expect(await read(tx => tx.getAllAsync('SELECT * FROM sync_recovery_state'))).toEqual([]);
  expect(await store.checkpoint()).toBe('0');
  await db.inWriteTransaction(tx => tx.execAsync('DROP TRIGGER reject_download_checkpoint'));
  expect(await store.applyPage(page(fixture.changes))).toMatchObject({ staged: 7, cursor: '7', projectionRequired: true });
  expect(await read(tx => tx.getAllAsync('SELECT * FROM businesses'))).toEqual([]);
});

test('restart resumes per-business cursor; stale pages cannot replay over newer records', async () => {
  const fixture = capitalSnapshot(), store = createDownloadStore(scope);
  await store.applyPage(page(fixture.changes));
  await db.detachAccountDatabase(); await db.openAccountDatabase(scope.projectUrl, scope.accountId);
  const resumed = createDownloadStore(scope);
  expect(await resumed.checkpoint()).toBe('7');
  await expect(resumed.applyPage(page(fixture.changes))).rejects.toThrow('checkpoint_cursor_mismatch');
  const other = createDownloadStore({ ...scope, businessId: uuid() });
  expect(await other.checkpoint()).toBe('0');
  await expect(createDownloadStore({ ...scope, generation: 2 }).checkpoint()).rejects.toThrow('checkpoint_scope_mismatch');
});

test('malformed scope/schema/revisions/table/numbers reject before any staged write', async () => {
  const fixture = capitalSnapshot(), valid = page(fixture.changes);
  for (const invalid of [
    { ...valid, accountId: uuid() }, { ...valid, businessId: uuid() }, { ...valid, deviceId: uuid() }, { ...valid, generation: 2 },
    { ...valid, schemaVersion: 2 }, { ...valid, nextCursor: '01' },
    { ...valid, changes: [{ ...valid.changes[0], table: 'auth.users' }] },
    { ...valid, changes: [{ ...valid.changes[0], row: { ...fixture.business, id: uuid() } }] },
    { ...valid, changes: [{ ...valid.changes[0], row: { ...fixture.business, version: Number.MAX_SAFE_INTEGER + 1 } }] },
    { ...valid, changes: [{ ...valid.changes[0], revision: '0' }] },
    { ...valid, hasMore: true, changes: [], nextCursor: '0' },
    { ...valid, changes: valid.changes.slice(0, -1) },
    { ...valid, hasMore: true },
  ]) {
    expect(() => validateDownloadPage(invalid, scope)).toThrow();
  }
  expect(await read(tx => tx.getAllAsync('SELECT * FROM sync_server_records'))).toEqual([]);
});

test('pinned high-water mark is stable across pages and incomplete snapshots cannot project', async () => {
  const fixture = capitalSnapshot(), store = createDownloadStore(scope);
  const initial = page(fixture.changes);
  await store.applyPage({ ...initial, changes: initial.changes.slice(0, 4), nextCursor: '4', hasMore: true });
  await expect(createBusinessRecovery(scope).projectSupportedSnapshot()).rejects.toThrow('download_incomplete');
  await expect(store.applyPage({ ...initial, changes: initial.changes.slice(4), fromCursor: '4', nextCursor: '7', snapshotCursor: '9', hasMore: true })).rejects.toThrow('snapshot_boundary_changed');
  expect(await store.checkpoint()).toBe('4');
  await store.applyPage({ ...initial, changes: initial.changes.slice(4), fromCursor: '4' });
  expect((await createBusinessRecovery(scope).projectSupportedSnapshot()).projected).toBe(true);
});

test('fresh capital hydration populates REAL financial tables and reports without creating upload intent', async () => {
  const fixture = capitalSnapshot();
  fixture.changes.push(['business_settings', { id: uuid(), business_id: scope.businessId, key: 'purchase_prefix', value_json: 'BUY', updated_at: now }]);
  fixture.changes.push(['business_settings', { id: uuid(), business_id: scope.businessId, key: 'default_tax_rate_bps', value_json: 125, updated_at: now }]);
  await createDownloadStore(scope).applyPage(page(fixture.changes));
  const recovery = createBusinessRecovery(scope);
  expect(await recovery.projectSupportedSnapshot()).toMatchObject({ ready: false, writable: false, projected: true });
  expect(await getFinancialReport(scope.businessId, '2026-12-01', '2026-12-31')).toMatchObject({ debitMinor: 12000, creditMinor: 12000, assetsMinor: 12000, equityMinor: 12000, closingCashMinor: 12000, profitMinor: 0 });
  expect(await read(tx => tx.getAllAsync('SELECT * FROM sync_outbox'))).toEqual([]);
  expect(await read(tx => tx.getFirstAsync("SELECT value_json FROM business_settings WHERE business_id=? AND key='purchase_prefix'", scope.businessId))).toMatchObject({ value_json: '"BUY"' });
  expect(await read(tx => tx.getFirstAsync('SELECT default_tax_rate_bps FROM businesses WHERE id=?', scope.businessId))).toMatchObject({ default_tax_rate_bps: 125 });
  expect(await read(tx => tx.getFirstAsync('SELECT state FROM sync_recovery_state'))).toMatchObject({ state: 'verifying' });
  expect(await recovery.projectSupportedSnapshot()).toMatchObject({ projected: true, writable: false });
  expect(await recovery.verifyReady()).toMatchObject({ ready: false, projected: true, blockers: expect.arrayContaining(['full_financial_document_projection_required', 'server_document_sequences_required']) });
  await expect(db.inWriteTransaction(tx => tx.runAsync('UPDATE journal_lines SET debit_minor=1 WHERE journal_entry_id=?', fixture.journalId))).rejects.toThrow('posted journal');
});

test('recovered opening stock and withdrawals resolve only the business consolidated equity ledger', async () => {
  const { resolvePostingAccount } = require('@/repositories/journalRepository');
  await createDownloadStore(scope).applyPage(page(capitalSnapshot().changes));
  expect(await createBusinessRecovery(scope).projectSupportedSnapshot()).toMatchObject({ projected: true });
  const resolve = (source, key, business = scope.businessId) => read(tx => resolvePostingAccount(tx, business, source, key));
  const equity = await resolve('owner_contribution', 'owner_capital');
  expect(equity).toBeTruthy();
  expect(await resolve('opening', 'opening_balance_equity')).toEqual(equity);
  expect(await resolve('owner_withdrawal', 'owner_drawings')).toEqual(equity);
  expect(await resolve('expense', 'owner_drawings')).toBeNull();
  expect(await resolve('opening', 'opening_balance_equity', uuid())).toBeNull();
});

test('recovery imports closed and reopened periods after their historical postings', async () => {
  const fixture = capitalSnapshot();
  const closed = { id: uuid(), business_id: scope.businessId, actor_user_id: scope.accountId,
    start_date: '2026-12-01', end_date: '2026-12-31', status: 'closed', reason: 'December reconciled',
    created_at: '2027-01-01T10:00:00.000Z', closed_at: '2027-01-01T10:00:00.000Z',
    updated_at: '2027-01-01T10:00:00.000Z', reopened_at: null };
  const reopened = { ...closed, id: uuid(), start_date: '2026-11-01', end_date: '2026-11-30',
    status: 'reopened', reason: 'November reopened', reopened_at: '2027-01-02T10:00:00.000Z', updated_at: '2027-01-02T10:00:00.000Z' };
  await createDownloadStore(scope).applyPage(page([...fixture.changes, ['accounting_periods', closed], ['accounting_periods', reopened]]));
  const recovery = createBusinessRecovery(scope);
  expect(await recovery.projectSupportedSnapshot()).toMatchObject({ projected: true, writable: false });
  expect(await read(tx => tx.getAllAsync('SELECT status,authority_name,closed_at,reopened_at FROM accounting_periods ORDER BY start_date')))
    .toEqual([
      { status: 'reopened', authority_name: scope.accountId, closed_at: reopened.closed_at, reopened_at: reopened.reopened_at },
      { status: 'closed', authority_name: scope.accountId, closed_at: closed.closed_at, reopened_at: null },
    ]);
  expect(await read(tx => tx.getFirstAsync('SELECT state FROM journal_entries'))).toMatchObject({ state: 'posted' });
  expect(await read(tx => tx.getAllAsync('SELECT * FROM sync_outbox'))).toEqual([]);
  expect(await recovery.verifyReady()).toMatchObject({ writable: false, projected: true });
});

test('a legacy period with unknown closure history stays staged', async () => {
  const fixture = capitalSnapshot();
  const legacy = { id: uuid(), business_id: scope.businessId, actor_user_id: scope.accountId,
    start_date: '2026-12-01', end_date: '2026-12-31', status: 'closed', reason: 'Legacy lock',
    created_at: null, closed_at: null, updated_at: null, reopened_at: null };
  await createDownloadStore(scope).applyPage(page([...fixture.changes, ['accounting_periods', legacy]]));
  expect(await createBusinessRecovery(scope).projectSupportedSnapshot()).toMatchObject({
    projected: false, writable: false, blockers: ['accounting_period_history_required'],
  });
  expect(await read(tx => tx.getAllAsync('SELECT * FROM businesses'))).toEqual([]);
});

test('financial document shapes and unsupported operations remain staged and cannot become writable', async () => {
  const fixture = capitalSnapshot();
  fixture.changes.push(['financial_documents', { id: uuid(), business_id: scope.businessId, kind: 'invoice', total_minor: 1000 }]);
  await createDownloadStore(scope).applyPage(page(fixture.changes));
  expect(await createBusinessRecovery(scope).projectSupportedSnapshot()).toMatchObject({ projected: false, ready: false, blockers: ['unsupported_projection:financial_documents'] });
  expect(await read(tx => tx.getAllAsync('SELECT * FROM businesses'))).toEqual([]);
  expect(await read(tx => tx.getFirstAsync('SELECT COUNT(*) AS n FROM sync_server_records'))).toMatchObject({ n: 8 });
});

test('stock recovery checks valued opening and adjustment journals and both transfer legs', async () => {
  const { changes } = capitalSnapshot();
  const business_id = scope.businessId, product = uuid(), unit = uuid(), origin = uuid(), destination = uuid();
  const opening = uuid(), adjustment = uuid(), transfer = uuid();
  const rows = [
    ...changes,
    ['ledger_accounts', { business_id, key: 'inventory' }],
    ['ledger_accounts', { business_id, key: 'inventory_losses' }],
    ['units', { id: unit, business_id, name: 'Each', short_name: 'ea', archived_at: null }],
    ...[[origin, 'Main'], [destination, 'Remote']].map(([id, name]) => ['warehouses',
      { id, business_id, name, address: '', city: '', created_at: now, archived_at: null, is_default: id === origin }]),
    ['catalog_items', { id: product, business_id, unit_id: unit, kind: 'product', name: 'Stock item', sku: 'INV', barcode: '',
      description: '', category_id: null, image_uri: null, archived_at: null, created_at: now, updated_at: now,
      purchase_price_minor: 0, retail_price_minor: 600, wholesale_price_minor: 0, minimum_price_minor: 0, tax_rate_bps: 0,
      low_stock_milli: 0, version: 1, tracks_inventory: true }],
  ];
  const movement = (operation_id, command, warehouse_id, quantity_delta_milli, value_delta_minor) => ['stock_movements',
    { id: uuid(), business_id, operation_id, catalog_item_id: product, warehouse_id, transaction_date: '2026-12-08',
      quantity_delta_milli, value_delta_minor, stock_recovery_v1: { command, created_at: now, item_id: product,
        warehouse_id: origin, destination_id: command === 'stock_transfer' ? destination : null, reason: 'Synthetic stock evidence' } }];
  const inbound = movement(transfer, 'stock_transfer', destination, 3000, 1500);
  rows.push(movement(opening, 'opening_stock', origin, 10000, 5000), movement(adjustment, 'stock_adjust', origin, -2000, -1000),
    movement(transfer, 'stock_transfer', origin, -3000, -1500), inbound,
    ['stock_balances', { business_id, catalog_item_id: product, warehouse_id: origin, quantity_milli: 5000, inventory_value_minor: 2500 }],
    ['stock_balances', { business_id, catalog_item_id: product, warehouse_id: destination, quantity_milli: 3000, inventory_value_minor: 1500 }]);
  for (const [operation, command, number, journalLines] of [
    [opening, 'opening_stock', 'JRN-000010', [['inventory', 5000, 0], ['owner_equity', 0, 5000]]],
    [adjustment, 'stock_adjust', 'JRN-000011', [['inventory', 0, 1000], ['inventory_losses', 1000, 0]]],
  ]) {
    const journal_entry_id = uuid();
    rows.push(['journal_entries', { id: journal_entry_id, business_id, operation_id: operation, transaction_date: '2026-12-08',
      source_type: command, state: 'posted', reversal_of_id: null, entry_number: number, created_at: now }]);
    for (const [account_key, debit_minor, credit_minor] of journalLines) rows.push(['journal_lines', { id: uuid(), business_id,
      journal_entry_id, account_key, financial_account_id: null, party_type: null, party_id: null, debit_minor, credit_minor }]);
  }
  const { planProjection } = require('../recovery');
  const staged = () => nativeRecords(rows).map(({ row, table, key }) => ({
    table_name: table, row_json: JSON.stringify(row), record_key: JSON.stringify(key), revision: '10',
  }));
  inbound[1].value_delta_minor = 1499;
  expect(() => planProjection(scope, staged())).toThrow('stock_transfer_projection_mismatch');
  inbound[1].value_delta_minor = 1500;
  const fixture = snapshotTransport(nativeRecords(rows));
  const run = () => fixture.deliver().recoverBusinessSnapshot(scope, new AbortController().signal);
  expect(await run()).toMatchObject({ state: 'projection_checked', recovery: { projected: true } });
  expect(await read(tx => tx.getAllAsync('SELECT movement_type,value_delta_minor FROM stock_movements ORDER BY movement_type'))).toEqual([
    { movement_type: 'adjustment_out', value_delta_minor: -1000 },
    { movement_type: 'opening', value_delta_minor: 5000 },
    { movement_type: 'transfer_in', value_delta_minor: 1500 },
    { movement_type: 'transfer_out', value_delta_minor: -1500 },
  ]);
  expect(await read(tx => tx.getAllAsync('SELECT * FROM sync_outbox'))).toEqual([]);
});

test.each([
  { walkIn: false, untracked: false },
  { walkIn: false, untracked: false, later: true },
  { walkIn: true, untracked: false },
  { walkIn: true, untracked: true },
])('recovery preserves invoice, receipt, purchase and stock (walk-in: $walkIn, untracked item: $untracked)', async ({ walkIn, untracked, later }) => {
  const fixture = capitalSnapshot();
  const business_id = scope.businessId;
  const date = '2026-12-08';
  // Migration 005 casts MD5 to PostgreSQL uuid without RFC version/variant bits.
  const child = () => walkIn ? uuid().replace(/-4...-..../, '-fc12-0101') : uuid();
  const customer = child(), warehouse = uuid(), service = uuid(), unit = uuid();
  const document = uuid(), operation = child(), journal = uuid();
  const supplier = uuid(), product = uuid(), purchase = uuid(), purchaseOp = uuid(), purchaseJournal = uuid();
  const receipt = uuid(), receiptOp = child(), receiptJournal = uuid();
  const received = walkIn ? 1050 : 450;
  const rows = [
    ...fixture.changes,
    ['ledger_accounts', { business_id, key: 'accounts_receivable' }],
    ['ledger_accounts', { business_id, key: untracked ? 'sales_revenue' : 'service_revenue' }],
    ['ledger_accounts', { business_id, key: 'sales_tax_payable' }],
    ['ledger_accounts', { business_id, key: 'accounts_payable' }],
    ['ledger_accounts', { business_id, key: 'inventory' }],
    ['customers', { id: customer, business_id, name: 'Customer', code: 'C1', contact_person: '', phone: '', email: '',
      address: '', city: '', notes: '', category_id: null, archived_at: null, created_at: now, updated_at: now,
      credit_limit_minor: 0, credit_days: 0, version: 1, is_walk_in: walkIn }],
    ['warehouses', { id: warehouse, business_id, name: 'Main', address: '', city: '', created_at: now, archived_at: null, is_default: true }],
    ['units', { id: unit, business_id, name: 'Each', short_name: 'ea', archived_at: null }],
    ['catalog_items', { id: service, business_id, unit_id: unit, kind: untracked ? 'product' : 'service', name: 'Renamed Service', sku: 'NEW', barcode: '',
      description: '', category_id: null, image_uri: null, archived_at: null, created_at: now, updated_at: now,
      purchase_price_minor: 0, retail_price_minor: 1200, wholesale_price_minor: 0, minimum_price_minor: 0, tax_rate_bps: 500,
      low_stock_milli: 0, version: 1, tracks_inventory: false }],
    ['financial_documents', { id: document, business_id, operation_id: operation, kind: 'invoice', party_type: 'customer', party_id: customer,
      warehouse_id: warehouse, state: 'posted', original_id: null, transaction_date: date, captured_at: now, snapshot_status: 'captured',
      document_number: 'INV-000065', gross_minor: 1200, item_discount_minor: 200, document_discount_minor: 0, subtotal_minor: 1000,
      tax_minor: 50, shipping_minor: 0, charges_minor: 0, charge_tax_minor: 0, total_minor: 1050 }],
    ['financial_document_items', { id: uuid(), business_id, document_id: document, catalog_item_id: service, original_item_id: null,
      catalog_snapshot: { id: service, kind: untracked ? 'product' : 'service', tracks_inventory: false, name: 'Original Service', sku: 'OLD' }, snapshot_status: 'captured',
      quantity_milli: 1000, unit_price_minor: 1200, gross_minor: 1200, item_discount_minor: 200, document_discount_minor: 0,
      subtotal_minor: 1000, tax_rate_bps: 500, tax_inclusive: false, tax_minor: 50, cost_minor: 0, landed_charges_minor: 0, restock: false, total_minor: 1050 }],
    ['journal_entries', { id: journal, business_id, operation_id: operation, transaction_date: date, source_type: 'invoice',
      state: 'posted', reversal_of_id: null, entry_number: 'JRN-000002', created_at: now }],
    ...[
      ['accounts_receivable', 1050, 0, 'customer', customer], [untracked ? 'sales_revenue' : 'service_revenue', 0, 1000, null, null], ['sales_tax_payable', 0, 50, null, null],
    ].map(([account_key, debit_minor, credit_minor, party_type, party_id]) => ['journal_lines', { id: uuid(), business_id,
      journal_entry_id: journal, account_key, financial_account_id: null, debit_minor, credit_minor, party_type, party_id }]),
  ];
  const master = rows.find(([table]) => table === 'catalog_items')[1];
  const purchaseHeader = rows.find(([table]) => table === 'financial_documents')[1];
  const purchaseLine = rows.find(([table]) => table === 'financial_document_items')[1];
  rows.push(
    ['suppliers', { id: supplier, business_id, name: 'Supplier', code: 'S1', contact_person: '', phone: '', email: '', address: '',
      city: '', notes: '', category_id: null, archived_at: null, created_at: now, updated_at: now, payment_terms_days: 0, version: 1 }],
    ['catalog_items', { ...master, id: product, kind: 'product', name: 'Stock product', sku: 'STK', tracks_inventory: true }],
    ['financial_documents', { ...purchaseHeader, id: purchase, operation_id: purchaseOp, kind: 'purchase', party_type: 'supplier',
      party_id: supplier, document_number: 'PUR-000129', gross_minor: 1500, item_discount_minor: 0, subtotal_minor: 1500, tax_minor: 0, total_minor: 1500 }],
    ['financial_document_items', { ...purchaseLine, id: uuid(), document_id: purchase, catalog_item_id: product,
      catalog_snapshot: { id: product, kind: 'product', name: 'Stock product', sku: 'STK', tracks_inventory: true },
      quantity_milli: 3000, unit_price_minor: 500, gross_minor: 1500, item_discount_minor: 0, subtotal_minor: 1500, tax_rate_bps: 0, tax_minor: 0, cost_minor: 1500, total_minor: 1500 }],
    ['stock_balances', { business_id, catalog_item_id: product, warehouse_id: warehouse, quantity_milli: 3000, inventory_value_minor: 1500 }],
    ['stock_movements', { id: uuid(), business_id, operation_id: purchaseOp, catalog_item_id: product, warehouse_id: warehouse,
      transaction_date: date, quantity_delta_milli: 3000, value_delta_minor: 1500 }],
    ['payments', { id: receipt, business_id, operation_id: receiptOp, kind: 'receipt', party_type: 'customer', party_id: customer,
      financial_account_id: fixture.accountId, opening_id: null, transaction_date: date, amount_minor: received,
      snapshot_status: 'captured', document_number: 'REC-000001' }],
    ['payment_allocations', { id: uuid(), business_id, payment_id: receipt, document_id: document, amount_minor: received }],
  );
  for (const [journalId, op, source_type, entry_number, entries] of [
    [purchaseJournal, purchaseOp, 'purchase', 'JRN-000003', [['inventory', 1500, 0, null, null, null], ['accounts_payable', 0, 1500, 'supplier', supplier, null]]],
    [receiptJournal, receiptOp, 'receipt', 'JRN-000004', [['cash', received, 0, null, null, fixture.accountId], ['accounts_receivable', 0, received, 'customer', customer, null]]],
  ]) {
    rows.push(['journal_entries', { id: journalId, business_id, operation_id: op, transaction_date: date, source_type,
      state: 'posted', reversal_of_id: null, entry_number, created_at: now }]);
    for (const [account_key, debit_minor, credit_minor, party_type, party_id, financial_account_id] of entries) {
      rows.push(['journal_lines', { id: uuid(), business_id, journal_entry_id: journalId, account_key, debit_minor, credit_minor, party_type, party_id, financial_account_id }]);
    }
  }
  if (later) {
    const match = rows.find(([table]) => table === 'payment_allocations')[1];
    const entry = rows.find(([table, r]) => table === 'journal_entries' && r.id === receiptJournal)[1];
    const control = rows.find(([table, r]) => table === 'journal_lines' && r.journal_entry_id === receiptJournal && r.account_key === 'accounts_receivable')[1];
    control.account_key = 'customer_advances';
    const journalId = uuid();
    rows.push(['ledger_accounts', { business_id, key: 'customer_advances' }],
      ['journal_entries', { ...entry, id: journalId, operation_id: match.id, source_type: 'payment_allocation', entry_number: 'JRN-000005' }],
      ['journal_lines', { ...control, id: uuid(), journal_entry_id: journalId, debit_minor: received, credit_minor: 0 }],
      ['journal_lines', { ...control, id: uuid(), journal_entry_id: journalId, account_key: 'accounts_receivable' }]);
  }
  const store = createDownloadStore(scope);
  const recovery = createBusinessRecovery(scope);
  const payment = rows.find(([table]) => table === 'payments')[1];
  payment.payment_method = 'invalid';
  await store.applyPage(page(rows));
  expect(await recovery.projectSupportedSnapshot()).toMatchObject({ projected: false, writable: false, blockers: ['missing_or_invalid_payment_method'] });
  expect(await read(tx => tx.getAllAsync('SELECT * FROM payments'))).toEqual([]);
  await db.inWriteTransaction(tx => tx.execAsync('DELETE FROM sync_server_records; DELETE FROM sync_download_checkpoints; DELETE FROM sync_recovery_state;'));
  payment.payment_method = untracked ? null : 'card';
  purchaseHeader.due_date = '2027-01-31';
  const bad = structuredClone(rows);
  bad.find(([table, row]) => table === 'journal_lines' && row.account_key === 'accounts_receivable')[1].party_id = uuid();
  await store.applyPage(page(bad));
  expect(await recovery.projectSupportedSnapshot()).toMatchObject({ projected: false, blockers: ['invoice_journal_mismatch'] });
  expect(await read(tx => tx.getAllAsync('SELECT * FROM invoices'))).toEqual([]);
  await db.inWriteTransaction(tx => tx.execAsync('DELETE FROM sync_server_records; DELETE FROM sync_download_checkpoints; DELETE FROM sync_recovery_state;'));
  const badStock = structuredClone(rows);
  badStock.find(([table]) => table === 'stock_balances')[1].quantity_milli = 3001;
  await store.applyPage(page(badStock));
  expect(await recovery.projectSupportedSnapshot()).toMatchObject({ projected: false, blockers: ['stock_balance_projection_mismatch'] });
  expect(await read(tx => tx.getAllAsync('SELECT * FROM purchases'))).toEqual([]);
  await db.inWriteTransaction(tx => tx.execAsync('DELETE FROM sync_server_records; DELETE FROM sync_download_checkpoints; DELETE FROM sync_recovery_state;'));
  if (walkIn) {
    await store.applyPage(page(rows.filter(([table]) => table !== 'payment_allocations')));
    expect(await recovery.projectSupportedSnapshot()).toMatchObject({ projected: false, blockers: ['walk_in_settlement_mismatch'] });
    expect(await read(tx => tx.getAllAsync('SELECT * FROM invoices'))).toEqual([]);
    await db.inWriteTransaction(tx => tx.execAsync('DELETE FROM sync_server_records; DELETE FROM sync_download_checkpoints; DELETE FROM sync_recovery_state;'));
  }
  await store.applyPage(page(rows));
  expect(await recovery.projectSupportedSnapshot()).toMatchObject({ ready: false, writable: false, projected: true });
  await db.detachAccountDatabase();
  await db.openAccountDatabase(scope.projectUrl, scope.accountId);
  expect(await createBusinessRecovery(scope).verifyReady()).toMatchObject({ writable: false, projected: true });
  expect(await read(tx => tx.getAllAsync('SELECT id, invoice_number, total_minor, due_date, customer_id FROM invoices')))
    .toEqual([{ id: document, invoice_number: 'INV-000065', total_minor: 1050, due_date: '2027-01-31', customer_id: walkIn ? null : customer }]);
  expect(await read(tx => tx.getFirstAsync('SELECT description_snapshot, sku_snapshot FROM invoice_items WHERE invoice_id=?', document)))
    .toEqual({ description_snapshot: 'Original Service', sku_snapshot: 'OLD' });
  expect(await read(tx => tx.getFirstAsync('SELECT SUM(debit_minor-credit_minor) AS balance FROM journal_lines WHERE party_type=? AND party_id=?', 'customer', customer)))
    .toEqual({ balance: walkIn ? null : 600 });
  expect(await read(tx => tx.getFirstAsync('SELECT payment_number, payment_method, historical_method_missing, amount_minor, party_type, party_id FROM payments WHERE id=?', receipt)))
    .toEqual({ payment_number: 'REC-000001', payment_method: untracked ? 'other' : 'card', historical_method_missing: untracked ? 1 : 0, amount_minor: received, party_type: walkIn ? 'other' : 'customer', party_id: walkIn ? null : customer });
  expect(await read(tx => tx.getFirstAsync('SELECT invoice_id, amount_minor FROM payment_allocations WHERE payment_id=?', receipt)))
    .toEqual({ invoice_id: document, amount_minor: received });
  if (walkIn) {
    expect(await read(tx => tx.getFirstAsync('SELECT id FROM customers WHERE id=?', customer))).toBeNull();
    expect(await read(tx => tx.getFirstAsync("SELECT SUM(l.debit_minor-l.credit_minor) AS balance FROM journal_lines l JOIN chart_of_accounts a ON a.id=l.account_id WHERE a.system_key='accounts_receivable' AND l.party_id IS NULL")))
      .toEqual({ balance: 0 });
  }
  expect(await read(tx => tx.getFirstAsync('SELECT purchase_number, due_date, total_minor FROM purchases WHERE id=?', purchase)))
    .toEqual({ purchase_number: 'PUR-000129', due_date: null, total_minor: 1500 });
  expect(await read(tx => tx.getFirstAsync('SELECT quantity_milli, inventory_value_minor FROM stock_balances WHERE catalog_item_id=?', product)))
    .toEqual({ quantity_milli: 3000, inventory_value_minor: 1500 });
  if (untracked) expect(await read(tx => tx.getFirstAsync('SELECT id FROM stock_movements WHERE catalog_item_id=?', service))).toBeNull();
  expect(await read(tx => tx.getAllAsync('SELECT * FROM sync_outbox'))).toEqual([]);
});

test('partially recovered business cannot be selected or receive local postings after restart', async () => {
  const { switchBusiness } = require('@/services/businessService');
  const { recordOwnerContribution } = require('@/services/capitalService');
  const fixture = capitalSnapshot();
  await createDownloadStore(scope).applyPage(page(fixture.changes));
  expect(await createBusinessRecovery(scope).projectSupportedSnapshot()).toMatchObject({ projected: true, writable: false });
  await db.detachAccountDatabase();
  await db.openAccountDatabase(scope.projectUrl, scope.accountId);
  await expect(switchBusiness(scope.businessId)).rejects.toMatchObject({ code: 'WORKSPACE_RECOVERY_REQUIRED' });
  const operationId = uuid();
  await expect(recordOwnerContribution({ businessId: scope.businessId, operationId, financialAccountId: fixture.accountId,
    amountMinor: 1000, transactionDate: '2026-12-08' })).rejects.toMatchObject({ code: 'WORKSPACE_RECOVERY_REQUIRED' });
  expect(await read(tx => tx.getFirstAsync('SELECT id FROM operations WHERE id=?', operationId))).toBeNull();
  expect(await read(tx => tx.getAllAsync('SELECT operation_id FROM sync_outbox'))).toEqual([]);
});

test('pending local work is never overwritten by a server page or hydration', async () => {
  const { createBusiness } = require('@/services/businessService');
  const local = await createBusiness({ name: 'Keep local edits' });
  scope = { ...scope, businessId: local.id };
  const fixture = capitalSnapshot();
  await createDownloadStore(scope).applyPage(page(fixture.changes));
  expect(await createBusinessRecovery(scope).projectSupportedSnapshot()).toMatchObject({ projected: false, blockers: ['pending_local_operations'] });
  expect(await read(tx => tx.getFirstAsync('SELECT name FROM businesses WHERE id=?', local.id))).toMatchObject({ name: 'Keep local edits' });
  expect(await read(tx => tx.getFirstAsync('SELECT COUNT(*) AS n FROM journal_entries WHERE business_id=?', local.id))).toMatchObject({ n: 0 });
});

test('late old-account pages and recovery handles cannot touch the next account workspace', async () => {
  const fixture = capitalSnapshot(), store = createDownloadStore(scope), recovery = createBusinessRecovery(scope);
  await db.openAccountDatabase(scope.projectUrl, uuid());
  await expect(store.applyPage(page(fixture.changes))).rejects.toThrow('account changed');
  await expect(recovery.projectSupportedSnapshot()).rejects.toThrow('account changed');
  expect(await read(tx => tx.getAllAsync('SELECT * FROM sync_server_records'))).toEqual([]);
});

test('failed projection rolls back every financial/master row and retains staged snapshot for retry', async () => {
  const fixture = capitalSnapshot();
  await createDownloadStore(scope).applyPage(page(fixture.changes));
  await db.inWriteTransaction(tx => tx.execAsync("CREATE TRIGGER reject_cloud_line BEFORE INSERT ON journal_lines BEGIN SELECT RAISE(ABORT,'forced projection failure'); END"));
  await expect(createBusinessRecovery(scope).projectSupportedSnapshot()).rejects.toThrow('forced projection failure');
  for (const table of ['businesses', 'chart_of_accounts', 'financial_accounts', 'operations', 'journal_entries', 'journal_lines']) expect(await read(tx => tx.getAllAsync(`SELECT * FROM ${table}`))).toEqual([]);
  expect(await createDownloadStore(scope).checkpoint()).toBe('7');
  expect(await read(tx => tx.getFirstAsync('SELECT COUNT(*) AS n FROM sync_server_records'))).toMatchObject({ n: 7 });
  await db.inWriteTransaction(tx => tx.execAsync('DROP TRIGGER reject_cloud_line'));
  expect((await createBusinessRecovery(scope).projectSupportedSnapshot()).projected).toBe(true);
});

test('strict verifier detects a damaged production projection and cannot trust a ready marker', async () => {
  const fixture = capitalSnapshot();
  await createDownloadStore(scope).applyPage(page(fixture.changes));
  const recovery = createBusinessRecovery(scope);
  await recovery.projectSupportedSnapshot();
  await db.inWriteTransaction(async tx => {
    await tx.runAsync("UPDATE businesses SET name='Changed projection' WHERE id=?", scope.businessId);
    await tx.runAsync("UPDATE sync_recovery_state SET state='ready'");
  });
  expect(await recovery.verifyReady()).toMatchObject({ ready: false, writable: false, projected: false, blockers: expect.arrayContaining(['projection_mismatch:businesses']) });
  expect(await read(tx => tx.getFirstAsync('SELECT state FROM sync_recovery_state'))).toMatchObject({ state: 'verifying' });
});

test('tombstones are retained as evidence and blocked until production deletion semantics exist', async () => {
  const fixture = capitalSnapshot(), store = createDownloadStore(scope);
  await store.applyPage(page(fixture.changes));
  await store.applyPage({ ...page([]), fromCursor: '7', nextCursor: '9', snapshotCursor: '9', changes: [{ revision: '9', table: 'businesses', key: fixture.business.id, row: null }] });
  expect(await read(tx => tx.getFirstAsync("SELECT revision,row_json FROM sync_server_records WHERE table_name='businesses'"))).toMatchObject({ revision: '9', row_json: null });
  expect(await createBusinessRecovery(scope).projectSupportedSnapshot()).toMatchObject({ projected: false, blockers: ['tombstone_projection_required'] });
});

function nativeBase() {
  return { schemaVersion: 1, cursorVersion: 1, recordFormat: 'raw_postgres_rows', revisionEncoding: 'decimal_string', businessId: scope.businessId, deviceId: scope.deviceId, generation: String(scope.generation) };
}
function nativeRecords(changes) {
  const keys = { business_members: ['business_id', 'user_id'],
    ledger_accounts: ['business_id', 'key'], stock_balances: ['business_id', 'catalog_item_id', 'warehouse_id'], attachment_metadata: ['business_id', 'id'] };
  return changes.map(([table, row], index) => ({ ordinal: String(index + 1), table,
    key: Object.fromEntries((keys[table] ?? ['id']).map(key => [key, row[key]])), row, deleted: false }));
}

function snapshotTransport(records, pages = [3, records.length]) {
  const snapshotId = uuid(), frontier = '9007199254740993';
  const expiresAt = new Date(Date.now() + 60000).toISOString();
  const { businessId, deviceId, generation: deviceGeneration } = nativeBase();
  const sent = [];
  const reply = args => {
    sent.push(args);
    const after = Number(args.p_from_cursor);
    const next = pages.find(value => value > after) ?? after;
    return { schemaVersion: 1, cursorVersion: 1, recordFormat: 'raw_postgres_rows',
      businessId, deviceId, deviceGeneration, snapshotId, frontier, expiresAt, accountId: scope.accountId,
      rowCount: String(records.length), tables: [...DOWNLOAD_TABLES], fromCursor: args.p_from_cursor,
      nextCursor: String(next), hasMore: next < records.length,
      changes: records.slice(after, next).map(record => ({
        ordinal: record.ordinal, table: record.table, key: record.key, row: record.row, revision: frontier,
      })),
    };
  };
  const deliver = (handle = reply, acceptedBusinesses = [scope.businessId]) => createProductionDelivery({
    account: { userId: scope.accountId, url: scope.projectUrl, revision: 1 },
    auth: {
      assertAccount() {},
      async requestSyncRpc(_account, rpc, args) {
        expect(rpc).toBe('sync_snapshot');
        const body = JSON.stringify(await handle(args));
        const Stream = require('node:stream/web').ReadableStream;
        return { ok: true, headers: { get: name => name === 'content-type' ? 'application/json' : null },
          body: new Stream({ start(controller) { controller.enqueue(Buffer.from(body)); controller.close(); } }) };
      },
    },
    acceptedBusinesses,
  });
  return { snapshotId, frontier, sent, reply, deliver };
}

test('complete cloud workspace opens normally while billing remains gated', async () => {
  const businessId = scope.businessId;
  const capital = capitalSnapshot();
  const warehouseId = uuid();
  const fileId = uuid();
  const defaults = {
    default_warehouse_id: warehouseId, default_financial_account_id: capital.accountId,
    default_tax_rate_bps: 0, default_payment_method: 'cash', negative_stock_allowed: false,
  };
  const records = nativeRecords([
    ...capital.changes,
    ['attachment_metadata', { id: fileId, business_id: businessId, entity_id: businessId, entity_type: 'businesses',
      actor_user_id: scope.accountId, status: 'client_verified', archived_at: null, created_at: now,
      name: 'Recovered.pdf', mime_type: 'application/pdf', size_bytes: 25, expected_sha256: 'a'.repeat(64) }],
    ['business_members', { business_id: businessId, user_id: scope.accountId, active: true, role: 'owner' }],
    ['warehouses', { id: warehouseId, business_id: businessId, name: 'Warehouse', version: 1,
      created_at: now, archived_at: null, address: '', city: '', is_default: true }],
    ...['inventory', 'accounts_receivable', 'accounts_payable', 'customer_advances', 'supplier_advances',
      'sales_revenue', 'service_revenue', 'sales_returns', 'sales_tax_payable', 'cost_of_goods_sold',
      'expense', 'inventory_losses', 'other_income'].map(key => ['ledger_accounts', { business_id: businessId, key }]),
    ...Object.entries(defaults).map(([key, value_json]) => ['business_settings', { id: uuid(), business_id: businessId, key, value_json, updated_at: now }]),
  ]);
  const fixture = snapshotTransport(records, [records.length]);
  const mockState = { user: { id: scope.accountId }, businesses: [{ id: businessId, localAvailable: false }] };
  mockRecoverySession.getState.mockReturnValue(mockState);
  mockRecoverySession.setState = jest.fn(update => Object.assign(mockState, update(mockState)));
  mockCloudAuth.captureAccount.mockReturnValue({ userId: scope.accountId, url: scope.projectUrl });
  mockCloudAuth.preparePilotSession.mockResolvedValue(1);
  mockCloudAuth.requestRecoverySnapshot.mockImplementation(async (_scope, input) =>
    new Response(JSON.stringify(fixture.reply({ p_from_cursor: input.cursor })), { headers: { 'Content-Type': 'application/json' } }));
  await db.inWriteTransaction(tx => tx.execAsync(`CREATE TRIGGER fail_publication BEFORE INSERT ON sync_recovered_identities
    BEGIN SELECT RAISE(ABORT,'publication interrupted'); END`));
  await expect(recoverCloudBusiness(businessId)).rejects.toThrow('publication interrupted');
  expect(await read(tx => tx.getFirstAsync('SELECT id FROM businesses'))).toBeNull();
  expect(await read(tx => tx.getFirstAsync('SELECT state FROM sync_business_state'))).toBeNull();
  expect(mockState.businesses[0].localAvailable).toBe(false);
  expect(await read(tx => tx.getFirstAsync('SELECT 1 FROM attachment_sync_intents'))).toBeNull();
  await db.inWriteTransaction(tx => tx.execAsync('DROP TRIGGER fail_publication'));
  await recoverCloudBusiness(businessId);
  expect(fixture.sent).toHaveLength(1);
  expect(mockState.businesses[0].localAvailable).toBe(true);
  const { switchBusiness } = require('@/services/businessService');
  await switchBusiness(businessId);
  expect(await read(tx => tx.getFirstAsync('SELECT active_business_id FROM local_profiles'))).toEqual({ active_business_id: businessId });
  const { assertBusinessWritable } = require('@/repositories/operationRepository');
  await expect(read(tx => assertBusinessWritable(tx, businessId))).rejects.toMatchObject({ code: 'WORKSPACE_RECOVERY_REQUIRED' });
  expect(await read(tx => tx.getAllAsync('SELECT operation_id FROM sync_outbox'))).toEqual([]);
  expect(await read(tx => tx.getAllAsync('SELECT attachment_id,direction,status FROM attachment_sync_intents'))).toEqual([
    {attachment_id:fileId,direction:'download',status:'pending'},
  ]);
  expect(await read(tx => tx.getFirstAsync('SELECT 1 FROM attachments'))).toBeNull();

  // A new Firebase/Worker session can replace the reader evidence without
  // changing the already-open business, attachment intent, or financial rows.
  const renewed = snapshotTransport(records, [records.length]);
  const newDevice = uuid();
  mockCloudAuth.preparePilotSession.mockResolvedValue(2);
  mockCloudAuth.requestRecoverySnapshot.mockImplementation(async (_scope, input) =>
    new Response(JSON.stringify({ ...renewed.reply({ p_from_cursor: input.cursor }), deviceId: newDevice }),
      { headers: { 'Content-Type': 'application/json' } }));
  const signal = new AbortController().signal;
  await refreshPublishedRecovery({ ...scope, snapshotId: fixture.snapshotId, frontier: fixture.frontier }, signal);
  expect(await read(tx => tx.getFirstAsync('SELECT snapshot_id, state FROM sync_recovery_state WHERE project_url=?', scope.projectUrl)))
    .toEqual({ snapshot_id: renewed.snapshotId, state: 'verifying' });
  expect(await read(tx => tx.getAllAsync('SELECT DISTINCT snapshot_id,device_id FROM sync_recovered_identities')))
    .toEqual([{ snapshot_id: renewed.snapshotId, device_id: newDevice }]);
  expect(await read(tx => tx.getAllAsync('SELECT attachment_id,direction,status FROM attachment_sync_intents')))
    .toEqual([{ attachment_id: fileId, direction: 'download', status: 'pending' }]);
  await expect(read(tx => assertBusinessWritable(tx, businessId))).rejects.toMatchObject({ code: 'WORKSPACE_RECOVERY_REQUIRED' });

  const conflictingRecords = records.map(record => record.table === 'businesses'
    ? { ...record, row: { ...record.row, name: 'Changed after publication' } } : record);
  const conflict = snapshotTransport(conflictingRecords, [conflictingRecords.length]);
  mockCloudAuth.preparePilotSession.mockResolvedValue(3);
  mockCloudAuth.requestRecoverySnapshot.mockImplementation(async (_scope, input) =>
    new Response(JSON.stringify(conflict.reply({ p_from_cursor: input.cursor })), { headers: { 'Content-Type': 'application/json' } }));
  await expect(refreshPublishedRecovery({ ...scope, deviceId: newDevice, snapshotId: renewed.snapshotId, frontier: renewed.frontier }, signal))
    .rejects.toMatchObject({ code: 'recovery_cloud_records_changed' });
  expect(await read(tx => tx.getFirstAsync('SELECT snapshot_id FROM sync_recovery_state WHERE project_url=?', scope.projectUrl)))
    .toEqual({ snapshot_id: renewed.snapshotId });
  expect(await read(tx => tx.getFirstAsync('SELECT name FROM businesses WHERE id=?', businessId)))
    .toEqual({ name: capital.business.name });
  expect(await read(tx => tx.getAllAsync('SELECT operation_id FROM sync_outbox'))).toEqual([]);
});

test('fresh account SQLite opens recovered customers, products and original invoice numbers without a writer', async () => {
  const businessId = scope.businessId;
  const customer = { id: uuid(), business_id: businessId, name: 'Recovered customer', phone: '', archived_at: null };
  const product = { id: uuid(), business_id: businessId, name: 'Recovered product', sku: 'ORIGINAL', retail_price_minor: 1500, archived_at: null };
  const invoice = { id: uuid(), business_id: businessId, kind: 'invoice', document_number: 'INV-000074', transaction_date: '2026-12-08', total_minor: 4500 };
  Object.assign(invoice, {
    currency_code: 'PKR', gross_minor: 4500, item_discount_minor: 0, document_discount_minor: 0,
    tax_minor: 0, shipping_minor: 0, charges_minor: 0, state: 'posted',
    business_snapshot: { name: 'Recovered seller' }, party_snapshot: { name: 'Captured customer' },
  });
  const line = {
    id: uuid(), business_id: businessId, document_id: invoice.id,
    catalog_snapshot: { name: 'Historical product', unit: { short_name: 'pcs' } },
    quantity_milli: 3000, unit_price_minor: 1500, total_minor: 4500,
  };
  const purchase = { ...invoice, id: uuid(), kind: 'purchase', document_number: 'PUR-000031' };
  const payment = { id: uuid(), business_id: businessId, document_number: 'REC-000004', transaction_date: '2026-12-08', amount_minor: 2500 };
  const warehouse = { id: uuid(), business_id: businessId, name: 'Main warehouse' };
  const stock = { business_id: businessId, catalog_item_id: product.id, warehouse_id: warehouse.id, quantity_milli: 2600, inventory_value_minor: 2000 };
  const cancellation = { id: uuid(), business_id: businessId, original_type: 'invoice', original_id: invoice.id,
    correction_type: 'cancellation', reason: 'Duplicate order', created_at: now };
  const salesReturn = { ...invoice, id: uuid(), kind: 'sales_return', document_number: 'RET-000017', original_id: invoice.id };
  const fixture = snapshotTransport(nativeRecords([
    capitalSnapshot().changes[0], ['customers', customer], ['catalog_items', product], ['financial_documents', invoice],
    ['financial_documents', purchase], ['payments', payment], ['warehouses', warehouse], ['stock_balances', stock], ['financial_corrections', cancellation], ['financial_document_items', line],
    ['financial_documents', salesReturn],
  ]), [2, 11]);
  mockRecoverySession.getState.mockReturnValue({ user: { id: scope.accountId }, businesses: [{ id: businessId, localAvailable: false }] });
  mockCloudAuth.captureAccount.mockReturnValue({ userId: scope.accountId, url: scope.projectUrl });
  mockCloudAuth.preparePilotSession.mockResolvedValue(1);
  mockCloudAuth.requestRecoverySnapshot.mockImplementation(async (_scope, input) => {
    expect(input.businessId).toBe(businessId);
    if (input.cursor === '2') expect(input.snapshotId).toBe(fixture.snapshotId);
    return new Response(JSON.stringify(fixture.reply({ p_from_cursor: input.cursor })), {
      headers: { 'Content-Type': 'application/json' },
    });
  });
  expect(await readRecoveredBusiness(businessId, 'customers')).toBeNull();
  await Promise.all([recoverCloudBusiness(businessId), recoverCloudBusiness(businessId)]);
  expect(fixture.sent).toHaveLength(2);
  mockCloudAuth.requestRecoverySnapshot.mockImplementationOnce(async () =>
    new Response(JSON.stringify(fixture.reply({p_from_cursor:'0'})),{headers:{'Content-Type':'application/json'}}))
    .mockRejectedValueOnce(new Error('Disconnected'));
  await expect(recoverCloudBusiness(businessId,true)).rejects.toThrow();
  expect((await readRecoveredBusiness(businessId,'customers')).rows[0].label).toBe(customer.name);
  const interrupted = mockCloudAuth.requestRecoverySnapshot.mock.calls.at(-1);
  const callsBeforeRetry = mockCloudAuth.requestRecoverySnapshot.mock.calls.length;
  await recoverCloudBusiness(businessId,true);
  const resumedCalls = mockCloudAuth.requestRecoverySnapshot.mock.calls.slice(callsBeforeRetry);
  expect(resumedCalls.map(([, request]) => request.cursor)).toEqual(['2']);
  const beforeRotation = mockCloudAuth.requestRecoverySnapshot.mock.calls.at(-1);
  expect(beforeRotation[1]).toMatchObject({
    registrationId: interrupted[1].registrationId,
    requestId: interrupted[1].requestId,
  });
  mockCloudAuth.preparePilotSession.mockResolvedValue(2);
  await recoverCloudBusiness(businessId, true);
  const afterRotation = mockCloudAuth.requestRecoverySnapshot.mock.calls.at(-1);
  expect(afterRotation[3]).toBe(2);
  expect(afterRotation[1].registrationId).not.toBe(beforeRotation[1].registrationId);
  await db.detachAccountDatabase();
  await db.openAccountDatabase(scope.projectUrl, scope.accountId);
  expect((await readRecoveredBusiness(businessId, 'customers')).rows[0].label).toBe(customer.name);
  expect((await readRecoveredBusiness(businessId, 'catalog_items')).rows[0].label).toBe(product.name);
  expect((await readRecoveredBusiness(businessId, 'financial_documents')).rows[0]).toMatchObject({ id: invoice.id, label: invoice.document_number, amount: invoice.total_minor, cancelled: 1 });
  const exported = await readRecoveredInvoice(businessId, invoice.id, 'en', value => value);
  expect(exported).toMatchObject({
    number: invoice.document_number, business: 'Recovered seller', customer: 'Captured customer',
    currency: 'PKR', total: 45, status: 'cancelled',
    lines: [{ name: 'Historical product', unit: 'pcs', quantity: 3, price: 15, amount: 45 }],
  });
  expect(exported.balance).toBeUndefined();
  expect((await readRecoveredBusiness(businessId, 'purchases')).rows[0]).toMatchObject({ id: purchase.id, label: purchase.document_number, amount: purchase.total_minor });
  expect((await readRecoveredBusiness(businessId, 'payments')).rows[0]).toMatchObject({ id: payment.id, label: payment.document_number, amount: payment.amount_minor });
  expect((await readRecoveredBusiness(businessId, 'returns')).rows).toEqual([expect.objectContaining({
    id: salesReturn.id, label: salesReturn.document_number, amount: salesReturn.total_minor,
  })]);
  expect((await readRecoveredBusiness(businessId, 'corrections')).rows).toEqual([expect.objectContaining({
    id: cancellation.id, label: cancellation.reason, detail: cancellation.created_at,
  })]);
  expect((await readRecoveredBusiness(businessId, 'stock_balances')).rows[0]).toMatchObject({ label: product.name, detail: warehouse.name, quantityMilli: 2600, amount: 2000 });
  expect(await read(tx => tx.getAllAsync('SELECT * FROM sync_outbox'))).toEqual([]);
  expect(await read(tx => tx.getAllAsync('SELECT * FROM sync_device_authority'))).toEqual([]);
  mockRecoverySession.getState.mockReturnValue({ user: { id: uuid() }, businesses: [] });
  await expect(readRecoveredBusiness(businessId, 'customers')).rejects.toThrow('recovery_membership_unavailable');
});

test('authenticated identities persist across restart and retry without receipts or write authority', async () => {
  const fixture = capitalSnapshot();
  const delivery = snapshotTransport(nativeRecords(fixture.changes)).deliver();
  const recover = () => delivery.recoverBusinessSnapshot(scope, new AbortController().signal);
  await recover();
  await db.detachAccountDatabase();
  await db.openAccountDatabase(scope.projectUrl, scope.accountId);
  const { resolve } = require('../productionPersistence').createProductionPersistence();
  await expect(resolve(scope, 'financial_account', fixture.accountId)).resolves.toBe(fixture.accountId);
  await expect(resolve(scope, 'journal', fixture.journalId)).resolves.toBe(fixture.journalId);
  await expect(resolve({ ...scope, businessId: uuid() }, 'journal', fixture.journalId)).rejects.toMatchObject({ code: 'unsupported' });
  await expect(resolve(scope, 'customer', fixture.accountId)).rejects.toMatchObject({ code: 'unsupported' });
  await recover();
  expect(await read(tx => tx.getAllAsync('SELECT frontier FROM sync_recovered_identities'))).toEqual(
    Array(3).fill({ frontier: '9007199254740993' }));
  for (const table of ['sync_outbox', 'sync_entity_mappings', 'sync_device_authority']) {
    expect(await read(tx => tx.getAllAsync(`SELECT * FROM ${table}`))).toEqual([]);
  }
});

test.each(['local', 'cloud'])('receipt cannot alias a recovered %s identity', async side => {
  const fixture = capitalSnapshot();
  await snapshotTransport(nativeRecords(fixture.changes)).deliver().recoverBusinessSnapshot(scope, new AbortController().signal);
  const { persistEntityMappings } = require('../identity');
  const mapping = { entityType: 'journal', operationId: uuid(), role: 'journal',
    localId: side === 'local' ? fixture.journalId : uuid(), cloudId: side === 'cloud' ? fixture.journalId : uuid() };
  await expect(db.inWriteTransaction(tx => persistEntityMappings({
    getFirstAsync: (sql, ...args) => sql.includes('FROM sync_outbox')
      ? Promise.resolve({ business_id: scope.businessId, account_id: scope.accountId, project_url: scope.projectUrl })
      : tx.getFirstAsync(sql, ...args),
    runAsync: () => { throw new Error('unexpected mapping insert'); },
  }, scope, [mapping], new Date().toISOString()))).rejects.toMatchObject({ code: 'integrity' });
});

test('identity insertion failure rolls back the batch and projection stays gated for retry', async () => {
  const delivery = snapshotTransport(nativeRecords(capitalSnapshot().changes)).deliver();
  const recover = () => delivery.recoverBusinessSnapshot(scope, new AbortController().signal);
  await db.inWriteTransaction(tx => tx.execAsync(`CREATE TRIGGER fail_identity BEFORE INSERT ON sync_recovered_identities
    WHEN EXISTS(SELECT 1 FROM sync_recovered_identities) BEGIN SELECT RAISE(ABORT,'identity failure'); END;`));
  await expect(recover()).rejects.toThrow('identity failure');
  expect(await read(tx => tx.getAllAsync('SELECT * FROM sync_recovered_identities'))).toEqual([]);
  expect(await read(tx => tx.getFirstAsync('SELECT state FROM sync_business_state'))).toEqual({ state: 'gated' });
  await db.inWriteTransaction(tx => tx.execAsync('DROP TRIGGER fail_identity'));
  await recover();
  expect(await read(tx => tx.getAllAsync('SELECT * FROM sync_recovered_identities'))).toHaveLength(3);
});

test('authenticated snapshot delivery resumes the same server request after response loss and SQLite restart', async () => {
  const fixture = snapshotTransport(nativeRecords(capitalSnapshot().changes));
  const signal = new AbortController().signal;
  const start = fixture.deliver(args => { fixture.reply(args); throw new Error('Response lost'); });
  await expect(start.recoverBusinessSnapshot(scope, signal)).rejects.toMatchObject({ code: 'network' });
  expect(await createDownloadStore(scope).checkpoint()).toBe('0');
  const interrupted = fixture.deliver(args => {
    const response = fixture.reply(args);
    if (args.p_from_cursor === '3') throw new Error('Second response lost');
    return response;
  });
  await expect(interrupted.recoverBusinessSnapshot(scope, signal)).rejects.toMatchObject({ code: 'network' });
  expect((await read(tx => tx.getAllAsync('SELECT * FROM sync_server_records')))).toHaveLength(3);
  expect(await createDownloadStore(scope).checkpoint()).toBe('0');
  await db.detachAccountDatabase();
  await db.openAccountDatabase(scope.projectUrl, scope.accountId);
  await expect(fixture.deliver().recoverBusinessSnapshot(scope, signal)).resolves.toMatchObject({
    state: 'projection_checked', recovery: { projected: true, ready: false, writable: false },
  });
  expect(new Set(fixture.sent.map(args => args.p_request_id)).size).toBe(1);
  expect(fixture.sent.map(args => [args.p_snapshot_id, args.p_from_cursor])).toEqual([
    [null, '0'], [null, '0'], [fixture.snapshotId, '3'], [fixture.snapshotId, '3'],
  ]);
  expect(await createDownloadStore(scope).checkpoint()).toBe(fixture.frontier);
  expect((await getFinancialReport(scope.businessId, '2026-12-01', '2026-12-31')).closingCashMinor).toBe(12000);
  expect(await read(tx => tx.getAllAsync('SELECT status FROM sync_outbox'))).toEqual([]);
});

test('snapshot delivery rejects a foreign account before staging and rolls back a malformed page with its manifest', async () => {
  const fixture = snapshotTransport(nativeRecords(capitalSnapshot().changes));
  const signal = new AbortController().signal;
  expect(() => fixture.deliver(fixture.reply, []).recoverBusinessSnapshot(scope, signal)).toThrow('authorization');
  expect(fixture.sent).toEqual([]);
  const foreign = fixture.deliver(args => ({ ...fixture.reply(args), accountId: uuid() }));
  await expect(foreign.recoverBusinessSnapshot(scope, signal)).rejects.toThrow('snapshot_scope_or_cursor_mismatch');
  const malformed = fixture.deliver(args => ({ ...fixture.reply(args), nextCursor: '7' }));
  await expect(malformed.recoverBusinessSnapshot(scope, signal)).rejects.toThrow('invalid_snapshot_page');
  const wrongCount = fixture.deliver(args => ({ ...fixture.reply(args), rowCount: '1' }));
  await expect(wrongCount.recoverBusinessSnapshot(scope, signal)).rejects.toThrow('snapshot_row_count_mismatch');
  const row = await read(tx => tx.getFirstAsync('SELECT manifest_json FROM sync_recovery_state'));
  expect(JSON.parse(row.manifest_json)).not.toHaveProperty('snapshot');
  expect(await read(tx => tx.getAllAsync('SELECT * FROM sync_server_records'))).toEqual([]);
  expect(await createDownloadStore(scope).checkpoint()).toBe('0');
});

test('an expired partial snapshot restarts at ordinal zero with a new request and no stale rows', async () => {
  const frozen = Date.now();
  const clock = jest.spyOn(Date, 'now').mockReturnValue(frozen);
  try {
    const original = snapshotTransport(nativeRecords(capitalSnapshot().changes));
    const signal = new AbortController().signal;
    const interrupted = original.deliver(args => {
      if (args.p_from_cursor === '3') throw new Error('Disconnected');
      return original.reply(args);
    });
    await expect(interrupted.recoverBusinessSnapshot(scope, signal)).rejects.toMatchObject({ code: 'network' });
    const partial = await read(tx => tx.getAllAsync('SELECT record_key FROM sync_server_records'));
    expect(partial).toHaveLength(3);
    clock.mockReturnValue(frozen + 61000);
    const replacementRecords = nativeRecords(capitalSnapshot().changes);
    const replacement = snapshotTransport(replacementRecords);
    await expect(replacement.deliver().recoverBusinessSnapshot(scope, signal)).resolves.toMatchObject({
      recovery: { projected: true, writable: false, records: expect.any(Number) },
    });
    expect(replacement.sent[0].p_request_id).not.toBe(original.sent[0].p_request_id);
    expect(replacement.sent[0]).toMatchObject({ p_from_cursor: '0', p_snapshot_id: null });
    const finalRows = await read(tx => tx.getAllAsync('SELECT record_key FROM sync_server_records'));
    expect(finalRows).toHaveLength(replacementRecords.length);
    expect(finalRows.map(row => row.record_key)).toContain(JSON.stringify(replacementRecords[3].key));
  } finally {
    clock.mockRestore();
  }
});

test('migration016 materialized snapshot ordinals remain distinct from the revision frontier and resume after restart', async () => {
  const fixture = capitalSnapshot();
  const snapshotId = uuid(), frontier = '9007199254740993', expiresAt = new Date(Date.now() + 60000).toISOString();
  let store = createDownloadStore(scope);
  const start = { ...nativeBase(), snapshotId, frontier, rowCount: '7', tables: [...DOWNLOAD_TABLES], expiresAt };
  expect(await store.beginSnapshot(start)).toEqual({ snapshotId, afterOrdinal: '0' });
  const records = nativeRecords(fixture.changes);
  await store.applySnapshotPage({ ...nativeBase(), snapshotId, frontier, afterOrdinal: '0', nextOrdinal: '3', hasMore: true, records: records.slice(0, 3) });
  expect(await store.checkpoint()).toBe('0');
  const feedRecord = { ...records[3], revision: frontier };
  delete feedRecord.ordinal;
  await expect(store.applyFeedPage({ ...nativeBase(), afterRevision: '0', nextRevision: frontier,
    untilRevision: frontier, hasMore: false, records: [feedRecord] })).rejects.toThrow('snapshot_in_progress');
  expect(await store.checkpoint()).toBe('0');
  await expect(createBusinessRecovery(scope).projectSupportedSnapshot()).rejects.toThrow('download_incomplete');
  await db.detachAccountDatabase(); await db.openAccountDatabase(scope.projectUrl, scope.accountId);
  store = createDownloadStore(scope);
  expect(await store.beginSnapshot(start)).toEqual({ snapshotId, afterOrdinal: '3' });
  await store.applySnapshotPage({ ...nativeBase(), snapshotId, frontier, afterOrdinal: '3', nextOrdinal: '7', hasMore: false, records: records.slice(3) });
  expect(await store.checkpoint()).toBe(frontier);
  expect(await read(tx => tx.getAllAsync('SELECT DISTINCT revision FROM sync_server_records'))).toEqual([{ revision: frontier }]);
  expect((await createBusinessRecovery(scope).projectSupportedSnapshot()).projected).toBe(true);
  expect((await getFinancialReport(scope.businessId, '2026-12-01', '2026-12-31')).closingCashMinor).toBe(12000);
});

test('migration016 native feed validates object identity, string generation and decimal revisions', async () => {
  const fixture = capitalSnapshot(), records = nativeRecords(fixture.changes).map(({ ordinal, ...record }) => ({ ...record, revision: ordinal }));
  const envelope = { ...nativeBase(), afterRevision: '0', nextRevision: '7', untilRevision: '7', hasMore: false, records };
  const store = createDownloadStore(scope);
  expect(() => store.applyFeedPage({ ...envelope, records: [{ ...records[0], key: { id: uuid() } }] })).toThrow('record_key_mismatch');
  expect(() => store.applyFeedPage({ ...envelope, records: [{ ...records[0], table: 'operations' }] })).toThrow('unsupported_table');
  expect(await store.applyFeedPage(envelope)).toMatchObject({ cursor: '7', staged: 7 });
});

test('an offline business default survives reopen, replays safely and restores to a second installation', async () => {
  const { readInvoiceTemplates, saveInvoiceTemplate } = require('@/services/invoiceExportData');
  const { watchInvoiceDefault } = require('@/services/invoiceDefaultStore');
  const { createInvoiceTemplateSync } = require('../invoiceTemplateSync');
  const sqlite = require('expo-sqlite');
  const business = { id: scope.businessId, ownerUserId: scope.accountId, role: 'owner', archivedAt: null };
  let online = false;
  mockRecoverySession.getState.mockImplementation(() => ({
    user: { id: scope.accountId }, phase: 'business_selection', online, businesses: [business],
  }));
  mockCloudAuth.captureAccount.mockReturnValue({ userId: scope.accountId, url: scope.projectUrl });
  let receipt = { businessId: business.id, templateId: null, revision: 0, outcome: 'read' };
  let lastOperation;
  let loseResponse = true;
  const attempts = [];
  mockCloudAuth.requestInvoiceTemplate.mockImplementation(async (_, request) => {
    attempts.push(request);
    if (request.operationId && request.operationId !== lastOperation) {
      expect(request.revision).toBe(receipt.revision);
      receipt = { ...receipt, templateId: request.templateId, revision: receipt.revision + 1, outcome: 'saved' };
      lastOperation = request.operationId;
      if (loseResponse) { loseResponse = false; throw new Error('response lost'); }
    }
    return new Response(JSON.stringify({ ...receipt, outcome: request.operationId ? 'saved' : 'read' }), {
      headers: { 'Content-Type': 'application/json' },
    });
  });
  const sync = createInvoiceTemplateSync(() => online);
  const stopWatch = watchInvoiceDefault(business.id, () => {});
  try {
    await saveInvoiceTemplate(business.id, null, 'urdu_english');
    await db.detachAccountDatabase();
    await db.openAccountDatabase(scope.projectUrl, scope.accountId);
    expect(await readInvoiceTemplates(business.id, '')).toMatchObject({ businessDefault: 'urdu_english', pending: true });
    await sync.run();
    expect(attempts).toHaveLength(0);
    online = true;
    await sync.run();
    online = false;
    await saveInvoiceTemplate(business.id, null, 'soft_indigo');
    expect(await readInvoiceTemplates(business.id, '')).toMatchObject({ businessDefault: 'soft_indigo', pending: true });
    online = true;
    sync.refresh();
    await sync.run();
    await sync.run();
    expect(attempts[0]).toEqual(attempts[1]);
    expect(attempts[2]).toMatchObject({ revision: 1, templateId: 'soft_indigo' });
    expect(receipt.revision).toBe(2);
    expect(await readInvoiceTemplates(business.id, '')).toMatchObject({ businessDefault: 'soft_indigo', pending: false });
    expect(await read(tx => tx.getAllAsync('SELECT * FROM sync_outbox'))).toEqual([]);

    await db.detachAccountDatabase();
    sqlite.__useInstallation(2);
    await db.openAccountDatabase(scope.projectUrl, scope.accountId);
    expect(await readInvoiceTemplates(business.id, '')).toMatchObject({ businessDefault: 'modern_minimal', pending: false });
    await createInvoiceTemplateSync(() => online).run();
    await db.detachAccountDatabase();
    online = false;
    await db.openAccountDatabase(scope.projectUrl, scope.accountId);
    expect(await readInvoiceTemplates(business.id, '')).toMatchObject({ businessDefault: 'soft_indigo', pending: false });
  } finally { stopWatch(); await db.detachAccountDatabase(); sqlite.__useInstallation(1); }
});

async function handoffFixture() {
  const { changes, accountId } = capitalSnapshot();
  const business_id = scope.businessId, warehouse = uuid();
  changes.push(['warehouses', { id: warehouse, business_id, name: 'Primary', address: '', city: '', is_default: true, created_at: now, archived_at: null }]);
  for (const key of ['inventory', 'accounts_receivable', 'accounts_payable', 'customer_advances', 'supplier_advances',
    'sales_revenue', 'service_revenue', 'sales_returns', 'sales_tax_payable', 'cost_of_goods_sold', 'expense', 'inventory_losses', 'other_income']) {
    changes.push(['ledger_accounts', { business_id, key }]);
  }
  for (const [key, value_json] of Object.entries({ default_warehouse_id: warehouse, default_financial_account_id: accountId,
    default_tax_rate_bps: 0, negative_stock_allowed: false, default_payment_method: 'cash' })) {
    changes.push(['business_settings', { id: uuid(), business_id, key, value_json, updated_at: now }]);
  }
  const records = nativeRecords(changes);
  const key = { business_id, user_id: scope.accountId };
  records.push({ ordinal: String(records.length + 1), table: 'business_members', key, row: { ...key, role: 'owner', active: true }, deleted: false });
  const fixture = snapshotTransport(records);
  await fixture.deliver().recoverBusinessSnapshot(scope, new AbortController().signal);
  return fixture;
}

test('handoff readiness rechecks staged evidence and real rows without opening the gate', async () => {
  const { assertRecoveredProjectionReady } = require('../recoveryReadiness');
  const fixture = await handoffFixture();
  const check = (override = {}) => read(tx => assertRecoveredProjectionReady(tx, {
    ...scope, snapshotId: fixture.snapshotId, frontier: fixture.frontier, ...override,
  }));
  await check();
  for (const override of [{ snapshotId: uuid() }, { frontier: '1' }, { generation: 2 }, { accountId: uuid() }]) {
    await expect(check(override)).rejects.toThrow();
  }
  for (const sql of [
    "DELETE FROM sync_recovered_identities WHERE entity_type='journal'",
    "UPDATE sync_server_records SET row_json=json_remove(row_json,'$.version') WHERE table_name='financial_accounts'",
    "UPDATE sync_server_records SET row_json=json_set(row_json,'$.credit_minor',10) WHERE table_name='journal_lines'",
    "UPDATE sync_server_records SET row_json=json_set(row_json,'$.active',0) WHERE table_name='business_members'",
    `INSERT INTO sync_outbox(operation_id,business_id,installation_id,command_type,status,created_at)
      SELECT id,business_id,'test',operation_type,'pending',created_at FROM operations`,
  ]) {
    await expect(db.inWriteTransaction(async tx => {
      await tx.runAsync(sql);
      await expect(assertRecoveredProjectionReady(tx, { ...scope, snapshotId: fixture.snapshotId, frontier: fixture.frontier })).rejects.toThrow();
      throw new Error('rollback readiness mutation');
    })).rejects.toThrow('rollback readiness mutation');
  }
  await db.inWriteTransaction(tx => tx.runAsync("UPDATE businesses SET invoice_prefix='BAD'"));
  await expect(check()).rejects.toThrow();
  await db.inWriteTransaction(tx => tx.runAsync("UPDATE businesses SET invoice_prefix='INV'"));
  await check();
  await db.inWriteTransaction(tx => tx.runAsync("UPDATE sync_server_records SET revision='1' WHERE table_name='journal_lines'"));
  await expect(check()).rejects.toThrow();
});

test('billing activation retains intent across loss, checks possession and rolls back partial installation', async () => {
  const { activateRecoveredBilling } = require('../billingActivation');
  const { snapshotId, frontier } = await handoffFixture();
  const { accountId, businessId, deviceId } = scope;
  const input = { accountId, businessId, deviceId, snapshotId, operationId: uuid(), confirmedPreviousDevice: uuid(),
    expectedGeneration: 1, expectedFrontier: frontier };
  const base = { schemaVersion: 1, businessId, deviceId, generation: '2' };
  const envelope = { schemaVersion: 2, accountId, operationId: input.operationId, snapshotId,
    previousGeneration: '1', previousDeviceId: input.confirmedPreviousDevice, receipt: { ...base, frontier,
      invoiceRange: { ...base, documentType: 'invoice', reservationId: uuid(), prefix: 'INV', width: 6, firstNumber: '1', nextUnreserved: '65' },
      purchaseRange: { ...base, documentType: 'purchase', reservationId: uuid(), prefix: 'PUR', width: 6, firstNumber: '65', nextUnreserved: '129' } } };
  const reply = value => ({ ok: true, headers: { get: name => name === 'content-type' ? 'application/json' : null },
    body: new (require('node:stream/web').ReadableStream)({ start(c) { c.enqueue(Buffer.from(JSON.stringify(value))); c.close(); } }) });
  const get = sql => read(tx => tx.getFirstAsync(sql));
  let calls = 0, key;
  const auth = {
    assertAccount() {}, preparePilotSession: async () => 1, assertBillingSession() {},
    async requestBillingReplacement(_, request) {
      const saved = await get('SELECT request_json FROM sync_billing_activation');
      const { deviceKey, ...body } = request;
      expect(JSON.parse(saved.request_json)).toEqual(body);
      key ??= deviceKey;
      expect(deviceKey).toBe(key);
      if (++calls === 1) throw new Error('response lost');
      return reply(calls === 2 ? { ...envelope, operationId: uuid() } : envelope);
    },
    async requestSyncRpc(_, rpc, args) {
      expect(rpc).toBe('sync_pilot_begin_rebind_v1');
      expect(args.p_device_generation).toBe(2);
      return reply({ ...base, accountId, bound: calls > 3 });
    },
  };
  const run = (override = {}) => activateRecoveredBilling(auth, { userId: accountId, url: scope.projectUrl, revision: 1 },
    { ...input, ...override }, new AbortController().signal);
  await expect(run()).rejects.toThrow('response lost');
  await expect(run({ operationId: uuid() })).rejects.toThrow();
  expect(calls).toBe(1);
  await expect(run()).rejects.toThrow();
  await expect(run()).rejects.toThrow();
  expect(key).toMatch(/^[a-f0-9]{64}$/);
  await db.inWriteTransaction(tx => tx.execAsync(`CREATE TRIGGER interrupt BEFORE DELETE ON sync_business_state
    BEGIN SELECT RAISE(ABORT,'interrupted'); END;`));
  await expect(run()).rejects.toThrow('interrupted');
  expect(await get('SELECT receipt_json FROM sync_billing_activation')).toEqual({ receipt_json: null });
  expect(await get('SELECT state FROM sync_business_state')).toEqual({ state: 'gated' });
  expect(await get('SELECT * FROM sync_document_number_reservations')).toBeFalsy();
  expect(await get('SELECT * FROM sync_device_authority')).toBeFalsy();
  await db.inWriteTransaction(tx => tx.execAsync('DROP TRIGGER interrupt'));
  expect(await require('../billingActivation').resumeRecoveredBilling(auth, { userId: accountId, url: scope.projectUrl, revision: 1 },
    businessId, new AbortController().signal)).toEqual(envelope);
  expect(await run()).toEqual(envelope);
  expect(calls).toBe(5);
  expect(await get('SELECT * FROM sync_business_state')).toBeFalsy();
  expect(await get('SELECT generation,state FROM sync_device_authority')).toEqual({ generation: 2, state: 'active' });
  const { loadPilotDevices } = require('../pilotEligibility');
  const member = { id: businessId, localAvailable: true, role: 'owner' };
  const discover = role => loadPilotDevices(scope, db.getAccountScope().generation, [{ ...member, role }]);
  expect(await discover('owner')).toMatchObject([{ businessId, generation: 2, initialized: true, hasInitialRanges: true }]);
  expect(await discover('viewer')).toEqual([]);
  expect(await get('SELECT count(*) AS n FROM sync_document_number_reservations WHERE next_number=first_number')).toEqual({ n: 2 });
});
