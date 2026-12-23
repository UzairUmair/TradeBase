import { afterAll, beforeEach, expect, jest, test } from '@jest/globals';

// Production migrations and services, with real file-backed SQLite. Only Expo's
// native transport and cryptographic implementation are adapted to this Node host.
jest.mock('expo-sqlite', () => {
  const { DatabaseSync } = jest.requireActual('node:sqlite');
  const fs = jest.requireActual('node:fs');
  const path = jest.requireActual('node:path');
  const directory = fs.mkdtempSync(path.join(jest.requireActual('node:os').tmpdir(), 'tradebase-outbox-'));
  const handles = [];
  return {
    openDatabaseAsync: async name => {
      const native = new DatabaseSync(path.join(directory, name)); handles.push(native);
      return {
        execAsync: async sql => native.exec(sql),
        runAsync: async (sql, ...params) => native.prepare(sql).run(...params),
        getFirstAsync: async (sql, ...params) => native.prepare(sql).get(...params) ?? null,
        getAllAsync: async (sql, ...params) => native.prepare(sql).all(...params),
        closeAsync: async () => { if (native.isOpen) native.close(); },
        withTransactionAsync: async work => { native.exec('BEGIN'); try { await work(); native.exec('COMMIT'); } catch (error) { native.exec('ROLLBACK'); throw error; } },
      };
    },
    __cleanup: () => { handles.forEach(db => { if (db.isOpen) db.close(); }); fs.rmSync(directory, { recursive: true }); },
  };
});
jest.mock('expo-crypto', () => ({
  randomUUID: () => jest.requireActual('node:crypto').randomUUID(),
  CryptoDigestAlgorithm: { SHA256: 'sha256' },
  digestStringAsync: async (_, text) => jest.requireActual('node:crypto').createHash('sha256').update(text).digest('hex'),
}));

const { randomUUID: uuid, createHash } = require('node:crypto');
const db = require('@/database/client');
const { createBusiness } = require('@/services/businessService');
const { createOrUpdateParty, createOrUpdateCatalogItem } = require('@/services/masterDataService');
const { recordOwnerContribution } = require('@/services/capitalService');
const { postInvoice } = require('@/services/invoiceService');
const { correctTransaction } = require('@/services/correctionService');
const { postPurchase } = require('@/services/purchaseService');
const { postPayment } = require('@/services/paymentService');
const { postExpense } = require('@/services/expenseService');
const { postSalesReturn } = require('@/services/salesReturnService');
const { postRefund } = require('@/services/refundService');
const { getFinancialReport } = require('@/services/reportService');
const { createOutboxStore, LEASE_MS } = require('../store');
const { SyncWorker } = require('../worker');
const { createProductionAdapter } = require('../productionAdapter');
const { SyncFailure } = require('../types');
const { subscribeCommittedCommands } = require('../events');
const projectUrl = 'https://outbox-synthetic.supabase.co';
let accountId;
let scope;
let store;
const read = work => db.inReadTransaction(work);
const rowFor = operationId => read(tx => tx.getFirstAsync('SELECT * FROM sync_outbox WHERE operation_id=?', operationId));
const receipt = row => ({ ...scope, operationId: row.operationId, businessId: row.businessId, payloadHash: row.payloadHash, commitReference: row.operationId, result: JSON.parse(row.localResultJson), coveredOperationIds: [] });
async function confirmOne(now = Date.now(), businessIds) {
  const row = await store.claim(now, uuid(), businessIds ?? (await read(tx => tx.getAllAsync('SELECT id FROM businesses'))).map(b => b.id));
  if (!row) return null;
  const children = await read(tx => tx.getAllAsync('WITH RECURSIVE c(id) AS (SELECT operation_id FROM sync_outbox WHERE parent_operation_id=? UNION ALL SELECT o.operation_id FROM sync_outbox o JOIN c ON o.parent_operation_id=c.id) SELECT id FROM c', row.operationId));
  await store.awaiting(row);
  await store.confirm(row, { ...receipt(row), coveredOperationIds: children.map(c => c.id) }, now);
  return row;
}
async function scenario(name = 'Synthetic outbox') {
  const b = await createBusiness({ name });
  const refs = await read(async tx => ({ cashId: (await tx.getFirstAsync('SELECT id FROM financial_accounts WHERE business_id=?', b.id)).id, unitId: (await tx.getFirstAsync('SELECT id FROM units WHERE business_id=? LIMIT 1', b.id)).id }));
  return { businessId: b.id, transactionDate: '2026-12-08', ...refs };
}
beforeEach(async () => {
  await db.detachAccountDatabase(); accountId = uuid(); scope = { accountId, projectUrl };
  await db.openAccountDatabase(projectUrl, accountId); store = createOutboxStore(scope);
});
afterAll(async () => { await db.detachAccountDatabase(); require('expo-sqlite').__cleanup(); });

