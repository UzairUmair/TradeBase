import { afterAll, describe, expect, jest, test } from '@jest/globals';

jest.mock('expo-sqlite', () => {
  const { DatabaseSync } = jest.requireActual('node:sqlite');
  const fs = jest.requireActual('node:fs'); const path = jest.requireActual('node:path');
  const temp = jest.requireActual('node:os').tmpdir();
  const parent = fs.existsSync(path.join(temp, 'opencode')) ? path.join(temp, 'opencode') : temp;
  const directory = fs.mkdtempSync(path.join(parent, 'tradebase-periods-'));
  const file = path.join(directory, 'test.db'); let native = new DatabaseSync(file);
  const db = {
    execAsync: async sql => native.exec(sql),
    runAsync: async (sql, ...params) => native.prepare(sql).run(...params),
    getFirstAsync: async (sql, ...params) => native.prepare(sql).get(...params) ?? null,
    getAllAsync: async (sql, ...params) => native.prepare(sql).all(...params),
    closeAsync: async () => native.close(),
    withTransactionAsync: async work => {
      native.exec('BEGIN');
      try { await work(); native.exec('COMMIT'); } catch (error) { native.exec('ROLLBACK'); throw error; }
    },
  };
  return { openDatabaseAsync: async () => db,
    __reopenForTest: () => { native.close(); native = new DatabaseSync(file); native.exec('PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL;'); },
    __cleanupForTest: () => { native.close(); fs.rmSync(directory, { recursive: true }); },
  };
});
jest.mock('expo-crypto', () => ({ randomUUID: () => jest.requireActual('node:crypto').randomUUID(), CryptoDigestAlgorithm: { SHA256: 'sha256' }, digestStringAsync: async (_, text) => jest.requireActual('node:crypto').createHash('sha256').update(text).digest('hex') }));

const { createBusiness } = require('@/services/businessService');
const { inReadTransaction, inWriteTransaction, CURRENT_SCHEMA_VERSION } = require('@/database/client');
const { closeAccountingPeriod, reopenAccountingPeriod, listAccountingPeriods, periodConfirmation } = require('@/services/accountingPeriodService');
const { recordOwnerContribution } = require('@/services/capitalService');
const { reverseJournal } = require('@/services/journalService');
const { postExpense } = require('@/services/expenseService');
let seq = 0;
const operationId = () => `period-test-${++seq}`;
async function scenario() {
  const businessId = (await createBusiness({ name: `Period ${++seq}` })).id;
  const cashId = await inReadTransaction(async tx => (await tx.getFirstAsync('SELECT id FROM financial_accounts WHERE business_id=? AND is_default=1', businessId)).id);
  return { businessId, cashId };
}
function closeInput(s, startDate = '2026-12-01', endDate = '2026-12-31') {
  return { businessId: s.businessId, operationId: operationId(), startDate, endDate, authorityName: 'Local owner', reason: 'Accounts reconciled', confirmation: periodConfirmation('close', startDate, endDate) };
}
function reopenInput(s, p) {
  return { businessId: s.businessId, operationId: operationId(), periodId: p.id, authorityName: 'Authorized bookkeeper', reason: 'Correct missing source receipt', confirmation: periodConfirmation('reopen', p.startDate, p.endDate) };
}
const contribution = (s, transactionDate = '2026-12-15') => ({ businessId: s.businessId, operationId: operationId(), transactionDate, financialAccountId: s.cashId, amountMinor: 1000 });

