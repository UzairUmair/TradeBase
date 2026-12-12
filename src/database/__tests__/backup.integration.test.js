import { afterAll, expect, jest, test } from '@jest/globals';

// Only adapt the Expo binary transport; validation and recovery use real SQLite files.
jest.mock('expo-sqlite', () => {
  const { DatabaseSync, backup } = jest.requireActual('node:sqlite');
  const fs = jest.requireActual('node:fs');
  const os = jest.requireActual('node:os');
  const path = jest.requireActual('node:path');
  const parent = fs.existsSync(path.join(os.tmpdir(), 'opencode')) ? path.join(os.tmpdir(), 'opencode') : os.tmpdir();
  const directory = fs.mkdtempSync(path.join(parent, 'tradebase-backup-'));
  let sequence = 0;
  const adapters = [];
  function adapter(file) {
    let native = new DatabaseSync(file);
    const db = {
      get native() { return native; },
      file,
      execAsync: async sql => native.exec(sql),
      runAsync: async (sql, ...params) => native.prepare(sql).run(...params),
      getFirstAsync: async (sql, ...params) => native.prepare(sql).get(...params) ?? null,
      getAllAsync: async (sql, ...params) => native.prepare(sql).all(...params),
      closeAsync: async () => { if (native.isOpen) native.close(); },
      reopen: () => { native = new DatabaseSync(file); },
      withTransactionAsync: async work => {
        native.exec('BEGIN');
        try { await work(); native.exec('COMMIT'); } catch (error) { native.exec('ROLLBACK'); throw error; }
      },
      serializeAsync: async () => {
        const snapshot = path.join(directory, `serialized-${++sequence}.db`);
        await backup(native, snapshot);
        return new Uint8Array(fs.readFileSync(snapshot));
      },
    };
    adapters.push(db); return db;
  }
  const current = adapter(path.join(directory, 'workspace.db'));
  const accounts = new Map();
  return {
    openDatabaseAsync: async name => {
      if (name === 'tradebase.db') return current;
      if (!accounts.has(name)) accounts.set(name, adapter(path.join(directory, `account-${++sequence}.db`)));
      const selected = accounts.get(name);
      if (!selected.native.isOpen) selected.reopen();
      return selected;
    },
    __moveToFreshInstallationForTest: (name) => { accounts.delete(name); },
    deserializeDatabaseAsync: async bytes => {
      const file = path.join(directory, `candidate-${++sequence}.db`);
      fs.writeFileSync(file, bytes); return adapter(file);
    },
    backupDatabaseAsync: jest.fn(async ({ sourceDatabase, destDatabase }) => {
      await destDatabase.closeAsync();
      try { await backup(sourceDatabase.native, destDatabase.file); } finally { destDatabase.reopen(); }
    }),
    __reopenForTest: async () => { await current.closeAsync(); current.reopen(); await current.execAsync('PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL;'); },
    __cleanupForTest: () => { for (const db of adapters) if (db.native.isOpen) db.native.close(); fs.rmSync(directory, { recursive: true }); },
  };
});
jest.mock('expo', () => ({ NativeModule: class {}, registerWebModule: Module => new Module(), CodedError: Error }));
jest.mock('../../../node_modules/expo-crypto/src/aes/ExpoCryptoAES', () => jest.requireActual('../../../node_modules/expo-crypto/src/aes/ExpoCryptoAES.web'));
jest.mock('expo-crypto', () => ({
  ...jest.requireActual('../../../node_modules/expo-crypto/src/aes'),
  randomUUID: () => jest.requireActual('node:crypto').randomUUID(),
  CryptoDigestAlgorithm: { SHA256: 'SHA-256' },
  digestStringAsync: async (_, text) => jest.requireActual('node:crypto').createHash('sha256').update(text).digest('hex'),
  digest: async (_algorithm, bytes) => { const hash = jest.requireActual('node:crypto').createHash('sha256').update(new Uint8Array(bytes)).digest(); return hash.buffer.slice(hash.byteOffset,hash.byteOffset+hash.byteLength); },
}));
jest.mock('@/services/attachmentStorage', () => {
  // Real durable files survive module consumers and database close/reopen.
  const fs = jest.requireActual('node:fs'); const os = jest.requireActual('node:os'); const path = jest.requireActual('node:path');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(),'tradebase-attachment-test-'));
  const { Buffer } = jest.requireActual('node:buffer');
  return {
    readAttachmentBytes: jest.fn(async key => new Uint8Array(fs.readFileSync(path.join(directory,key)))),
    storeAttachmentBytes: jest.fn(async (key,bytes) => { const file = path.join(directory,key); if (!fs.existsSync(file)) fs.writeFileSync(file,bytes); const saved = fs.readFileSync(file); if (!saved.equals(Buffer.from(bytes))) throw new Error('Persistence verification failed'); }),
    __remove: key => fs.unlinkSync(path.join(directory,key)),
    __cleanup: () => fs.rmSync(directory,{ recursive: true }),
  };
});
jest.mock('@/services/fileTransport', () => ({ retainRecoverySnapshot: jest.fn(async () => 'test-recovery.db') }));

