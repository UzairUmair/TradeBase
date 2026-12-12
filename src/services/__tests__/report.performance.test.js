import { afterAll, expect, jest, test } from '@jest/globals';

// Exercise production SQL and migrations with Node SQLite, without native transport.
jest.mock('@/database/client', () => {
  const { DatabaseSync } = jest.requireActual('node:sqlite');
  const native = new DatabaseSync(':memory:');
  const statements = [];
  const db = {
    getFirstAsync: async (sql, ...params) => native.prepare(sql).get(...params) ?? null,
    getAllAsync: async (sql, ...params) => {
      statements.push({ sql, params });
      return native.prepare(sql).all(...params);
    },
  };
  return { inReadTransaction: async work => work(db), __native: native, __statements: statements };
});
jest.mock('expo-crypto', () => ({ randomUUID: () => jest.requireActual('node:crypto').randomUUID(), CryptoDigestAlgorithm: { SHA256: 'sha256' }, digestStringAsync: async (_, text) => jest.requireActual('node:crypto').createHash('sha256').update(text).digest('hex') }));

const { performance } = require('node:perf_hooks');
const { migrations } = require('@/database/migrations');
const { __native: db, __statements: statements } = require('@/database/client');
const { getFinancialReport } = require('@/services/reportService');

const legacyQuery = `SELECT a.id,a.system_key AS key,a.name,a.account_type AS type,COALESCE(SUM(l.debit_minor),0) AS debitMinor,COALESCE(SUM(l.credit_minor),0) AS creditMinor FROM chart_of_accounts a LEFT JOIN (journal_lines l JOIN journal_entries j ON j.business_id=l.business_id AND j.id=l.journal_entry_id AND j.state='posted' AND j.transaction_date BETWEEN ? AND ?) ON l.business_id=a.business_id AND l.account_id=a.id WHERE a.business_id=? GROUP BY a.id ORDER BY a.code`;
const stamp = '2026-01-01T00:00:00.000Z';

function seed(businessId, entries) {
  db.prepare('INSERT INTO businesses(id,name,created_at,updated_at) VALUES(?,?,?,?)').run(businessId, businessId, stamp, stamp);
  for (const [code, key, type] of [['100', 'cash', 'asset'], ['200', 'capital', 'equity'], ['300', 'sales', 'income'], ['400', 'expense', 'expense'], ['500', 'unused', 'liability']]) {
    db.prepare('INSERT INTO chart_of_accounts(id,business_id,code,name,account_type,normal_side,system_key) VALUES(?,?,?,?,?,?,?)').run(`${businessId}-${key}`, businessId, code, key, type, type === 'asset' || type === 'expense' ? 'debit' : 'credit', key);
  }
  db.prepare("INSERT INTO financial_accounts(id,business_id,name,account_type,currency_code,ledger_account_id,created_at,updated_at) VALUES(?,?,?,'cash','PKR',?,?,?)").run(`${businessId}-financial`, businessId, 'Cash', `${businessId}-cash`, stamp, stamp);
  const operation = db.prepare("INSERT INTO operations(id,business_id,operation_type,state,created_at) VALUES(?,?,'benchmark','completed',?)");
  const journal = db.prepare("INSERT INTO journal_entries(id,business_id,operation_id,entry_number,transaction_date,description,source_type,source_id,state,currency_code,created_at,posted_at) VALUES(?,?,?,?,?,'Fixture','benchmark',?,?,'PKR',?,?)");
  const line = db.prepare('INSERT INTO journal_lines(id,business_id,journal_entry_id,account_id,debit_minor,credit_minor) VALUES(?,?,?,?,?,?)');
  for (let i = 0; i < entries; i++) {
    const id = `${businessId}-journal-${i}`;
    const date = ['2025-12-31', '2026-01-01', '2026-02-01', '2026-12-31', '2027-01-01'][i % 5];
    operation.run(id, businessId, stamp);
    journal.run(id, businessId, id, `J-${i}`, date, id, 'draft', stamp, null);
    const state = i % 17 === 0 ? 'draft' : 'posted';
    const amount = i + 1;
    // Multiple lines per entry and tied timestamps exercise ledger rowid ordering.
    for (let n = 0; n < 3; n++) {
      line.run(`${id}-debit-${n}`, businessId, id, `${businessId}-cash`, amount, 0);
      line.run(`${id}-credit-${n}`, businessId, id, `${businessId}-${i % 2 ? 'sales' : 'capital'}`, 0, amount);
    }
    if (state !== 'draft') db.prepare('UPDATE journal_entries SET state=?,posted_at=? WHERE id=?').run(state, stamp, id);
  }
}

