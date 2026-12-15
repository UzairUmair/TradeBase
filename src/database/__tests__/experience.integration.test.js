import { afterAll, expect, jest, test } from '@jest/globals';

jest.mock('expo-sqlite', () => {
  const { DatabaseSync } = jest.requireActual('node:sqlite');
  const native = new DatabaseSync(':memory:');
  const db = {
    execAsync: async sql => native.exec(sql),
    runAsync: async (sql, ...params) => native.prepare(sql).run(...params),
    getFirstAsync: async (sql, ...params) => native.prepare(sql).get(...params) ?? null,
    getAllAsync: async (sql, ...params) => native.prepare(sql).all(...params),
    withTransactionAsync: async work => { native.exec('BEGIN'); try { await work(); native.exec('COMMIT'); } catch (error) { native.exec('ROLLBACK'); throw error; } },
  };
  return { openDatabaseAsync: async () => db, __cleanupForTest: () => native.close() };
});
jest.mock('expo-crypto', () => ({ randomUUID: () => jest.requireActual('node:crypto').randomUUID(), CryptoDigestAlgorithm: { SHA256: 'sha256' }, digestStringAsync: async (_, text) => jest.requireActual('node:crypto').createHash('sha256').update(text).digest('hex') }));

const { createBusiness } = require('@/services/businessService');
const { inReadTransaction } = require('@/database/client');
const { loadExperience, saveExperience } = require('@/services/experienceService');
const { useExperienceStore } = require('@/stores/experienceStore');
afterAll(() => require('expo-sqlite').__cleanupForTest());

test('simple defaults persist, mode and hint switches preserve every business and journal row', async () => {
  await createBusiness({ name: 'UX synthetic business' });
  expect(await loadExperience()).toEqual({ experience: 'simple', dismissedHints: [] });
  const records = () => inReadTransaction(async db => ({
    businesses: await db.getAllAsync('SELECT * FROM businesses ORDER BY id'),
    accounts: await db.getAllAsync('SELECT * FROM chart_of_accounts ORDER BY id'),
    journal: await db.getAllAsync('SELECT * FROM journal_entries ORDER BY id'),
  }));
  const before = await records();
  await useExperienceStore.getState().setExperience('advanced');
  await useExperienceStore.getState().dismissHint('setup:synthetic');
  useExperienceStore.setState({ experience: 'simple', dismissedHints: [] });
  await useExperienceStore.getState().hydrate();
  expect(useExperienceStore.getState()).toMatchObject({ experience: 'advanced', dismissedHints: ['setup:synthetic'] });
  await Promise.all([useExperienceStore.getState().setExperience('advanced'), useExperienceStore.getState().setExperience('simple')]);
  expect((await loadExperience()).experience).toBe('simple');
  expect(await records()).toEqual(before);
});

test('invalid preferences cannot overwrite a saved experience', async () => {
  const before = await loadExperience();
  await expect(saveExperience({ experience: 'owner', dismissedHints: [] })).rejects.toThrow();
  expect(await loadExperience()).toEqual(before);
});