const { createBusiness, listBusinesses } = require('@/services/businessService');
const { createBackup, createWorkspaceBackup, previewBackup, restoreBackup: restoreBackupImpl, recordBackupEvent, backupHistory } = require('@/services/backupService');
const restoreBackup = bytes => restoreBackupImpl(bytes,{ allowLegacyRaw: true });
Object.assign(globalThis, { TextEncoder: require('node:util').TextEncoder, TextDecoder: require('node:util').TextDecoder });
Object.defineProperty(globalThis,'crypto',{ value: require('node:crypto').webcrypto, configurable: true });
const { recordOwnerContribution } = require('@/services/capitalService');
const { getFinancialReport } = require('@/services/reportService');
const { inReadTransaction, CURRENT_SCHEMA_VERSION } = require('@/database/client');
afterAll(() => { require('expo-sqlite').__cleanupForTest(); require('@/services/attachmentStorage').__cleanup(); });

test('workspace snapshot restores accounting and preferences but refuses to discard newly saved intent', async () => {
  const business = await createBusiness({ name: 'Backup accounting' });
  const account = await inReadTransaction(db => db.getFirstAsync('SELECT id FROM financial_accounts WHERE business_id=?', business.id));
  const input = { businessId: business.id, financialAccountId: account.id, operationId: 'backup-capital', amountMinor: 12345, transactionDate: '2026-12-04' };
  const capital = await recordOwnerContribution(input);
  await recordBackupEvent('export_requested', 'earlier.db');
  const before = await getFinancialReport(business.id, '2026-12-01', '2026-12-31');
  const bytes = await createBackup();
  await expect(restoreBackupImpl(bytes)).rejects.toThrow('Explicitly allow legacy');
  expect((await previewBackup(bytes)).businesses).toEqual([{ id: business.id, name: business.name }]);
  expect((await previewBackup(bytes)).schemaVersion).toBe(CURRENT_SCHEMA_VERSION);
  expect((await previewBackup(bytes)).externalAttachments).toBe('excluded');
  await recordBackupEvent('export_requested', 'after.db');
  await restoreBackup(bytes);
  expect(await listBusinesses()).toHaveLength(1);
  expect(await getFinancialReport(business.id, '2026-12-01', '2026-12-31')).toEqual(before);
  expect(await recordOwnerContribution(input)).toEqual(capital);
  expect((await backupHistory())[0].name).toBe('earlier.db');
  await createBusiness({ name: 'After snapshot' });
  await expect(previewBackup(bytes)).rejects.toThrow('discard synchronization history');
  await expect(restoreBackup(bytes)).rejects.toThrow('discard synchronization history');
  expect(await listBusinesses()).toHaveLength(2);
});

test('recovery persistence failure prevents replacement and keeps the workspace', async () => {
  await createBusiness({ name: 'Preserve on persistence failure' });
  const bytes = await createBackup();
  await recordBackupEvent('export_requested', 'preserve-event');
  const before = await listBusinesses();
  require('@/services/fileTransport').retainRecoverySnapshot.mockRejectedValueOnce(new Error('Storage full'));
  await expect(restoreBackup(bytes)).rejects.toThrow('Storage full');
  expect(await listBusinesses()).toEqual(before);
});

test('replacement failure recovers original state and retains recovery bytes', async () => {
  await createBusiness({ name: 'Preserve on replacement failure' });
  const bytes = await createBackup();
  await recordBackupEvent('export_requested', 'preserve-event');
  const before = await listBusinesses();
  const sqlite = require('expo-sqlite');
  const actual = sqlite.backupDatabaseAsync.getMockImplementation();
  sqlite.backupDatabaseAsync.mockImplementationOnce(async options => {
    await actual(options); // Simulate failure after replacement, not just before it.
    throw new Error('Copy failed');
  });
  try {
    await expect(restoreBackup(bytes)).rejects.toThrow('original workspace was recovered');
    expect(await listBusinesses()).toEqual(before);
    const retained = require('@/services/fileTransport').retainRecoverySnapshot.mock.calls.at(-1)[0];
    expect((await previewBackup(retained)).businesses).toHaveLength(before.length);
  } finally { sqlite.backupDatabaseAsync.mockImplementation(actual); }
});

test('migration row tampering is rejected even when the maximum version matches', async () => {
  const before = await listBusinesses();
  const source = await require('expo-sqlite').deserializeDatabaseAsync(await createBackup());
  await source.execAsync("UPDATE schema_migrations SET name='altered' WHERE version=1");
  const bytes = await source.serializeAsync(); await source.closeAsync();
  await expect(restoreBackup(bytes)).rejects.toThrow('migration history');
  expect(await listBusinesses()).toEqual(before);
});