test('local posting, immutable intent/hash and result commit together; restart retains them', async () => {
  const s = await scenario(); const operationId = uuid();
  const input = { ...s, operationId, financialAccountId: s.cashId, amountMinor: 12000 };
  let events = 0; const stop = subscribeCommittedCommands(() => events++);
  const result = await recordOwnerContribution(input);
  expect(events).toBe(1); stop();
  const before = await rowFor(operationId);
  expect(before).toMatchObject({ account_id: accountId, project_url: projectUrl, status: 'pending', local_result_json: JSON.stringify(result) });
  expect(before.payload_hash).toBe(createHash('sha256').update(before.payload_json).digest('hex'));
  expect(JSON.parse(before.payload_json)).toEqual(input);
  await db.detachAccountDatabase(); await db.openAccountDatabase(projectUrl, accountId);
  expect(await rowFor(operationId)).toEqual(before);
  expect(await recordOwnerContribution({ amountMinor: 12000, ...s, financialAccountId: s.cashId, operationId })).toEqual(result);
  await expect(recordOwnerContribution({ ...input, amountMinor: 13000 })).rejects.toThrow('different command inputs');
  await expect(db.inWriteTransaction(tx => tx.runAsync("UPDATE sync_outbox SET payload_json='{}' WHERE operation_id=?", operationId))).rejects.toThrow('immutable');
  await expect(db.inWriteTransaction(tx => tx.runAsync('DELETE FROM sync_outbox WHERE operation_id=?', operationId))).rejects.toThrow('retained');
});

test('immutable posting evidence freezes master snapshots before later edits', async () => {
  const s = await scenario(); const operationId = uuid();
  const id = await createOrUpdateParty(s.businessId, 'customer', { name: 'Original customer' }, undefined, operationId);
  await createOrUpdateParty(s.businessId, 'customer', { name: 'Updated customer' }, id);
  const saved = await read(tx => tx.getFirstAsync('SELECT evidence_json FROM sync_operation_evidence WHERE operation_id=?', operationId));
  expect(JSON.parse(saved.evidence_json).tables.customers[0].name).toBe('Original customer');
  await expect(db.inWriteTransaction(tx => tx.runAsync("UPDATE sync_operation_evidence SET evidence_json='{}' WHERE operation_id=?", operationId))).rejects.toThrow('immutable');
});

test('an unpaid invoice cancellation survives SQLite restart and verifies its cloud correction and journal', async () => {
  const s = await scenario();
  const customer = await createOrUpdateParty(s.businessId, 'customer', { name: 'Cancellation customer' });
  const service = await createOrUpdateCatalogItem(s.businessId, { itemType: 'service', unitId: s.unitId, name: 'Cancellation service' });
  const invoice = await postInvoice({ ...s, operationId: uuid(), customerId: customer,
    items: [{ catalogItemId: service, quantityMilli: 1000, unitPriceMinor: 1900 }] });
  const operationId = uuid();
  const correction = await correctTransaction({ ...s, operationId, originalType: 'invoice', originalId: invoice.id, reason: 'Entered in error' });
  await db.detachAccountDatabase();
  await db.openAccountDatabase(projectUrl, accountId);
  store = createOutboxStore(scope);
  for (let i = 0; i < 4; i++) await confirmOne();
  const row = await store.claim(Date.now(), uuid(), [s.businessId]);
  expect(row.operationId).toBe(operationId);
  const mapped = new Map([['invoice', uuid()], ['customer', uuid()], ['journal', uuid()]]);
  const device = { deviceId: uuid(), deviceGeneration: 1 };
  const { createProductionPersistence } = require('../productionPersistence');
  const adapter = createProductionAdapter({ ...createProductionPersistence(), scope, assertCurrent() {},
    device: async () => device, resolve: async (_row, kind) => mapped.get(kind) });
  const prepared = await adapter.prepare(row);
  expect(prepared.payload).toEqual({ original_id: mapped.get('invoice'), original_type: 'invoice', reason: 'Entered in error', transaction_date: s.transactionDate });
  const correctionId = uuid(), reversalId = uuid();
  const result = { id: correctionId, original_id: mapped.get('invoice'), original_type: 'invoice',
    original_journal_id: mapped.get('journal'), journal_id: reversalId, operation_id: operationId, command: 'correct' };
  const journal = { id: reversalId, source_type: 'correct', business_id: s.businessId, operation_id: operationId,
    reversal_of_id: mapped.get('journal'), state: 'posted', transaction_date: s.transactionDate };
  const corrected = { ...result, business_id: s.businessId, reason: 'Entered in error', actor_user_id: accountId, reversal_journal_id: reversalId };
  const receipt = { ...scope, businessId: s.businessId, operationId, receiptVersion: 1, serverRevision: uuid(),
    command: prepared.command, payload: prepared.payload, envelope: prepared.envelope, result, effects: prepared.expectedEffects,
    records: [{ table: 'financial_corrections', row: corrected }, { table: 'journal_entries', row: journal }],
    identities: [{ role: 'operation', entityType: 'operation', serverId: operationId },
      { role: 'correction', entityType: 'transaction_correction', serverId: correctionId }, { role: 'journal', entityType: 'journal', serverId: reversalId }] };
  const signal = new AbortController().signal;
  await expect(adapter.validate(row, { ...receipt, records: [receipt.records[0], { table: 'journal_entries', row: { ...journal, reversal_of_id: uuid() } }] }, signal)).rejects.toMatchObject({ code: 'integrity' });
  const confirmed = await adapter.validate(row, receipt, signal);
  expect(confirmed.entityMappings).toContainEqual(expect.objectContaining({ localId: correction.id, cloudId: correctionId }));
  await store.awaiting(row);
  await store.confirm(row, confirmed, Date.now());
  expect(await rowFor(operationId)).toMatchObject({ status: 'confirmed' });
  expect(await read(tx => tx.getFirstAsync('SELECT state,invoice_number FROM invoices WHERE id=?', invoice.id)))
    .toEqual({ state: 'cancelled', invoice_number: invoice.number });
});