afterAll(() => db.close());

test('business-scoped report aggregates preserve balances and ledger order at a multi-business history size', async () => {
  db.exec('PRAGMA foreign_keys=ON');
  for (const migration of migrations) db.exec(migration.sql);
  db.exec('BEGIN');
  seed('selected', 1000);
  seed('unrelated', 1000);
  db.exec('COMMIT');
  const params = ['0001-01-01', '2026-12-31', 'selected'];
  const baselinePlan = db.prepare(`EXPLAIN QUERY PLAN ${legacyQuery}`).all(...params);
  const started = performance.now();
  const baseline = db.prepare(legacyQuery).all(...params);
  const baselineMs = performance.now() - started;
  const reportStarted = performance.now();
  const report = await getFinancialReport('selected', '2026-02-01', '2026-12-31');
  const reportMs = performance.now() - reportStarted;
  const balances = rows => rows.map(row => ({ ...row, balanceMinor: row.debitMinor - row.creditMinor }));
  expect(report.trialBalance).toEqual(balances(baseline));
  expect(report.period).toEqual(balances(db.prepare(legacyQuery).all('2026-02-01', '2026-12-31', 'selected')));
  expect(report.trialBalance.find(row => row.key === 'unused')).toMatchObject({ debitMinor: 0, creditMinor: 0 });
  expect(report.debitMinor).toBe(report.creditMinor);
  expect(report.assetsMinor).toBe(report.liabilitiesMinor + report.equityMinor);
  const expectedLedger = db.prepare(`SELECT l.id FROM journal_lines l JOIN journal_entries j ON j.business_id=l.business_id AND j.id=l.journal_entry_id WHERE l.business_id=? AND j.state='posted' AND j.transaction_date BETWEEN ? AND ? ORDER BY j.transaction_date,j.created_at,j.rowid,l.rowid`).all('selected', '2026-02-01', '2026-12-31');
  expect(report.ledger.map(row => row.id)).toEqual(expectedLedger.map(row => row.id));
  expect(report.ledger.every(row => row.id.startsWith('selected-'))).toBe(true);
  const balanceStatement = statements.find(statement => statement.sql.includes('AS debitMinor') && statement.sql.includes('GROUP BY'));
  const optimizedPlan = db.prepare(`EXPLAIN QUERY PLAN ${balanceStatement.sql}`).all(...balanceStatement.params);
  // Guard the query shape as well as output: journal lines must be reached by
  // a business-prefixed index rather than a workspace-wide materialized scan.
  expect(optimizedPlan.some(row => /SEARCH l USING .*\(business_id=\?/.test(row.detail))).toBe(true);
  expect(optimizedPlan.some(row => /SCAN l\b/.test(row.detail))).toBe(false);
  expect(optimizedPlan.some(row => /SCAN j\b/.test(row.detail))).toBe(false);
  const samples = [];
  for (let i = 0; i < 5; i++) {
    const sampleStarted = performance.now();
    const repeated = await getFinancialReport('selected', '2026-02-01', '2026-12-31');
    samples.push(performance.now() - sampleStarted);
    expect(repeated).toEqual(report);
  }
  console.log(JSON.stringify({ sqlite: db.prepare('SELECT sqlite_version() AS version').get(), journalEntries: 2000, journalLines: 12000, baselineMs, reportMs, repeatReportMs: samples, baselinePlan, optimizedPlan }, null, 2));
}, 180_000);