test('schema 11 backup opens through the additive numbering upgrade', async () => {
  const sqlite = require('expo-sqlite');
  const source = await sqlite.deserializeDatabaseAsync(await createBackup());
  await source.execAsync(`
    DROP TABLE sync_document_number_claims;
    DROP TABLE sync_document_number_reservations;
    DROP TABLE sync_document_number_authority;
    DROP TABLE invoice_template_defaults;
    DELETE FROM schema_migrations WHERE version>=12;
  `);
  const bytes = await source.serializeAsync();
  await source.closeAsync();
  expect((await previewBackup(bytes)).schemaVersion).toBe(CURRENT_SCHEMA_VERSION);
  expect((await restoreBackup(bytes)).schemaVersion).toBe(CURRENT_SCHEMA_VERSION);
});

test('schema 12 backup is upgraded with the cloud invoice template cache', async () => {
  const source = await require('expo-sqlite').deserializeDatabaseAsync(await createBackup());
  await source.execAsync('DROP TABLE invoice_template_defaults; DELETE FROM schema_migrations WHERE version=13;');
  const bytes = await source.serializeAsync();
  await source.closeAsync();
  expect((await previewBackup(bytes)).schemaVersion).toBe(CURRENT_SCHEMA_VERSION);
});

test('portable backup cannot introduce or rewind document-number authority', async () => {
  const business = await createBusiness({ name: 'Numbering rollback fixture' });
  const bytes = await createBackup();
  const sqlite = require('expo-sqlite');
  const source = await sqlite.deserializeDatabaseAsync(bytes);
  await source.runAsync('INSERT INTO sync_document_number_authority(business_id,account_id,project_url) VALUES(?,?,?)',
    business.id, 'fixture-account', 'https://fixture.invalid');
  const full = await source.serializeAsync();
  await source.closeAsync();
  await expect(previewBackup(full)).rejects.toThrow('would change document numbering authority');
  const { assertSyncHistoryPreserved } = require('@/sync/restorePolicy');
  const archived = await sqlite.deserializeDatabaseAsync(bytes);
  const current = await sqlite.deserializeDatabaseAsync(full);
  try {
    await expect(assertSyncHistoryPreserved(current, archived)).rejects.toThrow('would change document numbering authority');
  } finally {
    await archived.closeAsync();
    await current.closeAsync();
  }
});

test('portable backup must retain the write restriction for a partially recovered business', async () => {
  const business = await createBusiness({ name: 'Partial cloud recovery fixture' });
  const bytes = await createBackup();
  const sqlite = require('expo-sqlite');
  const source = await sqlite.deserializeDatabaseAsync(bytes);
  const scope = ['https://fixture.invalid', 'fixture-account', business.id];
  try {
    await source.runAsync(`INSERT INTO sync_recovery_state
      (project_url,account_id,business_id,state,snapshot_id,snapshot_cursor,schema_version,manifest_json,updated_at)
      VALUES(?,?,?,'verifying','fixture','1',1,'{"projection":{"status":"projected"}}','2026-12-09')`, ...scope);
    await expect(previewBackup(await source.serializeAsync())).rejects.toThrow('missing the write restriction');
    await source.runAsync(`INSERT INTO sync_business_state(business_id,account_id,project_url,state,reason,download_cursor,updated_at)
      VALUES(?,?,?,'gated','Recovery not complete','1','2026-12-09')`, business.id, scope[1], scope[0]);
    const gated = await source.serializeAsync();
    await expect(previewBackup(gated)).resolves.toMatchObject({ schemaVersion: CURRENT_SCHEMA_VERSION });
    const current = await sqlite.deserializeDatabaseAsync(gated);
    try {
      await source.runAsync('DELETE FROM sync_business_state WHERE business_id=?', business.id);
      const { assertSyncHistoryPreserved } = require('@/sync/restorePolicy');
      await expect(assertSyncHistoryPreserved(current, source)).rejects.toThrow('discard synchronization history');
    } finally { await current.closeAsync(); }
  } finally { await source.closeAsync(); }
});

test('future schema versions and failed accounting integrity checks never replace live data', async () => {
  const before = await listBusinesses();
  const sqlite = require('expo-sqlite');
  const bytes = await createBackup();
  const future = await sqlite.deserializeDatabaseAsync(bytes);
  await future.runAsync("INSERT INTO schema_migrations(version,name,applied_at) VALUES (?,'future','2026-12-04')", CURRENT_SCHEMA_VERSION + 1);
  const futureBytes = await future.serializeAsync(); await future.closeAsync();
  await expect(restoreBackup(futureBytes)).rejects.toThrow('schema version');
  const unbalanced = await sqlite.deserializeDatabaseAsync(bytes);
  // Break a foreign key while leaving the exact schema intact.
  await unbalanced.execAsync("PRAGMA foreign_keys=OFF; UPDATE financial_accounts SET ledger_account_id='missing-ledger';");
  const corruptBytes = await unbalanced.serializeAsync(); await unbalanced.closeAsync();
  await expect(restoreBackup(corruptBytes)).rejects.toThrow('integrity checks');
  expect(await listBusinesses()).toEqual(before);
});