test('catalog edit preparation uses the original SQLite profile and reconciles the authoritative catalog revision', async () => {
  const { businessId, unitId } = await scenario();
  const base = { itemType: 'product', unitId, name: 'Frozen catalog', sku: 'FROZEN', purchasePriceMinor: 100 };
  const catalogId = await createOrUpdateCatalogItem(businessId, base);
  const first = uuid();
  await createOrUpdateCatalogItem(businessId, { ...base, name: 'First edit' }, catalogId, first);
  await createOrUpdateCatalogItem(businessId, { ...base, name: 'Second edit', purchasePriceMinor: 250 }, catalogId);
  await db.detachAccountDatabase();
  await db.openAccountDatabase(projectUrl, accountId);
  store = createOutboxStore(scope);
  await confirmOne();
  await confirmOne();
  const row = await store.claim(Date.now(), uuid(), [businessId]);
  expect(row.operationId).toBe(first);
  const cloudId = uuid();
  const cloudUnit = uuid();
  const device = { deviceId: uuid(), deviceGeneration: 1 };
  const { createProductionPersistence } = require('../productionPersistence');
  const adapter = createProductionAdapter({ ...createProductionPersistence(), scope, assertCurrent() {},
    device: async () => device, resolve: async (_row, type, id) => {
      if (type === 'catalog_item' && id === catalogId) return cloudId;
      if (type === 'unit' && id === unitId) return cloudUnit;
      throw new Error('Unexpected mapping request');
    },
  });
  const prepared = await adapter.prepare(row);
  expect(prepared.command).toBe('catalog_update');
  expect(prepared.payload).toMatchObject({
    entity_id: cloudId, expected: { name: base.name, purchase_price_minor: 100, unit_id: cloudUnit },
    changes: { name: 'First edit' },
  });
  expect(prepared.payload.changes).toEqual({ name: 'First edit' });
  expect(prepared.payload).not.toHaveProperty('expected_version');
  const result = { ...prepared.expectedEffects[0].values, id: cloudId, business_id: businessId, version: 9 };
  const receipt = { receiptVersion: 1, serverRevision: uuid(), accountId, businessId, operationId: first,
    command: prepared.command, payload: prepared.payload, envelope: prepared.envelope, result,
    identities: [{ role: 'entity', entityType: 'catalog_item', serverId: cloudId }, { role: 'operation', entityType: 'operation', serverId: first }],
    effects: prepared.expectedEffects, records: [{ table: 'catalog_items', row: result }],
  };
  const signal = new AbortController().signal;
  await expect(adapter.reconcile(row, { prepared, receipt }, signal)).resolves.toMatchObject({ result: { version: 9, name: 'First edit' } });
  await expect(adapter.reconcile(row, { prepared, receipt: { ...receipt, result: { ...result, id: uuid() } } }, signal))
    .rejects.toMatchObject({ code: 'integrity' });
});

test('authoritative identity mappings and acknowledgement commit atomically and reject reassignment', async () => {
  const s = await scenario(); const row = await store.claim(Date.now(), uuid(), [s.businessId]);
  const mappings = [{ entityType: 'business', localId: s.businessId, cloudId: uuid(), operationId: row.operationId, role: 'business' }];
  await store.awaiting(row);
  const ack = { ...receipt(row), receiptVersion: 1, serverRevision: '1', entityMappings: mappings };
  await store.confirm(row, ack, Date.now());
  expect(await read(tx => tx.getFirstAsync('SELECT cloud_entity_id FROM sync_entity_mappings WHERE local_entity_id=?', s.businessId))).toEqual({ cloud_entity_id: mappings[0].cloudId });
  await db.detachAccountDatabase(); await db.openAccountDatabase(projectUrl, accountId);
  const { persistEntityMappings } = require('../identity');
  await db.inWriteTransaction(tx => persistEntityMappings(tx, row, mappings, new Date().toISOString()));
  await expect(db.inWriteTransaction(tx => persistEntityMappings(tx, row, [{ ...mappings[0], cloudId: uuid() }], new Date().toISOString()))).rejects.toMatchObject({ code: 'integrity' });
  expect((await rowFor(row.operationId)).status).toBe('confirmed');
});

