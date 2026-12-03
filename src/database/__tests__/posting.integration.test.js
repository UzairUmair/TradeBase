import { beforeAll, describe, expect, jest, test } from '@jest/globals';

// Exercise production services and migrations against real SQLite. Only the
// Expo transport is adapted; SQL, rollback, constraints and posting code are real.
jest.mock('expo-sqlite', () => {
  const { DatabaseSync } = jest.requireActual('node:sqlite');
  const native = new DatabaseSync(':memory:');
  const db = {
    execAsync: async (sql) => { native.exec(sql); },
    runAsync: async (sql, ...params) => native.prepare(sql).run(...params),
    getFirstAsync: async (sql, ...params) => native.prepare(sql).get(...params) ?? null,
    getAllAsync: async (sql, ...params) => native.prepare(sql).all(...params),
    closeAsync: async () => native.close(),
    withTransactionAsync: async (work) => {
      native.exec('BEGIN');
      try {
        await work();
        native.exec('COMMIT');
      } catch (error) {
        native.exec('ROLLBACK');
        throw error;
      }
    },
  };
  return { openDatabaseAsync: async () => db };
});
jest.mock('expo-crypto', () => ({ randomUUID: () => jest.requireActual('node:crypto').randomUUID() }));

const { createBusiness } = require('@/services/businessService');
const { recordOwnerContribution } = require('@/services/capitalService');
const { reverseJournal } = require('@/services/journalService');
const { getDatabase, inReadTransaction, inWriteTransaction } = require('@/database/client');
const { checkDatabaseIntegrity } = require('@/database/integrity');

describe('persistent accounting service integration', () => {
  let first;
  let second;
  let cashId;
  beforeAll(async () => {
    first = await createBusiness({ name: 'First business' });
    second = await createBusiness({ name: 'Second business' });
    cashId = await inReadTransaction(async (db) => (await db.getFirstAsync(
      'SELECT id FROM financial_accounts WHERE business_id=?', first.id,
    )).id);
  });

  test('business bootstrap persists defaults and operation/audit atomically', async () => {
    await inReadTransaction(async (db) => {
      expect((await db.getFirstAsync('SELECT COUNT(*) AS n FROM chart_of_accounts WHERE business_id=?', first.id)).n).toBe(27);
      expect((await db.getFirstAsync('SELECT COUNT(*) AS n FROM warehouses WHERE business_id=?', first.id)).n).toBe(1);
      expect((await db.getFirstAsync('SELECT state FROM operations WHERE business_id=?', first.id)).state).toBe('completed');
      expect((await db.getFirstAsync('SELECT COUNT(*) AS n FROM audit_logs WHERE business_id=?', first.id)).n).toBe(1);
    });
  });

  test('posts capital once under concurrent retries and reverses it exactly once', async () => {
    const input = { businessId: first.id, operationId: 'capital-one', financialAccountId: cashId, amountMinor: 100_000, transactionDate: '2026-12-01' };
    const [a, b] = await Promise.all([recordOwnerContribution(input), recordOwnerContribution(input)]);
    expect(a).toEqual(b);
    expect(a.entryNumber).toBe('JE-000001');
    const reversalInput = { businessId: first.id, operationId: 'reverse-one', journalId: a.id, transactionDate: '2026-12-02', reason: 'Correct mistaken contribution' };
    const reversed = await reverseJournal(reversalInput);
    expect(await reverseJournal(reversalInput)).toEqual(reversed);
    await expect(reverseJournal({ ...reversalInput, operationId: 'reverse-again' })).rejects.toThrow('already been reversed');
    await inReadTransaction(async (db) => {
      expect((await db.getFirstAsync('SELECT COUNT(*) AS n FROM journal_entries WHERE business_id=?', first.id)).n).toBe(2);
      const balances = await db.getAllAsync(
        `SELECT account_id,SUM(debit_minor-credit_minor) AS balance FROM journal_lines WHERE business_id=? GROUP BY account_id`, first.id,
      );
      expect(balances.every((row) => row.balance === 0)).toBe(true);
      expect((await db.getFirstAsync('SELECT next_number AS n FROM document_sequences WHERE business_id=? AND document_type=?', first.id, 'journal')).n).toBe(3);
      expect((await db.getFirstAsync('SELECT COUNT(*) AS n FROM operations WHERE id=?', 'reverse-again')).n).toBe(0);
      expect((await checkDatabaseIntegrity(db)).ok).toBe(true);
    });
  });

  test('cross-business account and invalid date roll back operation and sequence', async () => {
    await expect(recordOwnerContribution({ businessId: second.id, operationId: 'cross-party', financialAccountId: cashId, amountMinor: 100, transactionDate: '2026-12-01' })).rejects.toThrow('unavailable');
    await expect(recordOwnerContribution({ businessId: first.id, operationId: 'bad-date', financialAccountId: cashId, amountMinor: 100, transactionDate: '2026-02-30' })).rejects.toThrow('valid transaction date');
    await inReadTransaction(async (db) => {
      expect((await db.getFirstAsync('SELECT COUNT(*) AS n FROM operations WHERE id IN (?,?)', 'cross-party', 'bad-date')).n).toBe(0);
      expect((await db.getFirstAsync('SELECT next_number AS n FROM document_sequences WHERE business_id=? AND document_type=?', second.id, 'journal')).n).toBe(1);
    });
  });

  test('queued reads wait for a failed write and never expose its unfinished row', async () => {
    let entered;
    let release;
    const started = new Promise((resolve) => { entered = resolve; });
    const held = new Promise((resolve) => { release = resolve; });
    const write = inWriteTransaction(async (db) => {
      await db.runAsync("INSERT INTO app_settings (key,value_json,updated_at) VALUES ('unfinished','true','now')");
      entered();
      await held;
      throw new Error('Forced failure');
    });
    await started;
    const read = inReadTransaction((db) => db.getFirstAsync("SELECT key FROM app_settings WHERE key='unfinished'"));
    release();
    await expect(write).rejects.toThrow('Forced failure');
    expect(await read).toBeNull();
    expect(await getDatabase()).toBeTruthy();
  });
});