test('malformed and altered-schema backups are rejected without changing live data', async () => {
  const before = await listBusinesses();
  await expect(restoreBackup(new Uint8Array(200))).rejects.toThrow('TradeBase SQLite');
  const bytes = await createBackup();
  const sqlite = require('expo-sqlite');
  const altered = await sqlite.deserializeDatabaseAsync(bytes);
  await altered.execAsync('CREATE TABLE unexpected (id TEXT)');
  const invalid = await altered.serializeAsync(); await altered.closeAsync();
  await expect(previewBackup(invalid)).rejects.toThrow('structure');
  await expect(restoreBackup(invalid)).rejects.toThrow('structure');
  expect(await listBusinesses()).toEqual(before);
});

test('Phase 2C exact accounting snapshot survives replacement and database close/reopen', async () => {
  const { createOrUpdateParty, createOrUpdateCatalogItem } = require('@/services/masterDataService');
  const { postPurchase } = require('@/services/purchaseService');
  const { postInvoice } = require('@/services/invoiceService');
  const { postPayment } = require('@/services/paymentService');
  const { postExpense } = require('@/services/expenseService');
  const { postSalesReturn } = require('@/services/salesReturnService');
  const { postRefund } = require('@/services/refundService');
  const business = await createBusiness({ name: 'Phase 2C backup acceptance' });
  const customerId = await createOrUpdateParty(business.id, 'customer', { name: 'Backup customer' });
  const supplierId = await createOrUpdateParty(business.id, 'supplier', { name: 'Backup supplier' });
  const refs = await inReadTransaction(async db => ({
    unitId: (await db.getFirstAsync('SELECT id FROM units WHERE business_id=? LIMIT 1', business.id)).id,
    cashId: (await db.getFirstAsync('SELECT id FROM financial_accounts WHERE business_id=? AND is_default=1', business.id)).id,
  }));
  const productId = await createOrUpdateCatalogItem(business.id, { itemType: 'product', name: 'Backup product', unitId: refs.unitId, tracksInventory: true });
  const base = { businessId: business.id, transactionDate: '2026-12-04' };
  await recordOwnerContribution({ ...base, operationId: 'backup-2c-capital', financialAccountId: refs.cashId, amountMinor: 10_000_000 });
  const purchase = await postPurchase({ ...base, operationId: 'backup-2c-purchase', supplierId, items: [{ catalogItemId: productId, quantityMilli: 100_000, unitCostMinor: 80_000 }] });
  const invoice = await postInvoice({ ...base, operationId: 'backup-2c-invoice', customerId, items: [{ catalogItemId: productId, quantityMilli: 10_000, unitPriceMinor: 120_000 }] });
  for (const [index, amountMinor] of [500_000, 700_000].entries()) await postPayment({ ...base, operationId: `backup-2c-receipt-${index}`, direction: 'in', partyId: customerId, financialAccountId: refs.cashId, amountMinor, allocations: [{ documentId: invoice.id, amountMinor }] });
  await postPayment({ ...base, operationId: 'backup-2c-supplier', direction: 'out', partyId: supplierId, financialAccountId: refs.cashId, amountMinor: 2_000_000, allocations: [{ documentId: purchase.id, amountMinor: 2_000_000 }] });
  await postExpense({ ...base, operationId: 'backup-2c-expense', title: 'Operating rent', expenseAccountKey: 'rent', financialAccountId: refs.cashId, amountMinor: 150_000 });
  const line = await inReadTransaction(db => db.getFirstAsync('SELECT id FROM invoice_items WHERE business_id=? AND invoice_id=?', business.id, invoice.id));
  await postSalesReturn({ ...base, operationId: 'backup-2c-return', invoiceId: invoice.id, items: [{ invoiceItemId: line.id, quantityMilli: 2_000, restock: true }] });
  await postRefund({ ...base, operationId: 'backup-2c-refund', partyType: 'customer', partyId: customerId, financialAccountId: refs.cashId, amountMinor: 240_000 });
  const verify = async () => {
    const report = await getFinancialReport(business.id, '2026-12-01', '2026-12-31');
    const balance = key => report.trialBalance.find(row => row.key === key).balanceMinor;
    expect(balance('cash')).toBe(8_810_000);
    expect(balance('inventory')).toBe(7_360_000);
    expect(balance('accounts_receivable')).toBe(0);
    expect(balance('accounts_payable')).toBe(-6_000_000);
    expect(balance('cost_of_goods_sold')).toBe(640_000);
    expect(balance('rent')).toBe(150_000);
    expect(report).toMatchObject({ closingCashMinor: 8_810_000, inventoryValueMinor: 7_360_000, revenueMinor: 960_000, expenseMinor: 790_000, profitMinor: 170_000, assetsMinor: 16_170_000, liabilitiesMinor: 6_000_000, equityMinor: 10_170_000 });
    expect(report.stocks[0].quantityMilli).toBe(92_000);
    expect(await inReadTransaction(db => require('@/database/integrity').checkDatabaseIntegrity(db))).toMatchObject({ ok: true, issues: [] });
    return report;
  };
  const expected = await verify();
  const snapshot = await createBackup();
  await restoreBackup(snapshot);
  expect(await verify()).toEqual(expected);
  await require('expo-sqlite').__reopenForTest();
  expect(await verify()).toEqual(expected);
  await postExpense({ ...base, operationId: 'backup-2c-after-snapshot', title: 'Must be retained', expenseAccountKey: 'rent', financialAccountId: refs.cashId, amountMinor: 100 });
  await expect(restoreBackup(snapshot)).rejects.toThrow('discard synchronization history');
  expect((await getFinancialReport(business.id, '2026-12-01', '2026-12-31')).profitMinor).toBe(169_900);
});