test('failed mapping write rolls back the receipt and every earlier mapping', async () => {
  const s = await scenario(); const row = await store.claim(Date.now(), uuid(), [s.businessId]);
  await store.awaiting(row);
  const cloudId = uuid();
  const mappings = [1,2].map(n => ({ entityType: 'business', localId: uuid(), cloudId, operationId: row.operationId, role: `role:${n}` }));
  await expect(store.confirm(row, { ...receipt(row), receiptVersion: 1, serverRevision: '1', entityMappings: mappings }, Date.now())).rejects.toThrow();
  expect((await rowFor(row.operationId)).status).toBe('awaiting_confirmation');
  expect(await read(tx => tx.getAllAsync('SELECT * FROM sync_entity_mappings'))).toEqual([]);
});

test('failed intent capture or failed posting rolls back ALL local effects and emits no commit event', async () => {
  const s = await scenario(); const operationId = uuid();
  await db.inWriteTransaction(tx => tx.execAsync("CREATE TRIGGER fail_sync_insert BEFORE INSERT ON sync_outbox WHEN NEW.command_type='capital.contribute' BEGIN SELECT RAISE(ABORT,'forced queue failure'); END"));
  let events = 0; const stop = subscribeCommittedCommands(() => events++);
  await expect(recordOwnerContribution({ ...s, operationId, financialAccountId: s.cashId, amountMinor: 500 })).rejects.toThrow('forced queue failure');
  expect(await rowFor(operationId)).toBeNull();
  expect(await read(tx => tx.getFirstAsync('SELECT id FROM operations WHERE id=?', operationId))).toBeNull();
  expect(await read(tx => tx.getFirstAsync('SELECT id FROM journal_entries WHERE operation_id=?', operationId))).toBeNull();
  await db.inWriteTransaction(tx => tx.execAsync('DROP TRIGGER fail_sync_insert'));
  await expect(recordOwnerContribution({ ...s, operationId, financialAccountId: uuid(), amountMinor: 500 })).rejects.toThrow();
  expect(await rowFor(operationId)).toBeNull(); expect(events).toBe(0); stop();
});

test('SQLite leases coordinate independent workers, preserve head ordering and recover interrupted uploads', async () => {
  const s = await scenario();
  await recordOwnerContribution({ ...s, operationId: uuid(), financialAccountId: s.cashId, amountMinor: 500 });
  const other = createOutboxStore(scope); const now = Date.now();
  const [a,b] = await Promise.all([store.claim(now, 'lease-a', [s.businessId]), other.claim(now, 'lease-b', [s.businessId])]);
  expect([a,b].filter(Boolean)).toHaveLength(1);
  const first = a ?? b;
  expect(await store.claim(now + LEASE_MS - 1, 'too-soon', [s.businessId])).toBeNull();
  const resumed = await store.claim(now + LEASE_MS + 1, 'restart', [s.businessId]);
  expect(resumed.operationId).toBe(first.operationId); expect(resumed.attemptCount).toBe(2);
  await expect(store.awaiting(first)).rejects.toThrow('lease changed');
  await store.awaiting(resumed); await store.confirm(resumed, receipt(resumed), now);
  expect((await store.claim(now + LEASE_MS + 2, 'next', [s.businessId])).operationId).not.toBe(first.operationId);
});

test('response loss retries original ID after durable backoff; matching controlled receipt confirms once', async () => {
  const s = await scenario(); await confirmOne();
  const operationId = uuid(); await recordOwnerContribution({ ...s, operationId, financialAccountId: s.cashId, amountMinor: 500 });
  let now = Date.now(); const server = new Map(); let first = true; const sent = [];
  const delivery = { assertCurrent() {}, eligibleBusinesses: async () => [s.businessId],
    upload: async row => { sent.push(row.operationId); if (!server.has(row.operationId)) server.set(row.operationId, receipt(row)); if (first) { first = false; throw new SyncFailure('network'); } return server.get(row.operationId); },
    reconcile: async (_row, saved) => saved };
  const worker = () => new SyncWorker(store, delivery, { now: () => now, random: () => 0, leaseId: uuid });
  await worker().run(); const failed = await rowFor(operationId);
  expect(failed.status).toBe('retry_scheduled'); expect(failed.next_retry_at).toBe(now + 500);
  await worker().run(); expect(sent).toHaveLength(1);
  await db.detachAccountDatabase(); await db.openAccountDatabase(projectUrl, accountId); store = createOutboxStore(scope);
  now += 501; await worker().run();
  expect(sent).toEqual([operationId, operationId]); expect(server.size).toBe(1);
  expect(await rowFor(operationId)).toMatchObject({ status: 'confirmed', attempt_count: 2, server_commit_reference: operationId });
});