describe('enforced accounting periods on actual SQLite and production queue', () => {
  afterAll(() => require('expo-sqlite').__cleanupForTest());
  test('schema 4 preserves existing journals; boundaries are inclusive, gaps and other businesses remain open', async () => {
    const s = await scenario(); const other = await scenario();
    expect(await inReadTransaction(tx => tx.getFirstAsync('SELECT MAX(version) AS version FROM schema_migrations'))).toEqual({ version: CURRENT_SCHEMA_VERSION });
    expect(await inReadTransaction(tx => tx.getFirstAsync('SELECT name FROM schema_migrations WHERE version=4'))).toEqual({ name: 'enforced_accounting_period_locks' });
    const before = await recordOwnerContribution(contribution(s));
    const input = closeInput(s); const period = await closeAccountingPeriod(input);
    expect(await closeAccountingPeriod(input)).toEqual(period);
    for (const date of ['2026-12-01', '2026-12-15', '2026-12-31']) await expect(recordOwnerContribution(contribution(s, date))).rejects.toThrow('closed');
    await recordOwnerContribution(contribution(s, '2026-11-30'));
    await recordOwnerContribution(contribution(s, '2027-01-01'));
    await recordOwnerContribution(contribution(other));
    expect(await inReadTransaction(tx => tx.getFirstAsync('SELECT state FROM journal_entries WHERE id=?', before.id))).toEqual({ state: 'posted' });
    await expect(closeAccountingPeriod(closeInput(s, '2026-12-31', '2027-01-31'))).rejects.toThrow('overlap');
    await closeAccountingPeriod(closeInput(s, '2027-01-01', '2027-01-31'));
  });
  test('completed posting and close/reopen retries return original results after lock changes and database reopen', async () => {
    const s = await scenario(); const input = contribution(s); const result = await recordOwnerContribution(input);
    const close = closeInput(s); const period = await closeAccountingPeriod(close);
    expect(await recordOwnerContribution(input)).toEqual(result);
    const reopen = reopenInput(s, period); const reopened = await reopenAccountingPeriod(reopen);
    expect(await closeAccountingPeriod(close)).toEqual(period);
    await closeAccountingPeriod(closeInput(s));
    require('expo-sqlite').__reopenForTest();
    expect(await recordOwnerContribution(input)).toEqual(result);
    expect(await reopenAccountingPeriod(reopen)).toEqual(reopened);
    expect((await listAccountingPeriods(s.businessId))[0].status).toBe('closed');
    const audit = await inReadTransaction(tx => tx.getAllAsync("SELECT action,summary_json AS summary FROM audit_logs WHERE business_id=? AND entity_type='accounting_period' ORDER BY rowid", s.businessId));
    expect(audit.map(a => a.action)).toEqual(['period.closed', 'period.reopened', 'period.closed']);
    expect(JSON.parse(audit[1].summary)).toMatchObject({ authorityName: reopen.authorityName, reason: reopen.reason, authority: 'local_owner_or_bookkeeper' });
  });
  test('local authority, exact confirmation, real dates, and business scope are required', async () => {
    const s = await scenario();
    for (const extra of [{ authorityName: ' ' }, { reason: '' }, { confirmation: 'CLOSE' }, { startDate: '2026-02-30' }, { endDate: '2026-11-30' }]) await expect(closeAccountingPeriod({ ...closeInput(s), ...extra })).rejects.toThrow();
    expect(await listAccountingPeriods(s.businessId)).toEqual([]);
    const period = await closeAccountingPeriod(closeInput(s));
    await expect(reopenAccountingPeriod({ ...reopenInput(s, period), businessId: (await scenario()).businessId })).rejects.toThrow('unavailable');
    await expect(reopenAccountingPeriod({ ...reopenInput(s, period), reason: ' ' })).rejects.toThrow('Explain');
    await expect(reopenAccountingPeriod({ ...reopenInput(s, period), confirmation: 'REOPEN' })).rejects.toThrow('exact');
    await reopenAccountingPeriod(reopenInput(s, period));
    await recordOwnerContribution(contribution(s));
  });
  test('every posting service rejects new locked operations before effects, including raw entry paths', async () => {
    const s = await scenario(); await closeAccountingPeriod(closeInput(s));
    const services = [
      ['invoiceService', 'postInvoice', {}], ['purchaseService', 'postPurchase', { items: [{ catalogItemId: 'unused', quantityMilli: 1000, unitCostMinor: 10 }] }],
      ['paymentService', 'postPayment', {}], ['paymentService', 'allocatePayment', { paymentId: 'unused' }],
      ['expenseService', 'postExpense', {}], ['refundService', 'postRefund', {}],
      ['salesReturnService', 'postSalesReturn', {}], ['purchaseReturnService', 'postPurchaseReturn', {}],
      ['stockService', 'postStockChange', { note: 'Stock source', mode: 'adjust', quantityMilli: 1000 }], ['openingBalanceService', 'postOpeningBalance', { reason: 'Opening source' }],
      ['openingSettlementService', 'settleOpeningBalance', { reason: 'Settlement source' }],
      ['correctionService', 'correctTransaction', { originalType: 'expense', originalId: 'unused', reason: 'Correct source' }],
      ['accountService', 'postAccountTransfer', {}], ['accountService', 'postOwnerAdjustment', {}],
    ];
    for (const [module, method, extra] of services) {
      const input = { ...contribution(s), ...extra };
      await expect(require(`@/services/${module}`)[method](input)).rejects.toThrow('closed');
      expect(await inReadTransaction(tx => tx.getFirstAsync('SELECT id FROM operations WHERE id=?', input.operationId))).toBeNull();
    }
    await expect(reverseJournal({ ...contribution(s), journalId: 'unused', reason: 'Reverse mistaken journal' })).rejects.toThrow('closed');
    await inWriteTransaction(async tx => {
      await expect(tx.runAsync("INSERT INTO journal_entries (id,business_id,operation_id,entry_number,transaction_date,description,source_type,source_id,state,currency_code,created_at) VALUES ('raw',?,'raw','raw','2026-12-15','','raw','raw','draft','PKR','now')", s.businessId)).rejects.toThrow('closed');
      await expect(tx.runAsync("INSERT INTO stock_movements (id,business_id,catalog_item_id,warehouse_id,operation_id,movement_type,quantity_delta_milli,value_delta_minor,source_type,source_id,transaction_date,created_at) VALUES ('raw',?,'unused','unused','raw','opening',1,1,'raw','raw','2026-12-15','now')", s.businessId)).rejects.toThrow('closed');
    });
  });
  test('queued close/post ordering is deterministic and failure rolls back lock, audit and operation', async () => {
    const s = await scenario();
    const posting = contribution(s);
    const [posted, period] = await Promise.all([recordOwnerContribution(posting), closeAccountingPeriod(closeInput(s))]);
    expect(posted.id).toBeTruthy(); expect(period.status).toBe('closed');
    const other = await scenario();
    const closeFirst = closeAccountingPeriod(closeInput(other));
    const postSecond = postExpense({ ...contribution(other), title: 'Locked expense' });
    await closeFirst; await expect(postSecond).rejects.toThrow('closed');
    const fresh = await scenario(); const input = closeInput(fresh);
    await inWriteTransaction(tx => tx.execAsync("CREATE TRIGGER injected_period_failure BEFORE INSERT ON audit_logs WHEN NEW.action='period.closed' BEGIN SELECT RAISE(ABORT,'injected period failure'); END;"));
    try { await expect(closeAccountingPeriod(input)).rejects.toThrow('injected period failure'); }
    finally { await inWriteTransaction(tx => tx.execAsync('DROP TRIGGER injected_period_failure')); }
    expect(await listAccountingPeriods(fresh.businessId)).toEqual([]);
    expect(await inReadTransaction(tx => tx.getFirstAsync('SELECT id FROM operations WHERE id=?', input.operationId))).toBeNull();
    await recordOwnerContribution(contribution(fresh));
    await closeAccountingPeriod(input);
  });
  test('reopen audit failure preserves the lock and can retry the same operation', async () => {
    const s = await scenario(); const p = await closeAccountingPeriod(closeInput(s)); const input = reopenInput(s, p);
    await inWriteTransaction(tx => tx.execAsync("CREATE TRIGGER injected_reopen_failure BEFORE INSERT ON audit_logs WHEN NEW.action='period.reopened' BEGIN SELECT RAISE(ABORT,'injected reopen failure'); END;"));
    try { await expect(reopenAccountingPeriod(input)).rejects.toThrow('injected reopen failure'); }
    finally { await inWriteTransaction(tx => tx.execAsync('DROP TRIGGER injected_reopen_failure')); }
    expect((await listAccountingPeriods(s.businessId))[0].status).toBe('closed');
    await expect(recordOwnerContribution(contribution(s))).rejects.toThrow('closed');
    await reopenAccountingPeriod(input);
    await recordOwnerContribution(contribution(s));
  });
  test('unresolved draft journals prevent closing without leaving an operation or lock', async () => {
    const s = await scenario(); const input = closeInput(s);
    await inWriteTransaction(async tx => {
      await tx.runAsync("INSERT INTO operations (id,business_id,operation_type,state,created_at) VALUES (?,?,'test.draft','started','now')", `draft:${s.businessId}`, s.businessId);
      await tx.runAsync("INSERT INTO journal_entries (id,business_id,operation_id,entry_number,transaction_date,description,source_type,source_id,state,currency_code,created_at) VALUES (?,?,?,'DRAFT','2026-12-15','','test','test','draft','PKR','now')", `journal:${s.businessId}`, s.businessId, `draft:${s.businessId}`);
    });
    await expect(closeAccountingPeriod(input)).rejects.toThrow('draft journal');
    expect(await listAccountingPeriods(s.businessId)).toEqual([]);
    expect(await inReadTransaction(tx => tx.getFirstAsync('SELECT id FROM operations WHERE id=?', input.operationId))).toBeNull();
    await inWriteTransaction(tx => tx.runAsync('DELETE FROM journal_entries WHERE id=?', `journal:${s.businessId}`));
    await closeAccountingPeriod(input);
  });
});