test('attachment-inclusive archive restores stable references and actual bytes across close/reopen; invalid inputs preserve live data', async () => {
  const { addAttachment,listAttachments,archiveAttachment,openAttachment } = require('@/services/attachmentService');
  const storage = require('@/services/attachmentStorage');
  const { decodeWorkspaceArchive,encodeWorkspaceArchive } = require('@/services/workspaceArchive');
  const business = await createBusiness({ name: 'Attachment acceptance' });
  const other = await createBusiness({ name: 'Attachment tenant' });
  const pdf = new TextEncoder().encode('%PDF-1.7\nactual persisted receipt bytes\n%%EOF');
  const id = await addAttachment(business.id,'business',business.id,{ name: 'receipt.pdf',bytes: pdf });
  await expect(addAttachment(other.id,'business',business.id,{ name: 'wrong.pdf',bytes: pdf })).rejects.toThrow('belong');
  await expect(addAttachment(business.id,'business',business.id,{ name: 'receipt.png',bytes: pdf })).rejects.toThrow('extension');
  await expect(addAttachment(business.id,'business',business.id,{ name: 'bad.pdf',bytes: new Uint8Array([1,2,3]) })).rejects.toThrow('signatures');
  const row = (await listAttachments(business.id,'business',business.id))[0];
  expect(row.id).toBe(id); expect(await storage.readAttachmentBytes(row.storage_key)).toEqual(pdf);
  await expect(archiveAttachment(other.id,id)).rejects.toThrow('belong');
  await expect(openAttachment(other.id,id)).rejects.toThrow('unavailable');
  await expect(createBackup()).rejects.toThrow('attachment-inclusive');
  await createBusiness({ name: 'Live state must survive failures' });
  const { encryptBackup,decryptBackup,generateRecoveryKey } = require('@/services/encryptedBackupService');
  const key = await generateRecoveryKey();
  const encrypted = await encryptBackup(await createWorkspaceBackup(),key);
  const archive = await decryptBackup(encrypted,key);
  await expect(decryptBackup(encrypted,await generateRecoveryKey())).rejects.toThrow('authentication');
  expect(await previewBackup(archive)).toMatchObject({ externalAttachments: 'included',attachmentCount: 1 });
  await archiveAttachment(business.id,id);
  expect(await listAttachments(business.id,'business',business.id)).toHaveLength(0);
  const live = await listBusinesses();
  const decoded = await decodeWorkspaceArchive(archive);
  const missing = await encodeWorkspaceArchive(decoded.database,[]);
  await expect(restoreBackup(missing)).rejects.toThrow('missing');
  const wrongOwner = await require('expo-sqlite').deserializeDatabaseAsync(decoded.database);
  await wrongOwner.runAsync('UPDATE attachments SET entity_id=? WHERE id=?',other.id,id);
  const wrongOwnerArchive = await encodeWorkspaceArchive(await wrongOwner.serializeAsync(),decoded.files);
  await wrongOwner.closeAsync();
  await expect(restoreBackup(wrongOwnerArchive)).rejects.toThrow('belong');
  const corrupt = archive.slice(); corrupt[corrupt.length-1] ^= 1;
  await expect(restoreBackup(corrupt)).rejects.toThrow('hash');
  expect(await listBusinesses()).toEqual(live);
  storage.storeAttachmentBytes.mockRejectedValueOnce(new Error('Staging disk full'));
  await expect(restoreBackup(archive)).rejects.toThrow('Staging disk full');
  expect(await listBusinesses()).toEqual(live);
  expect(await listAttachments(business.id,'business',business.id)).toHaveLength(0);
  const sqlite = require('expo-sqlite'); const actual = sqlite.backupDatabaseAsync.getMockImplementation();
  sqlite.backupDatabaseAsync.mockImplementationOnce(async options => { await actual(options); throw new Error('After activation'); });
  await expect(restoreBackup(archive)).rejects.toThrow('original workspace was recovered');
  expect(await listBusinesses()).toEqual(live);
  expect(await listAttachments(business.id,'business',business.id)).toHaveLength(0);
  const recovery = require('@/services/fileTransport').retainRecoverySnapshot.mock.calls.at(-1)[0];
  expect(await previewBackup(recovery)).toMatchObject({ attachmentCount: 1,externalAttachments: 'included' });
  // Force restoration to recover a truly missing file from archive bytes.
  storage.__remove(row.storage_key);
  // Current archived row is still a backed reference: restore must stop until
  // current recovery can be complete, rather than silently losing the file.
  await expect(restoreBackup(archive)).rejects.toThrow();
  expect(await listBusinesses()).toEqual(live);
  await storage.storeAttachmentBytes(row.storage_key,pdf);
  await restoreBackup(archive);
  await sqlite.__reopenForTest();
  expect(await listAttachments(business.id,'business',business.id)).toEqual([row]);
  expect(await storage.readAttachmentBytes(row.storage_key)).toEqual(pdf);
  await restoreBackup(recovery);
  expect(await listBusinesses()).toEqual(live);
  expect(await listAttachments(business.id,'business',business.id)).toHaveLength(0);
});