test('permanent rejection blocks dependent business operations while unrelated business continues', async () => {
  const a = await scenario('Blocked'); const b = await scenario('Independent');
  await recordOwnerContribution({ ...a, operationId: uuid(), financialAccountId: a.cashId, amountMinor: 1 });
  const sent = [];
  const worker = new SyncWorker(store, { assertCurrent() {}, eligibleBusinesses: async () => [a.businessId,b.businessId],
    upload: async row => { sent.push(row.businessId); if (row.businessId === a.businessId) throw new SyncFailure('validation'); return receipt(row); },
    reconcile: async (_row, saved) => saved }, { now: Date.now, random: () => 0, leaseId: uuid });
  await Promise.all([worker.run(),worker.run(),worker.run()]);
  expect(sent.filter(id => id === a.businessId)).toHaveLength(1); expect(sent.filter(id => id === b.businessId)).toHaveLength(1);
  expect(await read(tx => tx.getFirstAsync("SELECT COUNT(*) AS n FROM sync_outbox WHERE business_id=? AND status='requires_review'", a.businessId))).toEqual({ n: 1 });
  expect((await store.summary()).pending).toBe(2);
});

test('wrong-account receipt remains unconfirmed and stale store cannot touch another workspace', async () => {
  const s = await scenario(); const row = await store.claim(Date.now(), uuid(), [s.businessId]); await store.awaiting(row);
  await expect(store.confirm(row, { ...receipt(row), accountId: uuid() }, Date.now())).rejects.toThrow('integrity');
  expect((await rowFor(row.operationId)).status).toBe('awaiting_confirmation');
  const old = store; await db.openAccountDatabase(projectUrl, uuid());
  await expect(old.confirm(row, receipt(row), Date.now())).rejects.toThrow('account changed');
  expect(await read(tx => tx.getAllAsync('SELECT operation_id FROM sync_outbox'))).toEqual([]);
});

test('cash sale children are covered only by exact compound reconciliation', async () => {
  const s = await scenario();
  const product = await createOrUpdateCatalogItem(s.businessId, { itemType: 'service', name: 'Synthetic service', unitId: s.unitId, tracksInventory: false });
  while (await confirmOne()) { /* Settle setup through controlled receipts. */ }
  const operationId = uuid();
  const sale = await postInvoice({ ...s, operationId, customerId: null, cashAccountId: s.cashId, items: [{ catalogItemId: product, quantityMilli: 1000, unitPriceMinor: 12000 }] });
  const row = await store.claim(Date.now(), uuid(), [s.businessId]); expect(row.operationId).toBe(operationId);
  const child = await read(tx => tx.getFirstAsync('SELECT operation_id,status FROM sync_outbox WHERE parent_operation_id=?', operationId));
  expect(child.status).toBe('covered_by_parent');
  expect(sale.paymentId).toBeTruthy(); await store.awaiting(row);
  await expect(store.confirm(row, receipt(row), Date.now())).rejects.toThrow('integrity');
  await store.confirm(row, { ...receipt(row), coveredOperationIds: [child.operation_id] }, Date.now());
  expect((await rowFor(child.operation_id)).status).toBe('confirmed');
});

test('account switch during an in-flight response leaves the original lease recoverable and exposes no records in the next account', async () => {
  const s = await scenario(); const oldAccount = accountId;
  let complete; let started;
  const uploadStarted = new Promise(done => { started = done; });
  const worker = new SyncWorker(store, { eligibleBusinesses: async () => [s.businessId], assertCurrent: () => { if (db.getAccountScope()?.userId !== oldAccount) throw new Error('Account changed.'); },
    upload: async () => { started(); return new Promise(done => { complete = done; }); }, reconcile: async (row) => receipt(row) }, { now: Date.now, random: () => 0, leaseId: uuid });
  const running = worker.run(); const rejected = expect(running).rejects.toThrow('Account changed'); await uploadStarted;
  await db.openAccountDatabase(projectUrl, uuid()); complete({ committed: true }); await rejected;
  expect(await read(tx => tx.getAllAsync('SELECT * FROM sync_outbox'))).toEqual([]);
  await db.openAccountDatabase(projectUrl, oldAccount);
  expect((await read(tx => tx.getFirstAsync('SELECT status,server_receipt_json FROM sync_outbox')))).toMatchObject({ status: 'uploading', server_receipt_json: null });
});

test('additive upgrade preserves existing completed operations without inventing upload intent', () => {
  const { DatabaseSync } = require('node:sqlite'); const native = new DatabaseSync(':memory:');
  try {
    native.exec('PRAGMA foreign_keys=ON');
    const { migrations } = require('@/database/migrations');
    for (const migration of migrations.filter(m => m.version < 7)) native.exec(migration.sql);
    native.exec("INSERT INTO businesses(id,name,currency_code,created_at,updated_at) VALUES('old','Existing history','PKR','now','now'); INSERT INTO operations(id,business_id,operation_type,state,result_json,created_at,completed_at) VALUES('historic','old','test','completed','{}','now','now')");
    const before = native.prepare('SELECT * FROM operations').all();
    for (const migration of migrations.filter(m => m.version >= 7)) native.exec(migration.sql);
    expect(native.prepare('SELECT * FROM operations').all()).toEqual(before);
    expect(native.prepare('SELECT COUNT(*) AS n FROM sync_outbox').get().n).toBe(0);
    native.exec("INSERT INTO operations(id,business_id,operation_type,state,created_at) VALUES('omitted','old','test','started','now'); UPDATE operations SET state='completed',result_json='{}' WHERE id='omitted'");
    expect(native.prepare('SELECT status,last_error_code FROM sync_outbox').get()).toMatchObject({ status: 'requires_review', last_error_code: 'missing_command_input' });
  } finally { native.close(); }
});

