import { describe, expect, test } from '@jest/globals';
import type { AuditAction, Dataset, ID, InvoiceStatus, NotificationType, QuotationStatus } from '@/types';
import { returnTotals } from '@/utils/calc';
import { DEMO_TODAY } from '@/utils/format';
import {
  accountBalance, accountTransactions, accountViews, balanceSheet, businessIds, cashFlow, createEmptyDataset,
  customerLedger, customerSummaries, dashboardSnapshot, expensesByAccount, expensesByCategory, generalLedger,
  globalSearch, invoiceBalance, invoicePaid, invoiceReturned, invoiceTotals, invoiceViews, lowStockProducts,
  metricsWithChange, monthlySeries, nextNumber, outOfStockProducts, payablesAging, payablesTotal, periodMetrics,
  periodRange, previousRange, productSales, profitAndLoss, purchaseBalance, purchaseTotals, purchaseViews,
  quotationViews, receivablesAging, receivablesTotal, recentActivity, salesByCategory, salesByCustomer,
  salesByPaymentMethod, salesByProduct, seedDatasets, stockLevels, stockMovements, stockOf, stockTrend, stockValuation,
  supplierLedger, supplierSummaries, timeSeries, totalFunds,
} from '../index';
import type { BreakdownRow } from '../index';

const sumOf = (xs: number[]) => xs.reduce((s, n) => s + n, 0);
const close = (a: number, b: number, digits = 4) => expect(a).toBeCloseTo(b, digits);
const YEAR = periodRange('year');
const OCT = { from: '2026-10-01', to: '2026-10-31' };

const collections = (db: Dataset): [string, { id: ID }[]][] => [
  ['categories', db.categories], ['expenseCategories', db.expenseCategories], ['units', db.units], ['warehouses', db.warehouses],
  ['products', db.products], ['services', db.services], ['customers', db.customers], ['suppliers', db.suppliers],
  ['invoices', db.invoices], ['quotations', db.quotations], ['purchases', db.purchases], ['payments', db.payments],
  ['expenses', db.expenses], ['accounts', db.accounts], ['transfers', db.transfers], ['accountAdjustments', db.accountAdjustments],
  ['stockAdjustments', db.stockAdjustments], ['stockTransfers', db.stockTransfers], ['returns', db.returns],
  ['notifications', db.notifications], ['syncQueue', db.syncQueue], ['syncHistory', db.syncHistory],
  ['syncConflicts', db.syncConflicts], ['backups', db.backups], ['audit', db.audit], ['employees', db.employees], ['devices', db.devices],
];

