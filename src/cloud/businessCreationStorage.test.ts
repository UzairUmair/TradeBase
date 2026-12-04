/// <reference types="jest" />
import { businessCreationStorage } from './businessCreationStorage';
import { BusinessCreationService } from './businessCreation';
import { inReadTransaction } from '@/database/client';

// Exercise the production adapter, existing queue and schema against a disk DB.
// Only Expo's native transport is replaced; reopen keeps the same database file.
jest.mock('expo-sqlite', () => {
  const { DatabaseSync } = jest.requireActual('node:sqlite');
  const fs = jest.requireActual('node:fs');
  const path = jest.requireActual('node:path');
  const temp = jest.requireActual('node:os').tmpdir();
  const preferred = path.join(temp, 'opencode');
  const directory = fs.mkdtempSync(path.join(fs.existsSync(preferred) ? preferred : temp, 'cloud-operation-'));
  const file = path.join(directory, 'test.db');
  let native = new DatabaseSync(file);
  const db = {
    execAsync: async (sql: string) => native.exec(sql),
    runAsync: async (sql: string, ...params: unknown[]) => native.prepare(sql).run(...params),
    getFirstAsync: async (sql: string, ...params: unknown[]) => native.prepare(sql).get(...params) ?? null,
    closeAsync: async () => native.close(),
    withTransactionAsync: async (work: () => Promise<void>) => {
      native.exec('BEGIN');
      try { await work(); native.exec('COMMIT'); }
      catch (error) { native.exec('ROLLBACK'); throw error; }
    },
  };
  return {
    openDatabaseAsync: async () => db,
    __reopen: () => { native.close(); native = new DatabaseSync(file); },
    __cleanup: () => { native.close(); fs.rmSync(file); fs.rmdirSync(directory); },
  };
});

afterAll(() => jest.requireMock('expo-sqlite').__cleanup());

test('real SQLite retains pending payload and confirmed ID after connection reopen without financial rows', async () => {
  const scope = { url: 'https://isolated.supabase.co', userId: 'synthetic-actor', revision: 1 };
  const id = '12345678-1234-4234-8234-123456789abc';
  const auth = {
    captureAccount: () => scope,
    assertAccount: jest.fn(),
    createSyntheticBusiness: jest.fn(async () => id).mockRejectedValueOnce(new Error('response lost')),
  };
  const first = new BusinessCreationService(auth, businessCreationStorage, () => id);
  await expect(first.create('Synthetic only', 'PKR')).rejects.toThrow('response lost');
  jest.requireMock('expo-sqlite').__reopen();
  const restarted = new BusinessCreationService(auth, businessCreationStorage, () => { throw new Error('must reuse persisted ID'); });
  expect(await restarted.load()).toMatchObject({ operationId: id, status: 'pending', name: 'Synthetic only', userId: scope.userId, url: scope.url });
  await restarted.create('Synthetic only', 'PKR');
  jest.requireMock('expo-sqlite').__reopen();
  expect(await restarted.load()).toMatchObject({ operationId: id, status: 'confirmed', businessId: id });
  await inReadTransaction(async db => {
    expect(await db.getFirstAsync('SELECT COUNT(*) AS count FROM businesses')).toMatchObject({ count: 0 });
    expect(await db.getFirstAsync('SELECT COUNT(*) AS count FROM app_settings WHERE business_id IS NULL AND key LIKE ?', 'cloud_business_creation.v1:%')).toMatchObject({ count: 1 });
  });
});