test('payload budget cannot exceed 256 KiB and oversize intent remains retained for review', async () => {
  const s = await scenario(); await confirmOne();
  const { beginOperation, completeOperation } = require('@/repositories/operationRepository');
  const ids = [];
  for (const size of [140_000,140_000,270_000]) {
    const operationId = uuid(); ids.push(operationId);
    await db.inWriteTransaction(async tx => {
      const input = { businessId: s.businessId, operationId, operationType: 'test.payload_limit', now: '2026-12-08T00:00:00.000Z' };
      await beginOperation(tx, { ...input, payload: { memo: 'x'.repeat(size) } });
      await completeOperation(tx, { ...input, result: { id: operationId } });
    });
  }
  const sent = [];
  const worker = new SyncWorker(store, { assertCurrent() {}, eligibleBusinesses: async () => [s.businessId], upload: async row => { sent.push(row.operationId); return receipt(row); }, reconcile: async (_row, saved) => saved },
    { now: Date.now, random: () => 0, leaseId: uuid, maxPayloadBytes: 10 * 1024 * 1024 });
  await worker.run(); expect(sent).toEqual([ids[0]]);
  expect((await rowFor(ids[1])).attempt_count).toBe(0);
  await worker.run(); expect(sent).toEqual(ids.slice(0,2));
  expect(await rowFor(ids[2])).toMatchObject({ status: 'requires_review', last_error_code: 'payload_too_large', attempt_count: 0 });
  expect((await rowFor(ids[2])).payload_json.length).toBeGreaterThan(256 * 1024);
});

test('queue scales at 100, 1000 and 10000 commands with bounded delivery; records measured local costs', async () => {
  const s = await scenario(); const { performance } = require('node:perf_hooks');
  const { beginOperation, completeOperation } = require('@/repositories/operationRepository');
  const metrics = []; let inserted = 0;
  for (const size of [100,1000,10000]) {
    const start = performance.now();
    await db.inWriteTransaction(async tx => {
      for (; inserted < size; inserted++) {
        const operationId = uuid(); const now = '2026-12-08T00:00:00.000Z';
        await beginOperation(tx, { businessId: s.businessId, operationId, operationType: 'test.queue_measurement', payload: { amountMinor: 99, quantityMilli: 1000, index: inserted }, now });
        await completeOperation(tx, { businessId: s.businessId, operationId, entityType: 'synthetic', entityId: operationId, result: { id: operationId }, now });
      }
    });
    const insertMs = performance.now() - start; const summaryStart = performance.now();
    const summary = await store.summary(); const summaryMs = performance.now() - summaryStart;
    expect(summary.pending).toBe(size + 1);
    const footprint = await read(async tx => ({ payloadBytes: (await tx.getFirstAsync('SELECT SUM(length(CAST(payload_json AS BLOB))) AS n FROM sync_outbox')).n,
      pageCount: (await tx.getFirstAsync('PRAGMA page_count')).page_count, pageSize: (await tx.getFirstAsync('PRAGMA page_size')).page_size }));
    metrics.push({ commands: size, incrementalInsertMs: Math.round(insertMs), summaryMs: Math.round(summaryMs * 100) / 100, payloadBytes: footprint.payloadBytes, databaseBytes: footprint.pageCount * footprint.pageSize });
  }
  let requests = 0;
  const worker = new SyncWorker(store, { assertCurrent() {}, eligibleBusinesses: async () => [s.businessId], upload: async row => { requests++; return receipt(row); }, reconcile: async (_row, saved) => saved }, { now: Date.now, random: () => 0, leaseId: uuid });
  const start = performance.now(); await worker.run();
  expect(requests).toBe(20); expect((await store.summary()).pending).toBe(9981);
  if (process.env.TRADEBASE_SYNC_METRICS_FILE) require('node:fs').writeFileSync(process.env.TRADEBASE_SYNC_METRICS_FILE, JSON.stringify({ environment: 'Node real file-backed SQLite; synthetic tiny commands; injected delivery; no HTTP', metrics, boundedBatch: { requests, elapsedMs: Math.round(performance.now() - start), pending: 9981 }, actualCloudRequests: 0 }, null, 2));
}, 60000);