describe.each(businessIds)('dataset %s', (bizId) => {
  const db = seedDatasets[bizId];
  const ids = (xs: { id: ID }[]) => new Set(xs.map((x) => x.id));

  test('ids are unique, numbers are unique, and nothing is empty by accident', () => {
    for (const [name, items] of collections(db)) {
      expect(new Set(items.map((i) => i.id)).size).toBe(items.length);
      if (!['quotations', 'services'].includes(name) || bizId === 'biz-royal') expect(items.length).toBeGreaterThan(0);
    }
    const numbered = [db.invoices, db.quotations, db.purchases, db.payments, db.expenses, db.transfers, db.accountAdjustments, db.stockAdjustments, db.stockTransfers, db.returns];
    for (const list of numbered) expect(new Set(list.map((d) => d.number)).size).toBe(list.length);
    const lineIds = [...db.invoices, ...db.purchases, ...db.quotations].flatMap((d) => d.items.map((l) => l.id));
    expect(new Set(lineIds).size).toBe(lineIds.length);
  });

  test('every reference resolves', () => {
    const wh = ids(db.warehouses), cu = ids(db.customers), su = ids(db.suppliers), pr = ids(db.products), sv = ids(db.services);
    const ac = ids(db.accounts), inv = ids(db.invoices), pur = ids(db.purchases), ec = ids(db.expenseCategories), em = ids(db.employees);
    const cat = ids(db.categories), un = ids(db.units);
    db.products.forEach((p) => { expect(cat.has(p.categoryId)).toBe(true); expect(un.has(p.unitId)).toBe(true); });
    db.services.forEach((s) => expect(cat.has(s.categoryId)).toBe(true));
    for (const d of [...db.invoices, ...db.purchases, ...db.quotations]) {
      d.items.forEach((l) => expect((l.kind === 'product' ? pr : sv).has(l.refId)).toBe(true));
    }
    db.invoices.forEach((i) => { expect(wh.has(i.warehouseId)).toBe(true); if (i.customerId) expect(cu.has(i.customerId)).toBe(true); });
    db.purchases.forEach((p) => { expect(wh.has(p.warehouseId)).toBe(true); expect(su.has(p.supplierId)).toBe(true); });
    db.quotations.forEach((q) => { expect(cu.has(q.customerId)).toBe(true); if (q.convertedInvoiceId) expect(inv.has(q.convertedInvoiceId)).toBe(true); });
    db.payments.forEach((p) => {
      expect(ac.has(p.accountId)).toBe(true);
      if (p.partyId) expect((p.direction === 'in' ? cu : su).has(p.partyId)).toBe(true);
      p.allocations.forEach((a) => expect((p.direction === 'in' ? inv : pur).has(a.docId)).toBe(true));
    });
    db.expenses.forEach((e) => { expect(ec.has(e.categoryId)).toBe(true); expect(ac.has(e.accountId)).toBe(true); });
    db.transfers.forEach((t) => { expect(ac.has(t.fromAccountId) && ac.has(t.toAccountId) && t.fromAccountId !== t.toAccountId).toBe(true); });
    db.accountAdjustments.forEach((a) => expect(ac.has(a.accountId)).toBe(true));
    db.stockAdjustments.forEach((a) => { expect(pr.has(a.productId) && wh.has(a.warehouseId) && em.has(a.userId)).toBe(true); });
    db.stockTransfers.forEach((t) => { expect(pr.has(t.productId) && wh.has(t.fromWarehouseId) && wh.has(t.toWarehouseId)).toBe(true); });
    db.returns.forEach((r) => {
      const doc = r.type === 'sale' ? db.invoices.find((i) => i.id === r.originalId) : db.purchases.find((p) => p.id === r.originalId);
      expect(doc).toBeDefined();
      if (r.settlement === 'cash') expect(ac.has(r.accountId ?? '')).toBe(true);
      r.items.forEach((it) => expect(doc!.items.some((l) => l.id === it.lineId && l.refId === it.productId)).toBe(true));
    });
    db.audit.forEach((a) => expect(em.has(a.userId)).toBe(true));
    // routes in notifications and audit point at real records
    const known: Record<string, Set<ID>> = {
      invoices: inv, purchases: pur, products: pr, quotations: ids(db.quotations), customers: cu, payments: ids(db.payments), expenses: ids(db.expenses),
    };
    for (const route of [...db.notifications.map((n) => n.route), ...db.audit.map((a) => a.refRoute)]) {
      const m = /^\/([a-z]+)\/(.+)$/.exec(route ?? '');
      if (m && known[m[1]]) expect(known[m[1]].has(m[2])).toBe(true);
    }
    // sync queue items reference real records
    const numbers = new Set([...db.invoices, ...db.payments].map((d) => d.number).concat(db.customers.map((c) => c.code)));
    db.syncQueue.forEach((q) => expect(numbers.has(q.refNumber)).toBe(true));
  });

  test('catalog sanity: price tiers, whole rupees, phones', () => {
    db.products.forEach((p) => {
      expect(p.purchasePrice).toBeLessThan(p.minPrice);
      expect(p.minPrice).toBeLessThan(p.wholesalePrice);
      expect(p.wholesalePrice).toBeLessThan(p.retailPrice);
    });
    [...db.invoices, ...db.purchases].forEach((d) => {
      expect(Number.isInteger(invoiceTotals(d).total)).toBe(true);
      d.items.forEach((l) => expect(Number.isInteger(l.unitPrice * l.qty)).toBe(true));
    });
    [...db.payments, ...db.expenses, ...db.transfers, ...db.accountAdjustments].forEach((m) => expect(Number.isInteger(m.amount)).toBe(true));
    [...db.customers, ...db.suppliers].forEach((p) => expect(p.phone).toMatch(/^\+92 3\d\d \d{7}$/));
  });

  test('invoice balances: balance = total − paid − balance-settled returns, never negative', () => {
    for (const inv of db.invoices) {
      const bal = invoiceBalance(db, inv);
      expect(bal).toBeGreaterThanOrEqual(0);
      if (inv.state !== 'final') { expect(bal).toBe(0); continue; }
      const balanceReturns = sumOf(db.returns.filter((r) => r.originalId === inv.id && r.settlement === 'balance').map((r) => returnTotals(r.items, r.taxRate).total));
      expect(bal).toBe(invoiceTotals(inv).total - invoicePaid(db, inv.id) - balanceReturns);
      expect(invoicePaid(db, inv.id) + balanceReturns).toBeLessThanOrEqual(invoiceTotals(inv).total);
      expect(invoiceReturned(db, inv.id)).toBeGreaterThanOrEqual(balanceReturns);
    }
    for (const p of db.purchases) {
      expect(purchaseBalance(db, p)).toBeGreaterThanOrEqual(0);
    }
    const allocated = new Map<ID, number>();
    db.payments.filter((p) => p.status === 'completed').forEach((p) => p.allocations.forEach((a) => allocated.set(a.docId, (allocated.get(a.docId) ?? 0) + a.amount)));
    for (const [docId, amount] of allocated) {
      const doc = db.invoices.find((i) => i.id === docId) ?? db.purchases.find((p) => p.id === docId)!;
      expect(doc.state).toBe('final');
      const balanceReturns = sumOf(db.returns.filter((r) => r.originalId === docId && r.settlement === 'balance').map((r) => returnTotals(r.items, r.taxRate).total));
      expect(amount + balanceReturns).toBeLessThanOrEqual(invoiceTotals(doc).total);
    }
    db.payments.forEach((p) => expect(p.amount).toBeGreaterThanOrEqual(sumOf(p.allocations.map((a) => a.amount))));
  });

  test('walk-in / POS invoices are paid in full on the same day; reversed payments are ignored', () => {
    for (const v of invoiceViews(db)) {
      const inv = v.invoice;
      if (inv.state !== 'final' || (inv.customerId !== null && inv.source !== 'pos')) continue;
      expect(v.balance).toBe(0);
      const pays = db.payments.filter((p) => p.status === 'completed' && p.allocations.some((a) => a.docId === inv.id));
      expect(pays.length).toBe(1);
      expect(pays[0].date).toBe(inv.date);
    }
    db.invoices.filter((i) => i.state !== 'final').forEach((i) => expect(db.payments.some((p) => p.allocations.some((a) => a.docId === i.id))).toBe(false));
    db.payments.filter((p) => p.status === 'reversed').forEach((p) => {
      p.allocations.forEach((a) => {
        const inv = db.invoices.find((i) => i.id === a.docId)!;
        const live = sumOf(db.payments.filter((q) => q.status === 'completed').flatMap((q) => q.allocations.filter((x) => x.docId === inv.id).map((x) => x.amount)));
        expect(invoicePaid(db, inv.id)).toBe(live);
      });
    });
  });

  test('returns never exceed original line quantities', () => {
    const returnedByLine = new Map<ID, number>();
    db.returns.forEach((r) => r.items.forEach((it) => returnedByLine.set(it.lineId, (returnedByLine.get(it.lineId) ?? 0) + it.qty)));
    for (const [lineId, qty] of returnedByLine) {
      const line = [...db.invoices, ...db.purchases].flatMap((d) => d.items).find((l) => l.id === lineId)!;
      expect(qty).toBeLessThanOrEqual(line.qty);
    }
  });

  test('receivables, payables and ledgers reconcile', () => {
    const rows = customerSummaries(db);
    close(receivablesTotal(db), sumOf(rows.map((r) => r.outstanding)));
    close(receivablesTotal(db), sumOf(db.invoices.map((i) => invoiceBalance(db, i))) + sumOf(rows.map((r) => Math.max(0, r.customer.openingBalance - sumOf(db.payments.filter((p) => p.status === 'completed' && p.direction === 'in' && p.partyId === r.customer.id).map((p) => p.amount - sumOf(p.allocations.map((a) => a.amount))))))));
    close(receivablesAging(db).total, receivablesTotal(db));
    close(payablesAging(db).total, payablesTotal(db));
    for (const r of rows) {
      const ledger = customerLedger(db, r.customer.id);
      expect(ledger[0].type).toBe('opening');
      close(ledger[ledger.length - 1].balance, r.outstanding - r.advanceCredit);
      for (let i = 1; i < ledger.length; i++) expect(ledger[i].date >= ledger[i - 1].date).toBe(true);
      const ranged = customerLedger(db, r.customer.id, { from: '2026-06-01', to: '2026-08-31' });
      expect(ranged[0].description).toBe('Balance brought forward');
    }
    for (const r of supplierSummaries(db)) {
      const ledger = supplierLedger(db, r.supplier.id);
      close(ledger[ledger.length - 1].balance, r.outstanding - r.advanceCredit);
    }
    expect(db.customers.some((c) => c.openingBalance > 0)).toBe(true);
  });

  test('stock never goes negative and stockOf equals the sum of movements', () => {
    const asc = [...stockMovements(db)].reverse();
    const level = new Map<string, number>();
    for (const m of asc) {
      const k = `${m.productId}|${m.warehouseId}`;
      level.set(k, (level.get(k) ?? 0) + m.qty);
      expect(level.get(k)).toBeGreaterThanOrEqual(0);
      expect(m.refRoute).toBeTruthy();
    }
    const levels = stockLevels(db);
    for (const p of db.products) {
      expect(stockOf(db, p.id)).toBe(sumOf(asc.filter((m) => m.productId === p.id).map((m) => m.qty)));
      expect(levels[p.id]).toBe(stockOf(db, p.id));
    }
    const newest = stockMovements(db);
    for (let i = 1; i < newest.length; i++) expect(newest[i].date <= newest[i - 1].date).toBe(true);
    // batches describe real stock
    db.products.filter((p) => p.batches).forEach((p) => expect(sumOf(p.batches!.map((b) => b.qty))).toBe(stockOf(db, p.id)));
  });

  test('accounts never go negative; balance equals the last running balance', () => {
    for (const a of db.accounts) {
      const rows = accountTransactions(db, a.id);
      expect(rows[0].kind).toBe('opening');
      rows.forEach((r) => expect(r.balance).toBeGreaterThanOrEqual(0));
      expect(accountBalance(db, a.id)).toBe(rows[rows.length - 1].balance);
    }
    expect(totalFunds(db)).toBe(sumOf(accountViews(db).map((v) => v.balance)));
    expect(db.payments.some((p) => p.status === 'reversed')).toBe(true);
  });

  test('P&L identities and period metrics', () => {
    for (const range of [periodRange('month'), YEAR, OCT, periodRange('week'), periodRange('today')]) {
      const m = periodMetrics(db, range);
      close(m.grossProfit, m.sales - m.cogs);
      close(m.netProfit, m.grossProfit - m.expenses);
      close(m.netCashFlow, m.cashReceived - m.cashPaid);
      const pnl = profitAndLoss(db, range);
      close(pnl.totals.revenue, m.sales);
      close(pnl.totals.cogs, m.cogs);
      close(pnl.totals.grossProfit, m.grossProfit);
      close(pnl.totals.netProfit, m.netProfit);
      const series = timeSeries(db, range);
      close(sumOf(series.map((s) => s.sales)), m.sales);
      close(sumOf(series.map((s) => s.profit)), m.netProfit);
      close(sumOf(series.map((s) => s.orders)), m.invoiceCount);
    }
    const { current, previous, change } = metricsWithChange(db, periodRange('month'));
    expect(current.sales).toBeGreaterThan(0);
    expect(previous.sales).toBeGreaterThan(0);
    expect(change.sales).not.toBeNull();
    expect(metricsWithChange(db, YEAR).change.sales).toBeNull();
    // the year is the sum of its months
    close(sumOf(monthlySeries(db, 12).map((s) => s.sales)), periodMetrics(db, YEAR).sales);
    const snap = dashboardSnapshot(db, 'month');
    expect(snap.lowStockCount).toBe(lowStockProducts(db).length);
    close(snap.receivables, receivablesTotal(db));
  });

  test('breakdown shares sum to 1 and totals equal the matching metric', () => {
    for (const range of [periodRange('month'), YEAR]) {
      const m = periodMetrics(db, range);
      const check = (rows: BreakdownRow[], total: number) => {
        expect(rows.length).toBeGreaterThan(0);
        close(sumOf(rows.map((r) => r.share)), 1, 6);
        close(sumOf(rows.map((r) => r.value)), total, 3);
        for (let i = 1; i < rows.length; i++) expect(rows[i].value).toBeLessThanOrEqual(rows[i - 1].value);
      };
      check(salesByCategory(db, range), m.sales);
      check(salesByCustomer(db, range), m.sales);
      check(salesByProduct(db, range), m.sales);
      check(salesByPaymentMethod(db, range), m.cashReceived);
      check(expensesByCategory(db, range), m.expenses);
      check(expensesByAccount(db, range), m.expenses);
      const ps = productSales(db, range);
      close(sumOf(ps.map((p) => p.profit)), sumOf(ps.map((p) => p.revenue)) - sumOf(ps.map((p) => p.cogs)));
      close(sumOf(ps.map((p) => p.cogs)), m.cogs, 3);
    }
  });

  test('cash flow reconciles with account balances', () => {
    for (const range of [YEAR, periodRange('month'), { from: '2026-03-01', to: '2026-05-31' }]) {
      const cf = cashFlow(db, range);
      expect(cf.closingBalance).toBe(sumOf(db.accounts.map((a) => accountBalanceAt(db, a.id, range.to))));
      expect(cf.openingBalance + cf.net).toBe(cf.closingBalance);
      cf.accounts.forEach((a) => expect(a.opening + a.moneyIn - a.moneyOut).toBe(a.closing));
    }
    expect(cashFlow(db, periodRange('today')).closingBalance).toBe(totalFunds(db));
  });

  test('balance sheet balances and agrees with receivables, payables and stock', () => {
    for (const asOf of [DEMO_TODAY, '2026-06-30', '2026-01-15']) {
      const bs = balanceSheet(db, asOf);
      expect(bs.totals.balanced).toBe(true);
      close(bs.assets.total, bs.liabilities.total + bs.equity.total, 3);
    }
    const bs = balanceSheet(db);
    const row = (id: string) => [...bs.assets.rows, ...bs.liabilities.rows].find((r) => r.id === id)?.amount ?? 0;
    close(row('receivables'), receivablesTotal(db));
    close(row('payables'), payablesTotal(db));
    close(row('inventory'), stockValuation(db).totals.value - sumOf(stockValuation(db).rows.filter((r) => r.qty < 0).map((r) => r.value)));
    const gl = generalLedger(db, YEAR);
    close(gl.totalDebit, gl.totalCredit, 3);
  });

  test('feeds, search and lookups', () => {
    const activity = recentActivity(db, 12);
    expect(activity).toHaveLength(12);
    for (let i = 1; i < activity.length; i++) expect(activity[i].date <= activity[i - 1].date).toBe(true);
    activity.forEach((a) => expect(a.route.startsWith('/')).toBe(true));
    const first = db.customers[0];
    const hit = globalSearch(db, first.name.slice(1, 6).toUpperCase());
    expect(hit.find((g) => g.kind === 'customers')?.results.some((r) => r.id === first.id)).toBe(true);
    expect(globalSearch(db, first.phone).length).toBeGreaterThan(0);
    expect(globalSearch(db, 'zzzz-nothing')).toEqual([]);
    expect(globalSearch(db, db.products[0].sku, 'products').every((g) => g.kind === 'products')).toBe(true);
    const next = nextNumber(db, 'invoice');
    expect(next.startsWith(db.business.invoicePrefix)).toBe(true);
    expect(db.invoices.some((i) => i.number === next)).toBe(false);
    expect(stockTrend(db, 6)).toHaveLength(6);
  });

  test('operational data is realistic', () => {
    expect(db.notifications.length).toBeGreaterThanOrEqual(12);
    const unread = db.notifications.filter((n) => !n.read).length;
    expect(unread).toBeGreaterThanOrEqual(5);
    expect(unread).toBeLessThanOrEqual(7);
    expect(db.syncQueue.filter((q) => q.entity === 'invoice')).toHaveLength(3);
    expect(db.syncQueue.filter((q) => q.entity === 'customer')).toHaveLength(2);
    expect(db.syncQueue.filter((q) => q.entity === 'payment')).toHaveLength(3);
    expect(db.syncConflicts).toHaveLength(3);
    expect(db.devices.filter((d) => d.current)).toHaveLength(1);
    expect(db.employees.filter((e) => e.status === 'invited')).toHaveLength(1);
    expect(db.invoices.some((i) => i.date === DEMO_TODAY && i.state === 'final')).toBe(true);
  });
});