test('legacy raw restore requires explicit permission and rejects databases with attachment references', async () => {
  const { inReadTransaction } = require('@/database/client');
  const bytes = await inReadTransaction(db => db.serializeAsync());
  await expect(restoreBackupImpl(bytes,{ allowLegacyRaw: true })).rejects.toThrow('attachment bytes');
});

test('stale archives cannot erase retry/rejection evidence or regress durable confirmation', async () => {
  const { inWriteTransaction } = require('@/database/client');
  const pending = await createWorkspaceBackup();
  const row = await inReadTransaction(db => db.getFirstAsync("SELECT operation_id FROM sync_outbox WHERE status='pending' LIMIT 1"));
  // Synthetic delivery outcomes isolate the restore policy from hosted delivery.
  await inWriteTransaction(db => db.runAsync("UPDATE sync_outbox SET status='retry_scheduled',attempt_count=1,next_retry_at=1234,last_error_code='network' WHERE operation_id=?", row.operation_id));
  await expect(previewBackup(pending)).rejects.toThrow('discard synchronization history');
  await expect(restoreBackup(pending)).rejects.toThrow('discard synchronization history');
  const retried = await createWorkspaceBackup();
  await inWriteTransaction(db => db.runAsync("UPDATE sync_outbox SET status='requires_review',attempt_count=2,last_error_code='validation' WHERE operation_id=?", row.operation_id));
  await expect(restoreBackup(retried)).rejects.toThrow('discard synchronization history');
  const rejected = await createWorkspaceBackup();
  await inWriteTransaction(db => db.runAsync("UPDATE sync_outbox SET status='confirmed',server_acknowledged_at='2026-12-08T00:00:00.000Z',server_commit_reference='synthetic-reconciled',server_receipt_json='{}' WHERE operation_id=?", row.operation_id));
  await expect(previewBackup(rejected)).rejects.toThrow('discard synchronization history');
  await expect(restoreBackup(rejected)).rejects.toThrow('discard synchronization history');
  await restoreBackup(await createWorkspaceBackup());
  expect(await inReadTransaction(db => db.getFirstAsync('SELECT status,server_commit_reference FROM sync_outbox WHERE operation_id=?', row.operation_id)))
    .toEqual({ status: 'confirmed', server_commit_reference: 'synthetic-reconciled' });
});