test('golden fixture remains exact locally with every operation captured before and after restart', async () => {
  const s = await scenario('Outbox golden');
  const customerId = await createOrUpdateParty(s.businessId, 'customer', { name: 'Golden customer' });
  const supplierId = await createOrUpdateParty(s.businessId, 'supplier', { name: 'Golden supplier' });
  const productId = await createOrUpdateCatalogItem(s.businessId, { itemType: 'product', name: 'Golden stock', unitId: s.unitId, tracksInventory: true });
  const base = { businessId: s.businessId, transactionDate: s.transactionDate };
  await recordOwnerContribution({ ...base, operationId: uuid(), financialAccountId: s.cashId, amountMinor: 10000000 });
  const purchase = await postPurchase({ ...base, operationId: uuid(), supplierId, items: [{ catalogItemId: productId, quantityMilli: 100000, unitCostMinor: 80000 }] });
  const invoice = await postInvoice({ ...base, operationId: uuid(), customerId, items: [{ catalogItemId: productId, quantityMilli: 10000, unitPriceMinor: 120000 }] });
  await postPayment({ ...base, operationId: uuid(), direction: 'in', partyId: customerId, financialAccountId: s.cashId, amountMinor: 1200000, allocations: [{ documentId: invoice.id, amountMinor: 1200000 }] });
  await postPayment({ ...base, operationId: uuid(), direction: 'out', partyId: supplierId, financialAccountId: s.cashId, amountMinor: 2000000, allocations: [{ documentId: purchase.id, amountMinor: 2000000 }] });
  await postExpense({ ...base, operationId: uuid(), title: 'Rent', expenseAccountKey: 'rent', financialAccountId: s.cashId, amountMinor: 150000 });
  const line = await read(tx => tx.getFirstAsync('SELECT id FROM invoice_items WHERE invoice_id=?', invoice.id));
  await postSalesReturn({ ...base, operationId: uuid(), invoiceId: invoice.id, items: [{ invoiceItemId: line.id, quantityMilli: 2000, restock: true }] });
  await postRefund({ ...base, operationId: uuid(), partyType: 'customer', partyId: customerId, financialAccountId: s.cashId, amountMinor: 240000 });
  const before = await getFinancialReport(s.businessId, '2026-12-01', '2026-12-31');
  expect(before).toMatchObject({ revenueMinor: 960000, profitMinor: 170000, assetsMinor: 16170000, liabilitiesMinor: 6000000, equityMinor: 10170000, inventoryValueMinor: 7360000, closingCashMinor: 8810000 });
  expect(before.stocks[0].quantityMilli).toBe(92000);
  const counts = await read(async tx => ({ operations: (await tx.getFirstAsync('SELECT COUNT(*) AS n FROM operations')).n, queue: (await tx.getFirstAsync('SELECT COUNT(*) AS n FROM sync_outbox')).n }));
  expect(counts.operations).toBe(counts.queue);
  await db.detachAccountDatabase(); await db.openAccountDatabase(projectUrl, accountId);
  expect(await getFinancialReport(s.businessId, '2026-12-01', '2026-12-31')).toEqual(before);
  expect((await read(tx => tx.getFirstAsync('SELECT COUNT(*) AS n FROM sync_outbox'))).n).toBe(counts.queue);
});

test('historical duplicate purchase lines retain the posted catalog price when evidence arrives out of order', async () => {
  const scenarioData = await scenario();
  const { businessId, transactionDate, unitId } = scenarioData;
  const supplierId = await createOrUpdateParty(businessId, 'supplier', { name: 'Historical supplier' });
  const catalogItemId = await createOrUpdateCatalogItem(businessId, { itemType: 'product', name: 'Historical item', unitId, tracksInventory: true });
  while (await confirmOne()) { /* Drain the business and master prerequisites. */ }
  const operationId = uuid();
  await postPurchase({ businessId, transactionDate, supplierId, operationId, items: [
    { catalogItemId, quantityMilli: 1000, unitCostMinor: 800 },
    { catalogItemId, quantityMilli: 1000, unitCostMinor: 1200 },
  ] });
  const stored = await read(tx => tx.getFirstAsync('SELECT evidence_json FROM sync_operation_evidence WHERE operation_id=?', operationId));
  const evidence = JSON.parse(stored.evidence_json);
  evidence.tables.purchase_items.sort((left, right) => right.unit_cost_minor - left.unit_cost_minor);
  const adapter = createProductionAdapter({ scope, assertCurrent() {}, device: async () => ({ deviceId: uuid(), deviceGeneration: 1 }),
    evidence: async () => evidence, descendants: async () => [], resolve: async (_row, _type, id) => id,
    loadPrepared: async () => null, savePrepared: async (_row, prepared) => prepared });
  const row = await store.claim(Date.now(), uuid(), [businessId]);
  const prepared = await adapter.prepare(row);
  expect(prepared.payload.items.map(line => line.unit_price_minor)).toEqual([800, 1200]);
  const local = await read(tx => tx.getFirstAsync('SELECT purchase_price_minor FROM catalog_items WHERE id=?', catalogItemId));
  expect(prepared.expectedEffects).toContainEqual({ role: `purchase_price:${catalogItemId}`, values: local });
});

