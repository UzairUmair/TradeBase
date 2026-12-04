/**
 * Metric definitions (all exclude drafts, cancelled documents and reversed payments):
 *  sales          Σ taxable amount (after discounts, tax and shipping/other charges excluded) of final
 *                 invoices dated in range, minus sale-return subtotals dated in range.
 *  salesInclTax   Σ invoice totals (tax and charges included) minus sale-return totals.
 *  taxCollected   Σ invoice tax minus sale-return tax.
 *  chargesCollected  Shipping and other charges billed. Pass-through: not income, not in any profit figure.
 *  purchases      Σ taxable amount of final purchases minus purchase-return subtotals.
 *  cogs           Σ qty × product.purchasePrice of sold product lines, minus restocked sale returns.
 *                 Services have no COGS.
 *  grossProfit    sales − cogs.            netProfit  grossProfit − expenses.
 *  cashReceived   Σ completed incoming payments.
 *  cashPaid       Σ completed outgoing payments + expenses + cash refunds to customers − cash refunds from suppliers.
 *  netCashFlow    cashReceived − cashPaid (operating; owner deposits/withdrawals and transfers excluded).
 *  avgOrderValue  sales ÷ invoiceCount (gross of returns' effect on count).
 */
import type { Dataset, DateRange, ID, ISODate, PeriodKey } from '@/types';
import { docTotals, percentChange, ratio, returnTotals, sum } from '@/utils/calc';
import { DEMO_TODAY, addDays, diffDays, formatDayMonth } from '@/utils/format';
import { addMonths, monthEnd, monthKey, monthLabel, monthStart } from '../dates';
import { WALK_IN_LABEL, indexOf, memo } from './core';
import { invoiceViews } from './documents';
import { inventorySummary, lowStockProducts, outOfStockProducts } from './inventory';
import { PAYMENT_METHOD_LABELS } from './labels';
import { payablesTotal, receivablesTotal } from './parties';
import { totalFunds } from './accounts';
import { inRange, periodRange, previousRange } from './periods';
import { byRange, saleReturnLines, salesLines } from './sales';
import { todayLocal } from '@/utils/localDate';
import { expenseEffects } from './expenses';

export interface DayAgg {
  sales: number;
  salesInclTax: number;
  taxCollected: number;
  chargesCollected: number;
  purchases: number;
  cogs: number;
  expenses: number;
  otherIncome: number;
  cashReceived: number;
  cashPaid: number;
  invoiceCount: number;
}
const zeroDay = (): DayAgg => ({ sales: 0, salesInclTax: 0, taxCollected: 0, chargesCollected: 0, purchases: 0, cogs: 0, expenses: 0, otherIncome: 0, cashReceived: 0, cashPaid: 0, invoiceCount: 0 });

/** One pass over every document, bucketed by day; all period figures sum these. */
export const dailyAggregates = memo((db): Map<ISODate, DayAgg> => {
  const days = new Map<ISODate, DayAgg>();
  const day = (d: ISODate) => {
    let a = days.get(d);
    if (!a) days.set(d, (a = zeroDay()));
    return a;
  };
  for (const inv of db.invoices) {
    if (inv.state !== 'final') continue;
    const t = docTotals(inv);
    const a = day(inv.date);
    a.sales += t.taxable;
    a.salesInclTax += t.total;
    a.taxCollected += t.tax;
    a.chargesCollected += t.shipping + t.otherCharges;
    a.invoiceCount += 1;
  }
  for (const l of salesLines(db)) day(l.date).cogs += l.cost;
  for (const r of db.returns) {
    const t = returnTotals(r.items, r.taxRate);
    const a = day(r.date);
    if (r.type === 'sale') {
      a.sales -= t.subtotal;
      a.salesInclTax -= t.total;
      a.taxCollected -= t.tax;
      if (r.settlement === 'cash') a.cashPaid += t.total;
    } else {
      a.purchases -= t.subtotal;
      if (r.settlement === 'cash') a.cashPaid -= t.total;
    }
  }
  for (const l of saleReturnLines(db)) day(l.date).cogs -= l.restockedCost;
  for (const p of db.purchases) if (p.state === 'final') day(p.date).purchases += docTotals(p).taxable;
  for (const e of db.expenses) {
    for (const effect of expenseEffects(e)) {
      day(effect.date).expenses += effect.amount;
      day(effect.date).cashPaid += effect.amount;
    }
  }
  for (const p of db.payments) {
    if (p.status !== 'completed' || p.kind === 'opening_advance_application') continue;
    if (p.direction === 'in') day(p.date).cashReceived += p.amount;
    else day(p.date).cashPaid += p.amount;
  }
  if (db.persistedLedgerEntries) {
    // Historical profits use posted costs and discounts, never today's catalog prices.
    for (const a of days.values()) { a.sales = 0; a.cogs = 0; a.expenses = 0; a.taxCollected = 0; a.otherIncome = 0; }
    for (const line of db.persistedLedgerEntries) {
      const a = day(line.date);
      const debit = (line.debitMinor - line.creditMinor) / 100;
      if (['sales_revenue', 'service_revenue', 'sales_returns'].includes(line.accountKey)) a.sales -= debit;
      else if (line.accountType === 'income') a.otherIncome -= debit;
      else if (line.accountKey === 'cost_of_goods_sold') a.cogs += debit;
      else if (line.accountType === 'expense') a.expenses += debit;
      if (line.accountKey === 'sales_tax_payable') a.taxCollected -= debit;
    }
  }
  return days;
});