function accountBalanceAt(db: Dataset, id: ID, date: string): number {
  const rows = accountTransactions(db, id).filter((r) => r.date <= date);
  return rows.length ? rows[rows.length - 1].balance : 0;
}

describe('Royal Electronics', () => {
  const db = seedDatasets['biz-royal'];
  test('shape', () => {
    expect(db.business.name).toBe('Royal Electronics');
    expect(db.warehouses).toHaveLength(2);
    expect(db.products.length).toBeGreaterThanOrEqual(34);
    expect(db.products.filter((p) => p.image === null)).toHaveLength(2);
    expect(db.products.filter((p) => p.variants)).toHaveLength(3);
    expect(db.products.some((p) => p.status === 'inactive')).toBe(true);
    expect(db.services).toHaveLength(6);
    expect(db.customers.length).toBeGreaterThanOrEqual(24);
    expect(db.customers.some((c) => c.name.length > 60)).toBe(true);
    expect(db.suppliers).toHaveLength(9);
    const supplierNames = new Set(db.suppliers.map((s) => s.name));
    expect(db.customers.some((c) => supplierNames.has(c.name))).toBe(false);
    expect(db.invoices.length).toBeGreaterThanOrEqual(180);
    expect(db.invoices.length).toBeLessThanOrEqual(260);
    expect(db.invoices.map((i) => i.number)).toEqual(db.invoices.map((_, n) => `INV-${String(n + 1).padStart(5, '0')}`));
    expect(db.invoices.filter((i) => i.state === 'draft')).toHaveLength(3);
    expect(db.invoices.filter((i) => i.state === 'cancelled')).toHaveLength(2);
    expect(Math.max(...db.invoices.map((i) => invoiceTotals(i).total))).toBeGreaterThanOrEqual(2_500_000);
    expect(db.invoices.some((i) => i.customerId === null)).toBe(true);
    expect(db.invoices.some((i) => i.source === 'pos')).toBe(true);
    expect(db.invoices.some((i) => i.discountPct > 0)).toBe(true);
    expect(db.invoices.some((i) => i.items.some((l) => l.discountPct > 0))).toBe(true);
    expect(db.invoices.some((i) => i.shipping > 0)).toBe(true);
    expect(db.invoices.some((i) => i.items.some((l) => l.kind === 'service'))).toBe(true);
    expect(db.invoices[0].date >= '2025-12-01').toBe(true);
    expect(db.purchases.length).toBeGreaterThanOrEqual(40);
    expect(db.purchases.length).toBeLessThanOrEqual(60);
    expect(db.purchases.filter((p) => p.state === 'draft')).toHaveLength(1);
    expect(db.returns.filter((r) => r.type === 'sale')).toHaveLength(5);
    expect(db.returns.filter((r) => r.type === 'purchase')).toHaveLength(3);
    expect(new Set(db.returns.map((r) => r.settlement))).toEqual(new Set(['balance', 'cash']));
    expect(db.stockAdjustments.length).toBeGreaterThanOrEqual(8);
    expect(new Set(db.stockAdjustments.map((a) => a.reason)).size).toBe(6);
    expect(db.stockTransfers.length).toBeGreaterThanOrEqual(4);
    expect(db.transfers.length).toBeGreaterThanOrEqual(6);
    expect(db.accounts).toHaveLength(5);
    expect(db.accountAdjustments.some((a) => a.type === 'deposit') && db.accountAdjustments.some((a) => a.type === 'withdrawal')).toBe(true);
    expect(db.quotations).toHaveLength(12);
    expect(db.audit.length).toBeGreaterThanOrEqual(28);
    expect(db.employees).toHaveLength(6);
    expect(new Set(db.employees.map((e) => e.role)).size).toBe(5);
    expect(db.devices).toHaveLength(3);
    expect(db.backups).toHaveLength(8);
    expect(db.syncHistory.length).toBeGreaterThanOrEqual(12);
    // payment shapes
    expect(db.payments.some((p) => p.allocations.length >= 2)).toBe(true);
    expect(db.payments.some((p) => p.direction === 'in' && p.allocations.length === 0 && p.status === 'completed')).toBe(true);
    expect(new Set(db.payments.map((p) => p.method)).size).toBe(5);
    expect(db.payments.some((p) => p.methodLabel?.startsWith('Cheque #'))).toBe(true);
    expect(db.expenses.some((e) => e.recurring)).toBe(true);
    expect(db.expenses.some((e) => e.hasReceipt) && db.expenses.some((e) => !e.hasReceipt)).toBe(true);
  });

  test('stock position at the demo date', () => {
    const low = lowStockProducts(db).length;
    const out = outOfStockProducts(db).length;
    expect(low).toBeGreaterThanOrEqual(5);
    expect(low).toBeLessThanOrEqual(7);
    expect(out).toBeGreaterThanOrEqual(2);
    expect(out).toBeLessThanOrEqual(3);
  });

  test('monthly sales stay in a plausible band (project month aside)', () => {
    const months = monthlySeries(db, 12);
    expect(months).toHaveLength(12);
    const typical = months.filter((m) => m.key !== '2026-08');
    typical.forEach((m) => {
      expect(m.sales).toBeGreaterThan(1_300_000);
      expect(m.sales).toBeLessThan(3_400_000);
    });
    expect(periodMetrics(db, YEAR).netProfit).toBeGreaterThan(0);
  });

  test('every status, type and action is represented', () => {
    const statuses = new Set<InvoiceStatus>(invoiceViews(db).map((v) => v.status));
    for (const s of ['draft', 'unpaid', 'partial', 'paid', 'overdue', 'cancelled'] as InvoiceStatus[]) expect(statuses.has(s)).toBe(true);
    const pstatuses = new Set(purchaseViews(db).map((v) => v.status));
    for (const s of ['draft', 'unpaid', 'partial', 'paid', 'overdue']) expect(pstatuses.has(s as never)).toBe(true);
    const quote = new Set<QuotationStatus>([...quotationViews(db).map((v) => v.status), ...db.quotations.map((q) => q.status)]);
    for (const s of ['draft', 'sent', 'accepted', 'rejected', 'expired', 'converted'] as QuotationStatus[]) expect(quote.has(s)).toBe(true);
    const converted = db.quotations.find((q) => q.status === 'converted')!;
    expect(db.invoices.some((i) => i.id === converted.convertedInvoiceId)).toBe(true);
    expect(quotationViews(db).some((v) => v.status === 'sent' && v.daysLeft >= 0 && v.daysLeft <= 3)).toBe(true);
    expect(db.quotations.some((q) => q.status === 'sent') && quotationViews(db).some((v) => v.quotation.status === 'sent' && v.status === 'expired')).toBe(true);
    const types = new Set<NotificationType>(db.notifications.map((n) => n.type));
    for (const t of ['overdue_invoice', 'upcoming_payment', 'low_stock', 'out_of_stock', 'expiring_quotation', 'recurring_expense', 'daily_summary', 'sync_complete', 'backup_status'] as NotificationType[]) expect(types.has(t)).toBe(true);
    const actions = new Set<AuditAction>(db.audit.map((a) => a.action));
    for (const a of ['invoice_created', 'invoice_cancelled', 'payment_received', 'purchase_recorded', 'expense_added', 'stock_adjusted', 'customer_edited', 'product_updated', 'settings_changed'] as AuditAction[]) expect(actions.has(a)).toBe(true);
    expect(db.audit.some((a) => a.changes && a.changes.length > 0)).toBe(true);
  });
});