test('legacy local-only billing resumes on its original installation and stays gated on a fresh one', async () => {
  const db = require('@/database/client');
  const sqlite = require('expo-sqlite');
  const { useAccountSessionStore } = require('@/stores/accountSessionStore');
  const { createOrUpdateParty, createOrUpdateCatalogItem } = require('@/services/masterDataService');
  const { postInvoice } = require('@/services/invoiceService');
  const { postPurchase } = require('@/services/purchaseService');
  const { randomUUID: uuid } = require('node:crypto');
  const project = 'https://backup-synthetic.supabase.co';
  const userId = uuid();
  try {
    const scope = await db.openAccountDatabase(project, userId);
    const { id: businessId } = await createBusiness({ name: 'Local legacy billing' });
    useAccountSessionStore.setState({ businesses: [{ id: businessId }] });
    db.setAuthorizedBusinesses([businessId]);
    const originalInstallation = await inReadTransaction(tx => tx.getFirstAsync('SELECT installation_id FROM sync_installation'));
    const [customerId, supplierId] = await Promise.all([
      createOrUpdateParty(businessId, 'customer', { name: 'Customer' }),
      createOrUpdateParty(businessId, 'supplier', { name: 'Supplier' }),
    ]);
    const unit = await inReadTransaction(tx => tx.getFirstAsync('SELECT id FROM units WHERE business_id=? LIMIT 1', businessId));
    const product = await createOrUpdateCatalogItem(businessId, { name: 'Stock', itemType: 'product', unitId: unit.id, tracksInventory: true });
    const invoiceInput = { businessId, transactionDate: '2026-12-08', customerId,
      items: [{ catalogItemId: product, quantityMilli: 1000, unitPriceMinor: 30000 }] };
    const purchaseInput = { businessId, transactionDate: '2026-12-08', supplierId,
      items: [{ catalogItemId: product, quantityMilli: 3000, unitCostMinor: 10000 }] };
    const invoiceOperation = uuid();
    const purchase = await postPurchase({ ...purchaseInput, operationId: uuid() });
    const invoice = await postInvoice({ ...invoiceInput, operationId: invoiceOperation });
    const invoiceIntent = await inReadTransaction(tx => tx.getFirstAsync('SELECT * FROM sync_outbox WHERE operation_id=?', invoiceOperation));
    expect(invoiceIntent.status).toBe('pending');
    const currentArchive = await createBackup();
    const source = await sqlite.deserializeDatabaseAsync(currentArchive);
    let legacy;
    try {
      await source.execAsync(`
        DROP TABLE sync_document_number_claims;
        DROP TABLE sync_document_number_reservations;
        DROP TABLE sync_document_number_authority;
        DROP TABLE invoice_template_defaults;
        DELETE FROM schema_migrations WHERE version>=12;
      `);
      legacy = await source.serializeAsync();
    } finally { await source.closeAsync(); }
    expect(await previewBackup(legacy)).toMatchObject({ billingReviewIds: [] });
    const renumbered = await sqlite.deserializeDatabaseAsync(currentArchive);
    try {
      await renumbered.runAsync("UPDATE invoices SET invoice_number='INV-000099' WHERE id=?", invoice.id);
      await expect(previewBackup(await renumbered.serializeAsync())).rejects.toThrow('does not preserve the number issued');
      await renumbered.runAsync('UPDATE invoices SET invoice_number=? WHERE id=?', invoice.number, invoice.id);
      await renumbered.runAsync("UPDATE document_sequences SET next_number=1 WHERE business_id=? AND document_type='invoice'", businessId);
      await expect(previewBackup(await renumbered.serializeAsync())).rejects.toThrow('would rewind a document number sequence');
    } finally { await renumbered.closeAsync(); }
    await restoreBackup(legacy);
    expect(await postInvoice({ ...invoiceInput, operationId: invoiceOperation })).toEqual(invoice);
    expect((await postInvoice({ ...invoiceInput, operationId: uuid() })).number).toBe('INV-000002');

    await db.detachAccountDatabase();
    sqlite.__moveToFreshInstallationForTest(scope.databaseName);
    await db.openAccountDatabase(project, userId);
    db.setAuthorizedBusinesses([businessId]);
    const freshInstallation = await inReadTransaction(tx => tx.getFirstAsync('SELECT installation_id FROM sync_installation'));
    expect(freshInstallation).not.toEqual(originalInstallation);
    expect(await listBusinesses()).toEqual([]);
    expect(await previewBackup(legacy)).toMatchObject({ billingReviewIds: [businessId] });
    const foreign = await sqlite.deserializeDatabaseAsync(currentArchive);
    try {
      await foreign.runAsync(`INSERT INTO sync_device_authority
        (business_id,account_id,project_url,device_id,generation,state,verified_at) VALUES(?,?,?,?,1,'active','2026-12-08')`, businessId, userId, project, uuid());
      await expect(previewBackup(await foreign.serializeAsync())).rejects.toThrow('would change document numbering authority');
    } finally { await foreign.closeAsync(); }
    expect(await restoreBackup(legacy)).toMatchObject({ billingReviewIds: [businessId] });
    expect(await inReadTransaction(tx => tx.getFirstAsync('SELECT installation_id FROM sync_installation'))).toEqual(freshInstallation);
    expect(await inReadTransaction(tx => tx.getFirstAsync('SELECT * FROM sync_outbox WHERE operation_id=?', invoiceOperation))).toEqual(invoiceIntent);
    expect(await inReadTransaction(tx => tx.getFirstAsync('SELECT invoice_number FROM invoices WHERE id=?', invoice.id))).toEqual({ invoice_number: invoice.number });
    expect(await inReadTransaction(tx => tx.getFirstAsync('SELECT purchase_number FROM purchases WHERE id=?', purchase.id))).toEqual({ purchase_number: purchase.number });
    expect(await inReadTransaction(tx => tx.getFirstAsync('SELECT state FROM sync_business_state WHERE business_id=?', businessId))).toEqual({ state: 'review_required' });
    const { createOutboxStore } = require('@/sync/store');
    await expect(createOutboxStore({ accountId: userId, projectUrl: project }).claim(Date.now(), uuid(), [businessId])).resolves.toBeNull();
    await expect(postInvoice({ ...invoiceInput, operationId: uuid() })).rejects.toThrow('restoring and verifying');
    await expect(postPurchase({ ...purchaseInput, operationId: uuid() })).rejects.toThrow('restoring and verifying');
  } finally {
    await db.detachAccountDatabase();
    useAccountSessionStore.setState({ businesses: [] });
  }
});