test('PKR 16,000 walk-in sale retries once without doubling revenue, payment or stock', async () => {
  const s = await scenario();
  const catalogItemId = await createOrUpdateCatalogItem(s.businessId, { name:'Synthetic shirt', itemType:'product', tracksInventory:true, unitId:s.unitId });
  await require('@/services/openingBalanceService').postOpeningBalance({
    ...s, operationId:uuid(), entityType:'inventory', entityId:catalogItemId,
    reason:'Opening stock entered when creating product', quantityMilli:20000, unitCostMinor:60000, amountMinor:1200000,
  });
  const input = { ...s, operationId:uuid(), cashAccountId:s.cashId, customerId:null,
    items:[{catalogItemId, quantityMilli:16000, unitPriceMinor:100000}] };
  const posted = await postInvoice(input);
  expect(await postInvoice(input)).toEqual(posted);
  const report = await getFinancialReport(s.businessId,'2026-12-01','2026-12-31');
  expect(report).toMatchObject({revenueMinor:1600000, expenseMinor:960000, profitMinor:640000, closingCashMinor:1600000});
  expect(await read(tx=>tx.getFirstAsync('SELECT quantity_milli,inventory_value_minor FROM stock_balances WHERE business_id=?',s.businessId))).toEqual({quantity_milli:4000, inventory_value_minor:240000});
  expect(await read(tx=>tx.getFirstAsync('SELECT count(*) AS n,sum(amount_minor) AS amount FROM payments WHERE business_id=?',s.businessId))).toEqual({n:1,amount:1600000});
  expect(await read(tx=>tx.getFirstAsync('SELECT sum(debit_minor-credit_minor) AS imbalance FROM journal_lines WHERE business_id=?',s.businessId))).toEqual({imbalance:0});
  expect((await rowFor(input.operationId)).status).toBe('pending');
  await confirmOne(); await confirmOne();
  const device = {deviceId:uuid(),deviceGeneration:1};
  const adapter = createProductionAdapter({ ...require('../productionPersistence').createProductionPersistence(), scope, assertCurrent() {},
    device:async()=>device, resolve:async(_row,_type,id)=>id, savePrepared:async(_row,p)=>p });
  const opening = await store.claim(Date.now(),uuid(),[s.businessId]);
  expect((await adapter.prepare(opening)).command).toBe('opening_stock');
  await store.awaiting(opening);
  await store.confirm(opening,receipt(opening),Date.now());
  const cash = await store.claim(Date.now(),uuid(),[s.businessId]);
  const legacy = await adapter.prepare(cash);
  expect(legacy.command).toBe('cash_sale');
  expect(legacy.payload).not.toHaveProperty('payment_method');
  const options = { ...require('../productionPersistence').createProductionPersistence(), scope, assertCurrent() {},
    device:async()=>device, resolve:async(_row,_type,id)=>id, financialTermsV1:true };
  expect(await createProductionAdapter({...options, loadPrepared:async()=>legacy}).prepare(cash)).toEqual(legacy);
  const enriched = await createProductionAdapter(options).prepare(cash);
  expect(enriched.payload).toMatchObject({ due_date:s.transactionDate, payment_method:'cash' });
  expect(enriched.expectedEffects.find(e=>e.role==='payment').values.payment_method).toBe('cash');
  expect(await adapter.prepare(cash)).toEqual(enriched);
});

test('matching an existing receipt prepares only a settlement and its journal', async () => {
  const s = await scenario();
  const customerId = await createOrUpdateParty(s.businessId, 'customer', { name: 'Matching customer' });
  const catalogItemId = await createOrUpdateCatalogItem(s.businessId, { itemType: 'service', unitId: s.unitId, name: 'Matching service' });
  const invoice = await postInvoice({ ...s, operationId: uuid(), customerId,
    items: [{ catalogItemId, quantityMilli: 1000, unitPriceMinor: 1900 }] });
  const payment = await postPayment({ ...s, operationId: uuid(), direction: 'in', partyId: customerId, financialAccountId: s.cashId, amountMinor: 500 });
  while (await confirmOne()) { /* Confirm dependencies. */ }
  await require('@/services/paymentService').allocatePayment({ ...s, operationId: uuid(), paymentId: payment.id,
    allocations: [{ documentId: invoice.id, amountMinor: 500 }] });
  const device = { deviceId: uuid(), deviceGeneration: 1 };
  const adapter = createProductionAdapter({ ...require('../productionPersistence').createProductionPersistence(), scope, assertCurrent() {},
    device: async () => device, resolve: async (_row, _type, id) => id });
  const row = await store.claim(Date.now(), uuid(), [s.businessId]);
  const prepared = await adapter.prepare(row);
  expect(prepared.command).toBe('payment_allocation');
  expect(prepared.payload).toMatchObject({ payment_id: payment.id, document_id: invoice.id, amount_minor: 500 });
  expect(prepared.expectedEffects.map(e => e.role)).toEqual(['allocation', 'journal']);
  expect(await adapter.prepare(row)).toEqual(prepared);
});
