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
  return {
    openDatabaseAsync: async () => current,
    deserializeDatabaseAsync: async bytes => {
      const file = path.join(directory, `candidate-${++sequence}.db`);
      fs.writeFileSync(file, bytes); return adapter(file);
    },
    backupDatabaseAsync: async ({ sourceDatabase, destDatabase }) => {
      await destDatabase.closeAsync();
      try { await backup(sourceDatabase.native, destDatabase.file); } finally { destDatabase.reopen(); }
    },
    __cleanupForTest: () => { for (const db of adapters) if (db.native.isOpen) db.native.close(); fs.rmSync(directory, { recursive: true }); },
  };
});
jest.mock('expo-crypto', () => ({ randomUUID: () => jest.requireActual('node:crypto').randomUUID() }));

const { createBusiness, listBusinesses } = require('@/services/businessService');
const { createBackup, previewBackup, restoreBackup, recordBackupEvent, backupHistory } = require('@/services/backupService');
const { recordOwnerContribution } = require('@/services/capitalService');
const { getFinancialReport } = require('@/services/reportService');
const { inReadTransaction } = require('@/database/client');
afterAll(() => require('expo-sqlite').__cleanupForTest());

test('workspace snapshot restores committed accounting and removes only changes after the snapshot', async () => {
  const business = await createBusiness({ name: 'Backup accounting' });
  const account = await inReadTransaction(db => db.getFirstAsync('SELECT id FROM financial_accounts WHERE business_id=?', business.id));
  const input = { businessId: business.id, financialAccountId: account.id, operationId: 'backup-capital', amountMinor: 12345, transactionDate: '2026-12-04' };
  const capital = await recordOwnerContribution(input);
  await recordBackupEvent('export_requested', 'earlier.db');
  const before = await getFinancialReport(business.id, '2026-12-01', '2026-12-31');
  const bytes = await createBackup();
  expect((await previewBackup(bytes)).businesses).toEqual([{ id: business.id, name: business.name }]);
  await createBusiness({ name: 'After snapshot' });
  expect(await listBusinesses()).toHaveLength(2);
  await restoreBackup(bytes);
  expect(await listBusinesses()).toHaveLength(1);
  expect(await getFinancialReport(business.id, '2026-12-01', '2026-12-31')).toEqual(before);
  expect(await recordOwnerContribution(input)).toEqual(capital);
  expect((await backupHistory())[0].name).toBe('earlier.db');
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