const sumDays = (db: Dataset, range: DateRange): DayAgg => {
  const t = zeroDay();
  for (const [d, a] of dailyAggregates(db)) {
    if (!inRange(d, range)) continue;
    (Object.keys(t) as (keyof DayAgg)[]).forEach((k) => (t[k] += a[k]));
  }
  return t;
};

export interface PeriodMetrics {
  sales: number;
  salesInclTax: number;
  taxCollected: number;
  chargesCollected: number;
  purchases: number;
  cogs: number;
  grossProfit: number;
  expenses: number;
  netProfit: number;
  grossMarginPct: number;
  netMarginPct: number;
  cashReceived: number;
  cashPaid: number;
  netCashFlow: number;
  invoiceCount: number;
  avgOrderValue: number;
  newCustomers: number;
}

export const periodMetrics = byRange((db, range): PeriodMetrics => {
  const a = sumDays(db, range);
  const grossProfit = a.sales - a.cogs;
  const netProfit = grossProfit - a.expenses + a.otherIncome;
  return {
    sales: a.sales,
    salesInclTax: a.salesInclTax,
    taxCollected: a.taxCollected,
    chargesCollected: a.chargesCollected,
    purchases: a.purchases,
    cogs: a.cogs,
    grossProfit,
    expenses: a.expenses,
    netProfit,
    grossMarginPct: ratio(grossProfit, a.sales) * 100,
    netMarginPct: ratio(netProfit, a.sales) * 100,
    cashReceived: a.cashReceived,
    cashPaid: a.cashPaid,
    netCashFlow: a.cashReceived - a.cashPaid,
    invoiceCount: a.invoiceCount,
    avgOrderValue: ratio(a.sales, a.invoiceCount),
    newCustomers: db.customers.filter((c) => inRange(c.createdAt, range)).length,
  };
});

export interface MetricsWithChange {
  range: DateRange;
  previousRange: DateRange;
  current: PeriodMetrics;
  previous: PeriodMetrics;
  /** Percent change versus the previous range; `null` when there is nothing to compare against. */
  change: Record<keyof PeriodMetrics, number | null>;
}

export const metricsWithChange = byRange((db, range): MetricsWithChange => {
  const prev = previousRange(range);
  const current = periodMetrics(db, range);
  const previous = periodMetrics(db, prev);
  const change = {} as Record<keyof PeriodMetrics, number | null>;
  (Object.keys(current) as (keyof PeriodMetrics)[]).forEach((k) => (change[k] = percentChange(current[k], previous[k])));
  return { range, previousRange: prev, current, previous, change };
});

