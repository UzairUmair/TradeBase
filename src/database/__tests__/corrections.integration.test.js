import { afterAll, describe, expect, jest, test } from '@jest/globals';

// The production SQLite SQL and transaction queue run unchanged. Only Expo's
// native transport and UUID provider are replaced with their Node equivalents.
jest.mock('expo-sqlite', () => {
  const { DatabaseSync } = jest.requireActual('node:sqlite');
  const fs = jest.requireActual('node:fs'); const path = jest.requireActual('node:path');
  const temp = jest.requireActual('node:os').tmpdir();
  const parent = fs.existsSync(path.join(temp, 'opencode')) ? path.join(temp, 'opencode') : temp;
  const directory = fs.mkdtempSync(path.join(parent, 'tradebase-corrections-'));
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
const { createOrUpdateCatalogItem, createOrUpdateParty } = require('@/services/masterDataService');
const { inReadTransaction, inWriteTransaction } = require('@/database/client');
const { postPurchase } = require('@/services/purchaseService');
const { postInvoice } = require('@/services/invoiceService');
const { postExpense } = require('@/services/expenseService');
const { postPayment, allocatePayment } = require('@/services/paymentService');
const { postSalesReturn } = require('@/services/salesReturnService');
const { postRefund } = require('@/services/refundService');
const { createFinancialAccount, postAccountTransfer, postOwnerAdjustment } = require('@/services/accountService');
const { recordOwnerContribution } = require('@/services/capitalService');
const { reverseJournal } = require('@/services/journalService');
const { correctTransaction } = require('@/services/correctionService');
const { getFinancialReport } = require('@/services/reportService');
const { loadDataset } = require('@/repositories/localDatasetRepository');
const { postOpeningBalance } = require('@/services/openingBalanceService');
const { settleOpeningBalance, listOpeningSettlements, consumeOpeningAdvance } = require('@/services/openingSettlementService');
const select = require('@/mock/selectors');

let sequence = 0;
function context(s) { return { businessId: s.businessId, operationId: `correction-test-${++sequence}`, transactionDate: '2026-12-01' }; }
async function scenario() {
  const business = await createBusiness({ name: `Correction ${++sequence}` });
  const businessId = business.id;
  const customerId = await createOrUpdateParty(businessId, 'customer', { name: 'Customer' });
  const supplierId = await createOrUpdateParty(businessId, 'supplier', { name: 'Supplier' });
  const { unitId, cashId } = await inReadTransaction(async tx => ({
    unitId: (await tx.getFirstAsync('SELECT id FROM units WHERE business_id=? LIMIT 1', businessId)).id,
    cashId: (await tx.getFirstAsync('SELECT id FROM financial_accounts WHERE business_id=? AND is_default=1', businessId)).id,
  }));
  const productId = await createOrUpdateCatalogItem(businessId, { name: 'Product', itemType: 'product', unitId, tracksInventory: true });
  return { business, businessId, customerId, supplierId, productId, cashId };
}
async function purchase(s) { return postPurchase({ ...context(s), supplierId: s.supplierId, items: [{ catalogItemId: s.productId, quantityMilli: 10000, unitCostMinor: 100 }] }); }
async function invoice(s, extra = {}) { return postInvoice({ ...context(s), customerId: s.customerId, items: [{ catalogItemId: s.productId, quantityMilli: 2000, unitPriceMinor: 250 }], ...extra }); }
function correction(s, originalType, originalId, extra = {}) { return { ...context(s), originalType, originalId, reason: 'Correct mistaken entry', ...extra }; }
async function report(s) { return getFinancialReport(s.businessId, '2026-12-01', '2026-12-31'); }
async function state(table, id) { return inReadTransaction(tx => tx.getFirstAsync(`SELECT state FROM ${table} WHERE id=?`, id)); }
async function assertIntegrity(s) {
  const { checkDatabaseIntegrity } = require('@/database/integrity');
  const health = await inReadTransaction(checkDatabaseIntegrity);
  expect(health).toMatchObject({ sqlite: 'ok', foreignKeyViolations: 0, unbalancedJournals: 0, stockBalanceMismatches: 0 });
  expect(health.issues.filter(issue => issue.businessId === s.businessId)).toEqual([]);
}

describe('business transaction corrections on production SQLite', () => {
  afterAll(() => require('expo-sqlite').__cleanupForTest());
  test.each(['customer', 'supplier'])('%s opening advance applies partially, across multiple documents, and reverses without cash or extra revenue', async partyType => {
    const s = await scenario(); const customer = partyType === 'customer';
    const partyId = customer ? s.customerId : s.supplierId;
    const opening = await postOpeningBalance({ ...context(s), entityType: partyType, entityId: partyId, amountMinor: customer ? -1000 : -2000, reason: 'Historical advance' });
    if (customer) await purchase(s);
    const first = customer ? await invoice(s) : await purchase(s);
    const second = customer ? await invoice(s) : await purchase(s);
    const before = await report(s);
    const input = { ...context(s), paymentId: opening.id, allocations: [{ documentId: first.id, amountMinor: 200 }] };
    const partial = await allocatePayment(input);
    await assertIntegrity(s);
    expect(await allocatePayment(input)).toEqual(partial);
    require('expo-sqlite').__reopenForTest(); expect(await allocatePayment(input)).toEqual(partial);
    let d = await loadDataset(s.business);
    expect(d.payments.find(p => p.id === partial.id)).toMatchObject({ kind: 'opening_advance_application', amount: 2, status: 'completed' });
    const summary = customer ? select.customerSummary(d, partyId) : select.supplierSummary(d, partyId);
    expect(summary).toMatchObject({ advanceCredit: customer ? 8 : 18, totalPaid: 0, outstanding: customer ? 8 : 18 });
    expect((await listOpeningSettlements(s.businessId)).find(r => r.id === opening.id).remainingMinor).toBe(customer ? 800 : 1800);
    const amounts = customer ? [300, 500] : [800, 1000];
    const full = await allocatePayment({ ...context(s), paymentId: opening.id, allocations: [{ documentId: first.id, amountMinor: amounts[0] }, { documentId: second.id, amountMinor: amounts[1] }] });
    await assertIntegrity(s);
    d = await loadDataset(s.business);
    expect((await listOpeningSettlements(s.businessId)).find(r => r.id === opening.id).remainingMinor).toBe(0);
    expect(customer ? select.invoiceBalance(d, d.invoices.find(i => i.id === first.id)) : select.purchaseBalance(d, d.purchases.find(p => p.id === first.id))).toBe(0);
    expect(customer ? select.invoiceBalance(d, d.invoices.find(i => i.id === second.id)) : select.purchaseBalance(d, d.purchases.find(p => p.id === second.id))).toBe(0);
    expect((await report(s))).toMatchObject({ revenueMinor: before.revenueMinor, closingCashMinor: before.closingCashMinor, profitMinor: before.profitMinor });
    expect(select.periodMetrics(d, { from: '2026-12-01', to: '2026-12-31' })).toMatchObject({ cashReceived: 0, cashPaid: 0 });
    expect(select.salesByPaymentMethod(d, { from: '2026-12-01', to: '2026-12-31' })).toEqual([]);
    await expect(allocatePayment({ ...context(s), paymentId: partial.id, allocations: [{ documentId: first.id, amountMinor: 1 }] })).rejects.toThrow('already fully allocated');
    await correctTransaction(correction(s, 'payment', full.id));
    await assertIntegrity(s);
    d = await loadDataset(s.business);
    expect(customer ? select.customerSummary(d, partyId) : select.supplierSummary(d, partyId)).toMatchObject({ advanceCredit: customer ? 8 : 18, outstanding: customer ? 8 : 18, totalPaid: 0 });
    await inReadTransaction(async tx => {
      const cashLines = await tx.getFirstAsync(`SELECT COUNT(*) AS n FROM journal_lines l JOIN financial_accounts f ON f.business_id=l.business_id AND f.ledger_account_id=l.account_id WHERE l.journal_entry_id IN (?,?)`, partial.journalId, full.journalId);
      expect(cashLines.n).toBe(0);
      expect((await tx.getFirstAsync('PRAGMA foreign_key_check'))).toBeNull();
      expect((await tx.getFirstAsync('SELECT SUM(debit_minor-credit_minor) AS net FROM journal_lines WHERE business_id=?', s.businessId)).net).toBe(0);
    });
  });
  test.each(['customer', 'supplier'])('%s opening credit supports partial and full refunds with no sales and prevents duplicate or excessive use', async partyType => {
    const s = await scenario(); const customer = partyType === 'customer'; const partyId = customer ? s.customerId : s.supplierId;
    const opening = await postOpeningBalance({ ...context(s), entityType: partyType, entityId: partyId, amountMinor: -1000, reason: 'Historical advance' });
    if (customer) await recordOwnerContribution({ ...context(s), financialAccountId: s.cashId, amountMinor: 1000 });
    const input = { ...context(s), openingBalanceId: opening.id, financialAccountId: s.cashId, amountMinor: 400, reason: 'Return unused advance' };
    const refund = await consumeOpeningAdvance(input); expect(await consumeOpeningAdvance(input)).toEqual(refund);
    await assertIntegrity(s);
    let d = await loadDataset(s.business);
    expect(customer ? select.customerSummary(d, partyId) : select.supplierSummary(d, partyId)).toMatchObject({ outstanding: 0, advanceCredit: 6, totalPaid: 0 });
    expect((await listOpeningSettlements(s.businessId)).find(r => r.id === opening.id).remainingMinor).toBe(600);
    await consumeOpeningAdvance({ ...input, ...context(s), amountMinor: 600 });
    await assertIntegrity(s);
    expect((await listOpeningSettlements(s.businessId)).find(r => r.id === opening.id).remainingMinor).toBe(0);
    await expect(consumeOpeningAdvance({ ...input, ...context(s), amountMinor: 1 })).rejects.toThrow('remaining opening advance');
    const r = await report(s); expect(r).toMatchObject({ revenueMinor: 0, profitMinor: 0, closingCashMinor: customer ? 0 : 1000 });
    d = await loadDataset(s.business);
    expect(customer ? select.customerLedger(d, partyId).at(-1).balance : select.supplierLedger(d, partyId).at(-1).balance).toBe(0);
  });
  test('opening credit cannot be applied again after refund, before its opening date, or across businesses', async () => {
    const s = await scenario(); const other = await scenario();
    const opening = await postOpeningBalance({ ...context(s), entityType: 'customer', entityId: s.customerId, amountMinor: -500, reason: 'Old credit' });
    await purchase(s); const sale = await invoice(s);
    await recordOwnerContribution({ ...context(s), financialAccountId: s.cashId, amountMinor: 500 });
    await postRefund({ ...context(s), partyType: 'customer', partyId: s.customerId, financialAccountId: s.cashId, amountMinor: 500 });
    const input = { ...context(s), paymentId: opening.id, allocations: [{ documentId: sale.id, amountMinor: 1 }] };
    await expect(allocatePayment(input)).rejects.toThrow('available party credit');
    await expect(allocatePayment({ ...input, ...context(s), transactionDate: '2026-11-30' })).rejects.toThrow('precede');
    await expect(allocatePayment({ ...input, ...context(other) })).rejects.toThrow('posted party payment');
    await postPayment({ ...context(s), direction: 'in', partyId: s.customerId, financialAccountId: s.cashId, amountMinor: 500 });
    await expect(allocatePayment({ ...input, ...context(s) })).rejects.toThrow('remaining opening advance');
    await inReadTransaction(async tx => expect((await tx.getFirstAsync('SELECT COUNT(*) AS n FROM payment_allocations WHERE business_id=?', s.businessId)).n).toBe(0));
  });
  test('customer opening debt settles partially and fully without advances, retains history, and reverses through payment correction', async () => {
    const s = await scenario();
    const opening = await postOpeningBalance({ ...context(s), entityType: 'customer', entityId: s.customerId, amountMinor: 1000, reason: 'Prior ledger' });
    const input = { ...context(s), openingBalanceId: opening.id, financialAccountId: s.cashId, amountMinor: 400, reason: 'Historical debt received' };
    const first = await settleOpeningBalance(input); expect(first.openingBalanceId).toBe(opening.id);
    await assertIntegrity(s);
    expect(await settleOpeningBalance(input)).toEqual(first);
    require('expo-sqlite').__reopenForTest(); expect(await settleOpeningBalance(input)).toEqual(first);
    let d = await loadDataset(s.business);
    expect(select.customerSummary(d, s.customerId)).toMatchObject({ outstanding: 6, advanceCredit: 0 });
    expect(d.payments.find(p => p.id === first.id)).toMatchObject({ kind: 'opening_settlement', status: 'completed', amount: 4, allocations: [] });
    expect((await listOpeningSettlements(s.businessId))[0].remainingMinor).toBe(600);
    await expect(allocatePayment({ ...context(s), paymentId: first.id, allocations: [{ documentId: 'unused', amountMinor: 100 }] })).rejects.toThrow('Opening balance settlements');
    const second = await settleOpeningBalance({ ...input, ...context(s), amountMinor: 600 });
    await assertIntegrity(s);
    expect((await listOpeningSettlements(s.businessId))[0].remainingMinor).toBe(0);
    await expect(settleOpeningBalance({ ...input, ...context(s), amountMinor: 1 })).rejects.toThrow('remaining opening');
    await correctTransaction(correction(s, 'payment', second.id));
    await assertIntegrity(s);
    expect((await listOpeningSettlements(s.businessId))[0].remainingMinor).toBe(600);
    d = await loadDataset(s.business); expect(select.customerSummary(d, s.customerId)).toMatchObject({ outstanding: 6, advanceCredit: 0 });
    expect(d.payments.find(p => p.id === second.id).status).toBe('reversed');
    await inReadTransaction(async tx => {
      expect((await tx.getFirstAsync('SELECT COUNT(*) AS n FROM payment_allocations WHERE payment_id IN (?,?)', first.id, second.id)).n).toBe(0);
      const journal = await tx.getFirstAsync('SELECT source_type AS type,source_id AS id,description FROM journal_entries WHERE id=?', first.journalId);
      expect(journal).toMatchObject({ type: 'opening_settlement', id: first.id }); expect(journal.description).toContain(opening.id);
      const audit = await tx.getFirstAsync("SELECT summary_json AS summary FROM audit_logs WHERE entity_id=? AND action='opening.settlement.reference'", first.id);
      expect(JSON.parse(audit.summary)).toMatchObject({ openingBalanceId: opening.id, reason: input.reason });
    });
  });
  test('supplier opening settlement requires dated funds, reduces AP without advances and supports reversal', async () => {
    const s = await scenario();
    const opening = await postOpeningBalance({ ...context(s), entityType: 'supplier', entityId: s.supplierId, amountMinor: 1000, reason: 'Old supplier ledger' });
    const input = { ...context(s), openingBalanceId: opening.id, financialAccountId: s.cashId, amountMinor: 300, reason: 'Pay historical bill' };
    await expect(settleOpeningBalance(input)).rejects.toThrow('insufficient funds');
    await recordOwnerContribution({ ...context(s), transactionDate: '2026-12-02', financialAccountId: s.cashId, amountMinor: 1000 });
    await expect(settleOpeningBalance(input)).rejects.toThrow('insufficient funds');
    const settled = await settleOpeningBalance({ ...input, transactionDate: '2026-12-02' });
    await assertIntegrity(s);
    let d = await loadDataset(s.business); expect(select.supplierSummary(d, s.supplierId)).toMatchObject({ outstanding: 7, advanceCredit: 0 });
    expect(select.accountBalance(d, s.cashId)).toBe(7);
    await correctTransaction(correction(s, 'payment', settled.id, { transactionDate: '2026-12-02' }));
    await assertIntegrity(s);
    d = await loadDataset(s.business); expect(select.supplierSummary(d, s.supplierId)).toMatchObject({ outstanding: 10, advanceCredit: 0 });
    expect(select.accountBalance(d, s.cashId)).toBe(10);
  });
  test('opening settlement validates scope, positive debt, exact money, opening date and future settlement capacity', async () => {
    const s = await scenario(); const other = await scenario();
    const opening = await postOpeningBalance({ ...context(s), entityType: 'customer', entityId: s.customerId, amountMinor: 1000, reason: 'Old ledger' });
    const negative = await postOpeningBalance({ ...context(s), entityType: 'supplier', entityId: s.supplierId, amountMinor: -100, reason: 'Old advance' });
    const input = { ...context(s), openingBalanceId: opening.id, financialAccountId: s.cashId, amountMinor: 100, reason: 'Settlement' };
    await expect(settleOpeningBalance({ ...input, ...context(other) })).rejects.toThrow('positive customer');
    await expect(settleOpeningBalance({ ...input, operationId: context(s).operationId, financialAccountId: other.cashId })).rejects.toThrow('unavailable');
    await expect(settleOpeningBalance({ ...input, openingBalanceId: negative.id })).rejects.toThrow('positive customer');
    await expect(settleOpeningBalance({ ...input, transactionDate: '2026-11-30' })).rejects.toThrow('precede');
    for (const amountMinor of [0, -1, 1.1, Number.MAX_SAFE_INTEGER + 1]) await expect(settleOpeningBalance({ ...input, ...context(s), amountMinor })).rejects.toThrow('positive safe integer');
    await expect(settleOpeningBalance({ ...input, reason: ' ' })).rejects.toThrow('Explain');
    const settled = await settleOpeningBalance({ ...input, ...context(s), amountMinor: 800, transactionDate: '2026-12-10' });
    await expect(settleOpeningBalance({ ...input, ...context(s), amountMinor: 300 })).rejects.toThrow('later settlements');
    await correctTransaction(correction(s, 'payment', settled.id, { transactionDate: '2026-12-12' }));
    await expect(settleOpeningBalance({ ...input, ...context(s), amountMinor: 300 })).rejects.toThrow('later settlements');
    await settleOpeningBalance({ ...input, ...context(s), amountMinor: 1000, transactionDate: '2026-12-12' });
    expect((await listOpeningSettlements(s.businessId)).find(r => r.id === opening.id).remainingMinor).toBe(0);
  });
  test('failed opening settlement rolls back its payment, journal, audit and operation', async () => {
    const s = await scenario();
    const opening = await postOpeningBalance({ ...context(s), entityType: 'customer', entityId: s.customerId, amountMinor: 1000, reason: 'Old ledger' });
    const input = { ...context(s), openingBalanceId: opening.id, financialAccountId: s.cashId, amountMinor: 200, reason: 'Settlement' };
    await inWriteTransaction(tx => tx.execAsync("CREATE TRIGGER fail_opening_settlement BEFORE INSERT ON audit_logs WHEN NEW.action='opening.settlement.reference' BEGIN SELECT RAISE(ABORT,'injected settlement failure'); END;"));
    try { await expect(settleOpeningBalance(input)).rejects.toThrow('injected settlement failure'); }
    finally { await inWriteTransaction(tx => tx.execAsync('DROP TRIGGER fail_opening_settlement')); }
    await inReadTransaction(async tx => {
      expect((await tx.getFirstAsync('SELECT COUNT(*) AS n FROM payments WHERE business_id=?', s.businessId)).n).toBe(0);
      expect((await tx.getFirstAsync('SELECT COUNT(*) AS n FROM journal_entries WHERE business_id=? AND source_type=?', s.businessId, 'opening_settlement')).n).toBe(0);
      expect((await tx.getFirstAsync('SELECT COUNT(*) AS n FROM operations WHERE id=?', input.operationId)).n).toBe(0);
    });
    expect((await listOpeningSettlements(s.businessId))[0].remainingMinor).toBe(1000);
    await settleOpeningBalance(input);
  });
  test('ordinary advances do not settle opening debt and opening receipt reversal requires available dated cash', async () => {
    const s = await scenario();
    const opening = await postOpeningBalance({ ...context(s), entityType: 'customer', entityId: s.customerId, amountMinor: 1000, reason: 'Old ledger' });
    await postPayment({ ...context(s), direction: 'in', partyId: s.customerId, financialAccountId: s.cashId, amountMinor: 100 });
    expect((await listOpeningSettlements(s.businessId))[0].remainingMinor).toBe(1000);
    const settlement = await settleOpeningBalance({ ...context(s), openingBalanceId: opening.id, financialAccountId: s.cashId, amountMinor: 300, reason: 'Old debt received' });
    const d = await loadDataset(s.business);
    expect(select.customerSummary(d, s.customerId)).toMatchObject({ outstanding: 7, advanceCredit: 1 });
    expect(select.periodMetrics(d, { from: '2026-12-01', to: '2026-12-31' })).toMatchObject({ sales: 0, invoiceCount: 0, cashReceived: 4 });
    await postExpense({ ...context(s), financialAccountId: s.cashId, title: 'Spent receipts', amountMinor: 400 });
    await expect(correctTransaction(correction(s, 'payment', settlement.id))).rejects.toThrow('insufficient funds');
    expect(await state('payments', settlement.id)).toEqual({ state: 'posted' });
    expect((await listOpeningSettlements(s.businessId))[0].remainingMinor).toBe(700);
  });
  test('reversed expenses retain visible history while dated breakdowns, dashboard and reports offset exactly', async () => {
    const s = await scenario();
    const category = await inReadTransaction(tx => tx.getFirstAsync("SELECT id FROM categories WHERE business_id=? AND kind='expense' LIMIT 1", s.businessId));
    const first = await postExpense({ ...context(s), title: 'Wrong expense', amountMinor: 300, financialAccountId: s.cashId, categoryId: category.id });
    await postExpense({ ...context(s), title: 'Real expense', amountMinor: 200, financialAccountId: s.cashId, categoryId: category.id });
    await correctTransaction(correction(s, 'expense', first.id, { transactionDate: '2026-12-02' }));
    const d = await loadDataset(s.business); const range = { from: '2026-12-01', to: '2026-12-31' };
    expect(d.expenses).toHaveLength(2);
    expect(d.expenses.find(e => e.id === first.id)).toMatchObject({ amount: 3, state: 'reversed', reversalDate: '2026-12-02' });
    expect(select.expensesByCategory(d, range).reduce((n, row) => n + row.value, 0)).toBe(2);
    expect(select.expensesByAccount(d, range).reduce((n, row) => n + row.value, 0)).toBe(2);
    expect(select.profitAndLoss(d, range).totals.expenses).toBe(2);
    expect(select.periodMetrics(d, range)).toMatchObject({ expenses: 2, cashPaid: 2, netProfit: -2 });
    expect(select.dashboardSnapshot(d, 'month', range).metrics.current.expenses).toBe(2);
    expect(select.expensesByCategory(d, { from: '2026-12-01', to: '2026-12-01' })[0].value).toBe(5);
    expect(select.expensesByCategory(d, { from: '2026-12-02', to: '2026-12-02' })[0].value).toBe(-3);
    const r = await report(s); expect(r.expenseMinor).toBe(200); expect(r.closingCashMinor).toBe(-200);
    expect(select.accountBalance(d, s.cashId)).toBe(-2);
    require('expo-sqlite').__reopenForTest(); expect((await loadDataset(s.business)).expenses).toEqual(d.expenses);
  });
  test('cancelled invoice and purchase remain in history and leave no active sales, party balances, tax or dashboard counts', async () => {
    const s = await scenario(); await purchase(s); const sale = await invoice(s);
    await correctTransaction(correction(s, 'invoice', sale.id));
    const d = await loadDataset(s.business); const range = { from: '2026-12-01', to: '2026-12-31' };
    const inv = d.invoices.find(i => i.id === sale.id); expect(inv.state).toBe('cancelled');
    expect(select.invoiceView(d, inv)).toMatchObject({ status: 'cancelled', balance: 0, paidPct: 0 });
    expect(select.customerSummary(d, s.customerId)).toMatchObject({ totalSales: 0, outstanding: 0, invoiceCount: 0, advanceCredit: 0 });
    expect(select.periodMetrics(d, range)).toMatchObject({ sales: 0, salesInclTax: 0, invoiceCount: 0, taxCollected: 0, cogs: 0 });
    expect(select.salesByCategory(d, range)).toEqual([]); expect(select.salesByCustomer(d, range)).toEqual([]); expect(select.salesByProduct(d, range)).toEqual([]);
    expect(select.dashboardSnapshot(d, 'month', range)).toMatchObject({ receivables: 0, overdueInvoiceCount: 0, totals: { invoices: 0 } });
    expect(select.profitAndLoss(d, range).totals.revenue).toBe(0);
    const t = await scenario(); const p = await purchase(t); await correctTransaction(correction(t, 'purchase', p.id));
    const e = await loadDataset(t.business); const pur = e.purchases.find(x => x.id === p.id); expect(pur.state).toBe('cancelled');
    expect(select.purchaseView(e, pur)).toMatchObject({ status: 'cancelled', balance: 0, paidPct: 0 });
    expect(select.supplierSummary(e, t.supplierId)).toMatchObject({ totalPurchases: 0, outstanding: 0, billCount: 0, advanceCredit: 0 });
    expect(select.periodMetrics(e, range).purchases).toBe(0);
    expect(select.dashboardSnapshot(e, 'month', range)).toMatchObject({ payables: 0, inventoryValue: 0 });
    expect(select.stockValuation(e).totals.value).toBe(0);
    const r = await report(t); expect(r.liabilitiesMinor).toBe(0); expect(r.inventoryValueMinor).toBe(0);
  });
  test('unpaid invoice cancellation restores exact stock/cost, retains posted originals and survives reopen', async () => {
    const s = await scenario(); await purchase(s); const sale = await invoice(s);
    const input = correction(s, 'invoice', sale.id); const [a, b] = await Promise.all([correctTransaction(input), correctTransaction(input)]);
    expect(a).toEqual(b); expect(await state('invoices', sale.id)).toEqual({ state: 'cancelled' });
    const r = await report(s); expect(r.revenueMinor).toBe(0); expect(r.profitMinor).toBe(0); expect(r.inventoryValueMinor).toBe(1000); expect(r.stocks[0].quantityMilli).toBe(10000);
    expect(await state('journal_entries', sale.journalId)).toEqual({ state: 'posted' });
    require('expo-sqlite').__reopenForTest(); expect(await correctTransaction(input)).toEqual(a);
    await inReadTransaction(async tx => {
      expect((await tx.getFirstAsync('SELECT reason,operation_id AS operationId FROM transaction_corrections WHERE id=?', a.id))).toEqual({ reason: input.reason, operationId: input.operationId });
      expect((await tx.getFirstAsync('SELECT COUNT(*) AS n FROM audit_logs WHERE operation_id=?', input.operationId)).n).toBe(1);
      expect((await tx.getFirstAsync('PRAGMA foreign_key_check'))).toBeNull();
    });
    await expect(correctTransaction(correction(s, 'invoice', sale.id))).rejects.toThrow('already been corrected');
  });
  test('unpaid purchase cancellation removes original receipt and payable', async () => {
    const s = await scenario(); const p = await purchase(s); await correctTransaction(correction(s, 'purchase', p.id));
    expect(await state('purchases', p.id)).toEqual({ state: 'cancelled' });
    const r = await report(s); expect(r.inventoryValueMinor).toBe(0); expect(r.liabilitiesMinor).toBe(0); expect(r.stocks[0].quantityMilli).toBe(0);
  });
  test('same-day later stock activity rejects purchase and invoice cancellation', async () => {
    const s = await scenario(); const p = await purchase(s); const sale = await invoice(s); await purchase(s);
    await expect(correctTransaction(correction(s, 'purchase', p.id))).rejects.toThrow('Later stock');
    await expect(correctTransaction(correction(s, 'invoice', sale.id))).rejects.toThrow('Later stock');
    expect(await state('invoices', sale.id)).toEqual({ state: 'finalized' });
  });
  test('paid invoice rejects cancellation, payment reversal retains allocations and reopens invoice balance', async () => {
    const s = await scenario(); await purchase(s); const sale = await invoice(s);
    const payment = await postPayment({ ...context(s), direction: 'in', partyId: s.customerId, financialAccountId: s.cashId, amountMinor: 500, allocations: [{ documentId: sale.id, amountMinor: 500 }] });
    await expect(correctTransaction(correction(s, 'invoice', sale.id))).rejects.toThrow('Only unpaid');
    await correctTransaction(correction(s, 'payment', payment.id));
    expect(await state('payments', payment.id)).toEqual({ state: 'reversed' });
    await inReadTransaction(async tx => expect((await tx.getFirstAsync('SELECT COUNT(*) AS n FROM payment_allocations WHERE payment_id=?', payment.id)).n).toBe(1));
    const r = await report(s); expect(r.closingCashMinor).toBe(0); expect(r.partyBalances.find(x => x.accountKey === 'accounts_receivable').balanceMinor).toBe(500);
    await correctTransaction(correction(s, 'invoice', sale.id)); expect((await report(s)).revenueMinor).toBe(0);
  });
  test('payment plus its later allocation journals reverse together without losing allocation history', async () => {
    const s = await scenario(); await purchase(s); const sale = await invoice(s);
    const payment = await postPayment({ ...context(s), direction: 'in', partyId: s.customerId, financialAccountId: s.cashId, amountMinor: 600 });
    await allocatePayment({ ...context(s), paymentId: payment.id, allocations: [{ documentId: sale.id, amountMinor: 500 }] });
    const result = await correctTransaction(correction(s, 'payment', payment.id)); expect(result.journalIds).toHaveLength(2);
    const r = await report(s); expect(r.closingCashMinor).toBe(0); expect(r.partyBalances.find(x => x.accountKey === 'customer_advances').balanceMinor).toBe(0); expect(r.partyBalances.find(x => x.accountKey === 'accounts_receivable').balanceMinor).toBe(500);
  });
  test('outgoing payment reversal restores cash and supplier payable', async () => {
    const s = await scenario(); const p = await purchase(s);
    await recordOwnerContribution({ ...context(s), financialAccountId: s.cashId, amountMinor: 2000 });
    const payment = await postPayment({ ...context(s), direction: 'out', partyId: s.supplierId, financialAccountId: s.cashId, amountMinor: 1000, allocations: [{ documentId: p.id, amountMinor: 1000 }] });
    await correctTransaction(correction(s, 'payment', payment.id)); const r = await report(s); expect(r.closingCashMinor).toBe(2000); expect(r.partyBalances.find(x => x.accountKey === 'accounts_payable').balanceMinor).toBe(-1000);
  });
  test('explicit partial cancellation retains reusable advance, unchanged cash and original allocation history atomically', async () => {
    const s = await scenario(); await purchase(s); const sale = await invoice(s);
    const payment = await postPayment({ ...context(s), direction: 'in', partyId: s.customerId, financialAccountId: s.cashId, amountMinor: 200, allocations: [{ documentId: sale.id, amountMinor: 200 }] });
    // Retaining credit must also work when cash has already been spent: the
    // receipt pair is net zero, rather than a refund and a second cash receipt.
    await postExpense({ ...context(s), financialAccountId: s.cashId, title: 'Spent cash', amountMinor: 200 });
    const before = await report(s);
    await expect(correctTransaction(correction(s, 'invoice', sale.id))).rejects.toThrow('Only unpaid');
    const input = correction(s, 'invoice', sale.id, { settlementPolicy: 'retain_customer_advance' });
    const result = await correctTransaction(input); expect(await correctTransaction(input)).toEqual(result);
    expect(result.retainedAdvanceMinor).toBe(200); expect(result.replacementPaymentId).toBeTruthy();
    expect(await state('payments', payment.id)).toEqual({ state: 'reversed' }); expect(await state('invoices', sale.id)).toEqual({ state: 'cancelled' });
    const r = await report(s); expect(r.closingCashMinor).toBe(before.closingCashMinor); expect(r.revenueMinor).toBe(0); expect(r.inventoryValueMinor).toBe(1000);
    let d = await loadDataset(s.business);
    expect(select.customerSummary(d, s.customerId)).toMatchObject({ outstanding: 0, advanceCredit: 2, totalSales: 0, totalPaid: 2 });
    expect(d.payments.find(p => p.id === payment.id).allocations).toHaveLength(1);
    expect(d.payments.find(p => p.id === result.replacementPaymentId)).toMatchObject({ status: 'completed', amount: 2, allocations: [] });
    require('expo-sqlite').__reopenForTest(); expect(await correctTransaction(input)).toEqual(result);
    const next = await invoice(s);
    await allocatePayment({ ...context(s), paymentId: result.replacementPaymentId, allocations: [{ documentId: next.id, amountMinor: 200 }] });
    d = await loadDataset(s.business); expect(select.customerSummary(d, s.customerId)).toMatchObject({ outstanding: 3, advanceCredit: 0 });
    expect((await report(s)).closingCashMinor).toBe(before.closingCashMinor);
    const { checkDatabaseIntegrity } = require('@/database/integrity');
    const health = await inReadTransaction(checkDatabaseIntegrity);
    expect(health).toMatchObject({ sqlite: 'ok', foreignKeyViolations: 0, unbalancedJournals: 0, stockBalanceMismatches: 0 });
    expect(health.issues.filter(issue => issue.businessId === s.businessId)).toEqual([]);
  });
  test('retain advance rejects full settlement, multiple receipts, shared receipts, returns and later customer activity', async () => {
    async function setup() { const s = await scenario(); await purchase(s); const sale = await invoice(s); return { s, sale }; }
    async function receipt(s, sale, amount, allocations) { return postPayment({ ...context(s), direction: 'in', partyId: s.customerId, financialAccountId: s.cashId, amountMinor: amount, allocations: allocations ?? [{ documentId: sale.id, amountMinor: amount }] }); }
    const full = await setup(); await receipt(full.s, full.sale, 500);
    await expect(correctTransaction(correction(full.s, 'invoice', full.sale.id, { settlementPolicy: 'retain_customer_advance' }))).rejects.toThrow('Full cash settlements');
    const multi = await setup(); await receipt(multi.s, multi.sale, 100); await receipt(multi.s, multi.sale, 100);
    await expect(correctTransaction(correction(multi.s, 'invoice', multi.sale.id, { settlementPolicy: 'retain_customer_advance' }))).rejects.toThrow('multiple receipts');
    const shared = await setup(); await receipt(shared.s, shared.sale, 300, [{ documentId: shared.sale.id, amountMinor: 200 }]);
    await expect(correctTransaction(correction(shared.s, 'invoice', shared.sale.id, { settlementPolicy: 'retain_customer_advance' }))).rejects.toThrow('wholly and exclusively');
    const later = await setup(); await receipt(later.s, later.sale, 200); await invoice(later.s);
    await expect(correctTransaction(correction(later.s, 'invoice', later.sale.id, { settlementPolicy: 'retain_customer_advance' }))).rejects.toThrow('Later customer');
    const returned = await setup(); await receipt(returned.s, returned.sale, 200);
    const item = await inReadTransaction(tx => tx.getFirstAsync('SELECT id FROM invoice_items WHERE invoice_id=?', returned.sale.id));
    await postSalesReturn({ ...context(returned.s), invoiceId: returned.sale.id, items: [{ invoiceItemId: item.id, quantityMilli: 1000, restock: true }] });
    await expect(correctTransaction(correction(returned.s, 'invoice', returned.sale.id, { settlementPolicy: 'retain_customer_advance' }))).rejects.toThrow('with returns');
    for (const { s, sale } of [full, multi, shared, later, returned]) {
      expect(await state('invoices', sale.id)).toEqual({ state: 'finalized' });
      await inReadTransaction(async tx => expect((await tx.getFirstAsync('SELECT COUNT(*) AS n FROM transaction_corrections WHERE business_id=?', s.businessId)).n).toBe(0));
    }
  });
  test('failure saving partially paid cancellation rolls back receipt replacement, allocations, journals and stock', async () => {
    const s = await scenario(); await purchase(s); const sale = await invoice(s);
    const payment = await postPayment({ ...context(s), direction: 'in', partyId: s.customerId, financialAccountId: s.cashId, amountMinor: 200, allocations: [{ documentId: sale.id, amountMinor: 200 }] });
    const before = await report(s); const input = correction(s, 'invoice', sale.id, { settlementPolicy: 'retain_customer_advance' });
    await inWriteTransaction(tx => tx.execAsync("CREATE TRIGGER fail_partial_audit BEFORE INSERT ON audit_logs WHEN NEW.action='invoice.cancellation' BEGIN SELECT RAISE(ABORT,'injected partial failure'); END;"));
    try { await expect(correctTransaction(input)).rejects.toThrow('injected partial failure'); }
    finally { await inWriteTransaction(tx => tx.execAsync('DROP TRIGGER fail_partial_audit')); }
    expect(await report(s)).toEqual(before); expect(await state('payments', payment.id)).toEqual({ state: 'posted' }); expect(await state('invoices', sale.id)).toEqual({ state: 'finalized' });
    await inReadTransaction(async tx => {
      expect((await tx.getFirstAsync('SELECT COUNT(*) AS n FROM transaction_corrections WHERE business_id=?', s.businessId)).n).toBe(0);
      expect((await tx.getFirstAsync('SELECT COUNT(*) AS n FROM payments WHERE business_id=?', s.businessId)).n).toBe(1);
      expect((await tx.getFirstAsync('SELECT COUNT(*) AS n FROM payment_allocations WHERE payment_id=?', payment.id)).n).toBe(1);
      expect((await tx.getFirstAsync('SELECT COUNT(*) AS n FROM operations WHERE id=?', input.operationId)).n).toBe(0);
    });
  });
  test('returns and walk-in cash settlements are rejected explicitly', async () => {
    const s = await scenario(); await purchase(s); const sale = await invoice(s);
    const item = await inReadTransaction(tx => tx.getFirstAsync('SELECT id FROM invoice_items WHERE invoice_id=?', sale.id));
    await postSalesReturn({ ...context(s), invoiceId: sale.id, items: [{ invoiceItemId: item.id, quantityMilli: 1000, restock: true }] });
    await expect(correctTransaction(correction(s, 'invoice', sale.id))).rejects.toThrow('with returns');
    const walkin = await invoice(s, { customerId: null, cashAccountId: s.cashId });
    await expect(correctTransaction(correction(s, 'payment', walkin.paymentId))).rejects.toThrow('Walk-in cash settlement');
  });
  test('consumed party credit and insufficient cash reject payment reversal atomically', async () => {
    const s = await scenario();
    const payment = await postPayment({ ...context(s), direction: 'in', partyId: s.customerId, financialAccountId: s.cashId, amountMinor: 1000 });
    await postRefund({ ...context(s), partyType: 'customer', partyId: s.customerId, financialAccountId: s.cashId, amountMinor: 100 });
    const input = correction(s, 'payment', payment.id); await expect(correctTransaction(input)).rejects.toThrow('Later party');
    const t = await scenario(); const received = await postPayment({ ...context(t), direction: 'in', partyId: t.customerId, financialAccountId: t.cashId, amountMinor: 1000 });
    await postExpense({ ...context(t), financialAccountId: t.cashId, title: 'Spent receipt', amountMinor: 900 });
    await expect(correctTransaction(correction(t, 'payment', received.id))).rejects.toThrow('insufficient funds');
    await inReadTransaction(async tx => expect((await tx.getFirstAsync('SELECT COUNT(*) AS n FROM operations WHERE id=?', input.operationId)).n).toBe(0));
    expect(await state('payments', payment.id)).toEqual({ state: 'posted' });
  });
  test('expense reversal offsets profit and cash while preserving original expense', async () => {
    const s = await scenario(); await recordOwnerContribution({ ...context(s), financialAccountId: s.cashId, amountMinor: 1000 });
    const expense = await postExpense({ ...context(s), financialAccountId: s.cashId, title: 'Mistake', amountMinor: 300 });
    await correctTransaction(correction(s, 'expense', expense.id)); expect(await state('expenses', expense.id)).toEqual({ state: 'reversed' });
    const r = await report(s); expect(r.expenseMinor).toBe(0); expect(r.closingCashMinor).toBe(1000);
  });
  test('transfer and both owner directions reverse with dated funds checks', async () => {
    const s = await scenario(); const capital = await recordOwnerContribution({ ...context(s), financialAccountId: s.cashId, amountMinor: 1000 });
    const bank = await createFinancialAccount({ ...context(s), name: 'Bank', type: 'bank' });
    const transfer = await postAccountTransfer({ ...context(s), fromAccountId: s.cashId, toAccountId: bank.id, amountMinor: 600 });
    await postExpense({ ...context(s), financialAccountId: bank.id, title: 'Bank expense', amountMinor: 500 });
    await expect(correctTransaction(correction(s, 'account_transfer', transfer.id))).rejects.toThrow('insufficient funds');
    const expense = await inReadTransaction(tx => tx.getFirstAsync('SELECT id FROM expenses WHERE business_id=?', s.businessId));
    await correctTransaction(correction(s, 'expense', expense.id)); await correctTransaction(correction(s, 'account_transfer', transfer.id));
    const withdrawal = await postOwnerAdjustment({ ...context(s), financialAccountId: s.cashId, kind: 'withdrawal', amountMinor: 300 });
    await correctTransaction(correction(s, 'owner_withdrawal', withdrawal.id)); await correctTransaction(correction(s, 'owner_contribution', capital.id));
    const r = await report(s); expect(r.closingCashMinor).toBe(0); expect(r.equityMinor).toBe(0);
  });
  test('raw journal reversal cannot masquerade as cancellation and rolls back stock/document mutations', async () => {
    const s = await scenario(); await purchase(s); const sale = await invoice(s);
    await reverseJournal({ ...context(s), journalId: sale.journalId, reason: 'Raw correction' });
    const before = await report(s); const input = correction(s, 'invoice', sale.id);
    await expect(correctTransaction(input)).rejects.toThrow('raw journal reversal');
    expect(await state('invoices', sale.id)).toEqual({ state: 'finalized' }); expect((await report(s)).inventoryValueMinor).toBe(before.inventoryValueMinor);
    await inReadTransaction(async tx => expect((await tx.getFirstAsync('SELECT COUNT(*) AS n FROM operations WHERE id=?', input.operationId)).n).toBe(0));
  });
  test('cross-business references, invalid dates and blank reasons do not write corrections', async () => {
    const s = await scenario(); const t = await scenario(); const p = await purchase(s);
    await expect(correctTransaction(correction(t, 'purchase', p.id))).rejects.toThrow('unavailable');
    await expect(correctTransaction(correction(s, 'purchase', p.id, { transactionDate: '2026-11-30' }))).rejects.toThrow('precede');
    await expect(correctTransaction(correction(s, 'purchase', p.id, { transactionDate: '2026-02-30' }))).rejects.toThrow('valid transaction date');
    await expect(correctTransaction(correction(s, 'purchase', p.id, { reason: ' ' }))).rejects.toThrow('reason');
    expect(await state('purchases', p.id)).toEqual({ state: 'finalized' });
  });
  test('failure inserting audit rolls back the correction journal, stock, state and operation', async () => {
    const s = await scenario(); const p = await purchase(s); const input = correction(s, 'purchase', p.id);
    await inWriteTransaction(tx => tx.execAsync("CREATE TRIGGER fail_correction_audit BEFORE INSERT ON audit_logs WHEN NEW.action='purchase.cancellation' BEGIN SELECT RAISE(ABORT,'injected audit failure'); END;"));
    try { await expect(correctTransaction(input)).rejects.toThrow('injected audit failure'); }
    finally { await inWriteTransaction(tx => tx.execAsync('DROP TRIGGER fail_correction_audit')); }
    expect(await state('purchases', p.id)).toEqual({ state: 'finalized' }); expect((await report(s)).inventoryValueMinor).toBe(1000);
    await inReadTransaction(async tx => {
      expect((await tx.getFirstAsync('SELECT COUNT(*) AS n FROM transaction_corrections WHERE business_id=?', s.businessId)).n).toBe(0);
      expect((await tx.getFirstAsync('SELECT COUNT(*) AS n FROM journal_entries WHERE business_id=?', s.businessId)).n).toBe(1);
      expect((await tx.getFirstAsync('SELECT COUNT(*) AS n FROM operations WHERE id=?', input.operationId)).n).toBe(0);
    });
  });
});