describe('City General Store', () => {
  const db = seedDatasets['biz-city'];
  test('shape', () => {
    expect(db.business.defaultTaxRate).toBe(0);
    expect(db.business.invoicePrefix).toBe('CGS-');
    expect(db.warehouses.length).toBeGreaterThanOrEqual(1);
    expect(db.products.length).toBeGreaterThanOrEqual(26);
    expect(db.products.some((p) => p.batches?.some((b) => b.expiry <= '2026-12-15'))).toBe(true);
    expect(db.customers).toHaveLength(14);
    expect(db.suppliers).toHaveLength(6);
    expect(db.accounts).toHaveLength(3);
    expect(db.invoices.length).toBeGreaterThanOrEqual(120);
    expect(db.invoices.length).toBeLessThanOrEqual(210);
    expect(db.invoices.filter((i) => i.source === 'pos').length).toBeGreaterThan(db.invoices.length / 2);
    invoiceViews(db).forEach((v) => expect(v.totals.tax).toBe(0));
  });

  test('stock position at the demo date', () => {
    expect(lowStockProducts(db).length).toBeGreaterThanOrEqual(2);
    expect(lowStockProducts(db).length).toBeLessThanOrEqual(4);
    expect(outOfStockProducts(db)).toHaveLength(1);
  });

  test('October 2026 is a net loss while the year stays plausible', () => {
    const oct = periodMetrics(db, OCT);
    expect(oct.netProfit).toBeLessThan(0);
    expect(oct.sales).toBeGreaterThan(0);
    const monthly = monthlySeries(db, 12);
    expect(monthly.filter((m) => m.profit < 0).map((m) => m.key)).toContain('2026-10');
    expect(periodMetrics(db, YEAR).netProfit).toBeGreaterThan(-300_000);
    monthly.forEach((m) => {
      expect(m.sales).toBeGreaterThan(350_000);
      expect(m.sales).toBeLessThan(1_300_000);
    });
    expect(profitAndLoss(db, OCT).totals.netProfit).toBeLessThan(0);
  });
});