export interface DashboardSnapshot {
  period: PeriodKey;
  range: DateRange;
  metrics: MetricsWithChange;
  receivables: number;
  payables: number;
  totals: { customers: number; suppliers: number; products: number; invoices: number };
  lowStockCount: number;
  outOfStockCount: number;
  overdueInvoiceCount: number;
  overdueInvoiceAmount: number;
  totalFunds: number;
  inventoryValue: number;
}

export const dashboardSnapshot = (db: Dataset, period: PeriodKey, selectedRange?: DateRange): DashboardSnapshot => {
  const range = selectedRange ?? periodRange(period, db.persistedInventory ? todayLocal() : DEMO_TODAY);
  const overdue = invoiceViews(db).filter((v) => v.status === 'overdue');
  return {
    period,
    range,
    metrics: metricsWithChange(db, range),
    receivables: receivablesTotal(db),
    payables: payablesTotal(db),
    totals: {
      customers: db.customers.length,
      suppliers: db.suppliers.length,
      products: db.products.length,
      invoices: db.invoices.filter((i) => i.state === 'final').length,
    },
    lowStockCount: lowStockProducts(db).length,
    outOfStockCount: outOfStockProducts(db).length,
    overdueInvoiceCount: overdue.length,
    overdueInvoiceAmount: sum(overdue.map((v) => v.balance)),
    totalFunds: totalFunds(db),
    inventoryValue: inventorySummary(db).totalValue,
  };
};

// ---------- time series ----------

export type Bucket = 'day' | 'week' | 'month';
export interface SeriesPoint {
  key: string;
  label: string;
  from: ISODate;
  to: ISODate;
  sales: number;
  /** Net profit: sales − cogs − expenses. */
  profit: number;
  orders: number;
  purchases: number;
  expenses: number;
  cashIn: number;
  cashOut: number;
}

export const autoBucket = (range: DateRange): Bucket => {
  const days = diffDays(range.to, range.from) + 1;
  return days <= 31 ? 'day' : days <= 120 ? 'week' : 'month';
};

export const timeSeries = (db: Dataset, range: DateRange, bucket: Bucket = autoBucket(range)): SeriesPoint[] => {
  const windows: { key: string; label: string; from: ISODate; to: ISODate }[] = [];
  if (bucket === 'day') {
    for (let d = range.from; d <= range.to; d = addDays(d, 1)) windows.push({ key: d, label: formatDayMonth(d), from: d, to: d });
  } else if (bucket === 'week') {
    for (let d = range.from; d <= range.to; d = addDays(d, 7)) {
      const to = addDays(d, 6) > range.to ? range.to : addDays(d, 6);
      windows.push({ key: d, label: formatDayMonth(d), from: d, to });
    }
  } else {
    for (let d = range.from; d <= range.to; d = addDays(monthEnd(d), 1)) {
      const to = monthEnd(d) > range.to ? range.to : monthEnd(d);
      windows.push({ key: monthKey(d), label: monthLabel(d), from: d, to });
    }
  }
  const days = dailyAggregates(db);
  return windows.map((w) => {
    const t = zeroDay();
    for (let d = w.from; d <= w.to; d = addDays(d, 1)) {
      const a = days.get(d);
      if (a) (Object.keys(t) as (keyof DayAgg)[]).forEach((k) => (t[k] += a[k]));
    }
    return { ...w, sales: t.sales, profit: t.sales - t.cogs - t.expenses + t.otherIncome, orders: t.invoiceCount, purchases: t.purchases, expenses: t.expenses, cashIn: t.cashReceived, cashOut: t.cashPaid };
  });
};

/** Last `months` calendar months ending with the current (month-to-date) one. */
export const monthlySeries = (db: Dataset, months = 6): SeriesPoint[] =>
  timeSeries(db, { from: monthStart(addMonths(DEMO_TODAY, -(months - 1))), to: DEMO_TODAY }, 'month');

// ---------- breakdowns ----------

export interface BreakdownRow {
  id: string;
  label: string;
  value: number;
  /** 0–1; rows sum to 1 when the total is positive. */
  share: number;
  count: number;
}