test('managed business logos replace atomically and survive the attachment-inclusive backup', async () => {
  const { Buffer } = require('node:buffer');
  const db = require('@/database/client');
  const storage = require('@/services/attachmentStorage');
  const { updateBusiness } = require('@/services/businessService');
  const { readBusinessLogoDataUri } = require('@/services/businessLogo');
  const { archiveAttachment } = require('@/services/attachmentService');
  const { randomUUID } = require('node:crypto');
  const original = new Uint8Array(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGMwkHnOAAAC5wE0sbO7hgAAAABJRU5ErkJggg==', 'base64'));
  const replacement = new Uint8Array(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGOQqxD9DwADDgGrbclbTQAAAABJRU5ErkJggg==', 'base64'));
  try {
    await db.openAccountDatabase('https://logo-fixture.supabase.co', randomUUID());
    const business = await createBusiness({ name: 'Logo business', logoBytes: original });
    const other = await createBusiness({ name: 'Another business' });
    const { useAccountSessionStore } = require('@/stores/accountSessionStore');
    useAccountSessionStore.setState({ businesses: [{ id: business.id }, { id: other.id }] });
    db.setAuthorizedBusinesses([business.id, other.id]);
    const expected = `data:image/png;base64,${Buffer.from(original).toString('base64')}`;
    expect(await readBusinessLogoDataUri(business.id, business.logoAttachmentId)).toBe(expected);
    expect(await readBusinessLogoDataUri(other.id, business.logoAttachmentId)).toBeNull();
    await expect(archiveAttachment(business.id, business.logoAttachmentId)).rejects.toThrow('Business settings');
    expect(await inReadTransaction(tx => tx.getFirstAsync('SELECT count(*) AS total FROM attachment_sync_intents'))).toEqual({ total: 0 });
    const snapshot = await createWorkspaceBackup();
    const { decodeWorkspaceArchive, encodeWorkspaceArchive } = require('@/services/workspaceArchive');
    const { attachmentHash } = require('@/services/attachmentValidation');
    const { BUSINESS_LOGO_SETTING } = require('@/services/businessLogoPolicy');
    const archive = await decodeWorkspaceArchive(snapshot);
    const invalid = await require('expo-sqlite').deserializeDatabaseAsync(archive.database);
    try {
      await invalid.runAsync('INSERT INTO business_settings(business_id,key,value_json,updated_at) VALUES(?,?,?,?)',
        other.id, BUSINESS_LOGO_SETTING, JSON.stringify(business.logoAttachmentId), '2026-12-10');
      const crossBusiness = await encodeWorkspaceArchive(await invalid.serializeAsync(), archive.files);
      await expect(previewBackup(crossBusiness)).rejects.toThrow('invalid business logo reference');
      await expect(restoreBackup(crossBusiness)).rejects.toThrow('invalid business logo reference');
      await invalid.runAsync('DELETE FROM business_settings WHERE business_id=? AND key=?', other.id, BUSINESS_LOGO_SETTING);
      const oversizedImage = original.slice();
      new DataView(oversizedImage.buffer).setUint32(16, 513);
      const hash = await attachmentHash(oversizedImage);
      await invalid.runAsync('UPDATE attachments SET sha256=?,storage_key=? WHERE id=?', hash, hash, business.logoAttachmentId);
      const invalidLogo = await encodeWorkspaceArchive(await invalid.serializeAsync(), [{ key: hash, bytes: oversizedImage }]);
      await expect(previewBackup(invalidLogo)).rejects.toThrow('invalid business logo bytes');
      await expect(restoreBackup(invalidLogo)).rejects.toThrow('invalid business logo bytes');
      expect(await readBusinessLogoDataUri(business.id, business.logoAttachmentId)).toBe(expected);
    } finally { await invalid.closeAsync(); }
    storage.storeAttachmentBytes.mockRejectedValueOnce(new Error('Disk is full'));
    await expect(updateBusiness(business.id, { name: 'Should roll back' }, undefined, replacement)).rejects.toThrow('Disk is full');
    expect((await listBusinesses()).find(row => row.id === business.id)).toMatchObject({
      name: 'Logo business', logoAttachmentId: business.logoAttachmentId,
    });
    expect(await readBusinessLogoDataUri(business.id, business.logoAttachmentId)).toBe(expected);
    await restoreBackup(snapshot);
    expect(await readBusinessLogoDataUri(business.id, business.logoAttachmentId)).toBe(expected);
    await updateBusiness(business.id, {}, undefined, replacement);
    const next = (await listBusinesses()).find(row => row.id === business.id);
    expect(next.logoAttachmentId).not.toBe(business.logoAttachmentId);
    expect(await readBusinessLogoDataUri(business.id, business.logoAttachmentId)).toBeNull();
    await updateBusiness(business.id, {}, undefined, null);
    expect((await listBusinesses()).find(row => row.id === business.id).logoAttachmentId).toBeNull();
    expect(await inReadTransaction(tx => tx.getFirstAsync('SELECT count(*) AS total FROM attachments WHERE archived_at IS NOT NULL'))).toEqual({ total: 2 });
  } finally {
    await db.detachAccountDatabase();
    require('@/stores/accountSessionStore').useAccountSessionStore.setState({ businesses: [] });
  }
});