describe('empty dataset and periods', () => {
  const empty = createEmptyDataset(seedDatasets['biz-royal'].business);
  test('a brand-new business has defaults but no transactions', () => {
    expect(empty.invoices).toHaveLength(0);
    expect(empty.payments).toHaveLength(0);
    expect(empty.warehouses.filter((w) => w.isDefault)).toHaveLength(1);
    expect(empty.accounts[0]).toMatchObject({ type: 'cash', openingBalance: 0 });
    expect(empty.employees[0].role).toBe('owner');
    expect(empty.devices.filter((d) => d.current)).toHaveLength(1);
    expect(empty.units.length).toBeGreaterThan(3);
    expect(empty.expenseCategories.length).toBeGreaterThan(3);
    expect(totalFunds(empty)).toBe(0);
    expect(receivablesTotal(empty)).toBe(0);
    const snap = dashboardSnapshot(empty, 'month');
    expect(snap.metrics.current.sales).toBe(0);
    expect(snap.metrics.change.sales).toBeNull();
    expect(balanceSheet(empty).totals.balanced).toBe(true);
    expect(nextNumber(empty, 'invoice')).toBe('INV-00001');
  });

  test('period ranges', () => {
    expect(periodRange('today')).toEqual({ from: DEMO_TODAY, to: DEMO_TODAY });
    expect(periodRange('week')).toEqual({ from: '2026-11-22', to: DEMO_TODAY });
    expect(periodRange('month')).toEqual({ from: '2026-11-01', to: DEMO_TODAY });
    expect(periodRange('year')).toEqual({ from: '2025-12-01', to: DEMO_TODAY });
    expect(periodRange('custom')).toEqual(periodRange('month'));
    expect(previousRange(periodRange('month'))).toEqual({ from: '2026-10-01', to: '2026-10-28' });
    expect(previousRange(periodRange('week'))).toEqual({ from: '2026-11-15', to: '2026-11-21' });
    expect(previousRange({ from: '2026-10-01', to: '2026-10-31' })).toEqual({ from: '2026-09-01', to: '2026-09-30' });
    expect(previousRange(periodRange('year'))).toEqual({ from: '2024-12-01', to: '2025-11-28' });
  });
});