const toRows = (m: Map<string, { label: string; value: number; docs: Set<string> | number }>): BreakdownRow[] => {
  const rows = [...m.entries()].filter(([, v]) => Math.abs(v.value) > 1e-9);
  const total = sum(rows.map(([, v]) => v.value));
  return rows
    .map(([id, v]) => ({ id, label: v.label, value: v.value, share: total > 0 ? v.value / total : 0, count: typeof v.docs === 'number' ? v.docs : v.docs.size }))
    .sort((a, b) => b.value - a.value);
};

type Acc = Map<string, { label: string; value: number; docs: Set<string> | number }>;
const bump = (m: Acc, id: string, label: string, value: number, doc?: string) => {
  const e = m.get(id) ?? { label, value: 0, docs: new Set<string>() };
  e.value += value;
  if (doc && e.docs instanceof Set) e.docs.add(doc);
  m.set(id, e);
};

/** Invoices touched per category. Totals match `periodMetrics().sales`. */
export const salesByCategory = byRange((db, range): BreakdownRow[] => {
  const ix = indexOf(db);
  const m: Acc = new Map();
  const catOf = (kind: 'product' | 'service', id: ID) => (kind === 'product' ? ix.products.get(id)?.categoryId : ix.services.get(id)?.categoryId);
  const put = (kind: 'product' | 'service', refId: ID, value: number, doc?: string) => {
    const cid = catOf(kind, refId) ?? 'none';
    bump(m, cid, ix.categories.get(cid)?.name ?? 'Uncategorised', value, doc);
  };
  for (const l of salesLines(db)) if (inRange(l.date, range)) put(l.kind, l.refId, l.net, l.invoiceId);
  for (const l of saleReturnLines(db)) if (inRange(l.date, range)) put('product', l.productId, -l.subtotal);
  return toRows(m);
});

export const salesByCustomer = byRange((db, range): BreakdownRow[] => {
  const ix = indexOf(db);
  const m: Acc = new Map();
  const put = (cid: ID | null, value: number, doc?: string) =>
    bump(m, cid ?? 'walk-in', cid ? ix.customers.get(cid)?.name ?? 'Unknown customer' : WALK_IN_LABEL, value, doc);
  for (const l of salesLines(db)) if (inRange(l.date, range)) put(l.customerId, l.net, l.invoiceId);
  for (const l of saleReturnLines(db)) if (inRange(l.date, range)) put(l.partyId, -l.subtotal);
  return toRows(m);
});

export const salesByProduct = byRange((db, range): BreakdownRow[] => {
  const ix = indexOf(db);
  const m: Acc = new Map();
  for (const l of salesLines(db)) {
    if (!inRange(l.date, range)) continue;
    const name = (l.kind === 'product' ? ix.products.get(l.refId)?.name : ix.services.get(l.refId)?.name) ?? 'Unknown item';
    bump(m, l.refId, name, l.net, l.invoiceId);
  }
  for (const l of saleReturnLines(db)) if (inRange(l.date, range)) bump(m, l.productId, ix.products.get(l.productId)?.name ?? 'Unknown item', -l.subtotal);
  return toRows(m);
});

/** By payments received; totals match `periodMetrics().cashReceived`. */
export const salesByPaymentMethod = byRange((db, range): BreakdownRow[] => {
  const m: Acc = new Map();
  for (const p of db.payments) {
    if (p.direction === 'in' && p.status === 'completed' && p.kind !== 'opening_advance_application' && inRange(p.date, range)) bump(m, p.method, PAYMENT_METHOD_LABELS[p.method], p.amount, p.id);
  }
  return toRows(m);
});

export const expensesByCategory = byRange((db, range): BreakdownRow[] => {
  const ix = indexOf(db);
  const m: Acc = new Map();
  for (const e of db.expenses) for (const effect of expenseEffects(e)) if (inRange(effect.date, range)) bump(m, e.categoryId, ix.expenseCategories.get(e.categoryId)?.name ?? 'Other', effect.amount, e.id);
  return toRows(m);
});

export const expensesByAccount = byRange((db, range): BreakdownRow[] => {
  const ix = indexOf(db);
  const m: Acc = new Map();
  for (const e of db.expenses) for (const effect of expenseEffects(e)) if (inRange(effect.date, range)) bump(m, e.accountId, ix.accounts.get(e.accountId)?.name ?? 'Account', effect.amount, e.id);
  return toRows(m);
});
