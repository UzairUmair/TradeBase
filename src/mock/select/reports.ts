import type { Account, Category, Dataset, DateRange, ID, ISODate, Product, Unit } from '@/types';
import { docTotals, percentChange, ratio, returnTotals, sum } from '@/utils/calc';
import { DEMO_TODAY, addDays } from '@/utils/format';
import { OPENING_DATE } from '../constants';
import { addMonths, monthKey, monthStart } from '../dates';
import { accountBalanceAsOf, accountTransactions } from './accounts';
import { WALK_IN_LABEL, indexOf, memoBy } from './core';
import { invoiceTotals } from './documents';
import { productViews, stockLevelsAsOf } from './inventory';
import { periodMetrics, monthlySeries } from './metrics';
import { receivablesTotal, payablesTotal } from './parties';
import { inRange, previousRange, rangeDays } from './periods';
import { byRange, saleReturnLines, salesLines } from './sales';
import { expenseEffects } from './expenses';

// ---------- profit & loss ----------

export interface PnLRow { id: string; label: string; amount: number; previous: number; change: number | null }
export interface PnLSection { id: 'revenue' | 'cogs' | 'expenses'; title: string; rows: PnLRow[]; total: number; previousTotal: number }
export interface PnLTotals { revenue: number; cogs: number; grossProfit: number; expenses: number; netProfit: number }
export interface ProfitAndLoss {
  range: DateRange;
  previousRange: DateRange;
  sections: PnLSection[];
  totals: PnLTotals;
  previousTotals: PnLTotals;
}

const pnlParts = (db: Dataset, range: DateRange) => {
  let product = 0, service = 0;
  for (const l of salesLines(db)) {
    if (!inRange(l.date, range)) continue;
    if (l.kind === 'product') product += l.net;
    else service += l.net;
  }
  const returns = sum(saleReturnLines(db).filter((l) => inRange(l.date, range)).map((l) => l.subtotal));
  const expenses = new Map<ID, number>();
  for (const e of db.expenses) for (const effect of expenseEffects(e)) if (inRange(effect.date, range)) expenses.set(e.categoryId, (expenses.get(e.categoryId) ?? 0) + effect.amount);
  return { product, service, returns, cogs: periodMetrics(db, range).cogs, expenses };
};

export const profitAndLoss = byRange((db, range): ProfitAndLoss => {
  const prev = previousRange(range);
  const cur = pnlParts(db, range);
  const old = pnlParts(db, prev);
  const ix = indexOf(db);
  const row = (id: string, label: string, amount: number, previous: number): PnLRow => ({ id, label, amount, previous, change: percentChange(amount, previous) });
  const revenueRows = [
    row('product-sales', 'Product sales', cur.product, old.product),
    row('service-income', 'Service income', cur.service, old.service),
    row('sales-returns', 'Less: sales returns', -cur.returns, -old.returns),
  ];
  const catIds = [...new Set([...cur.expenses.keys(), ...old.expenses.keys()])];
  const expenseRows = catIds
    .map((id) => row(id, ix.expenseCategories.get(id)?.name ?? 'Other', cur.expenses.get(id) ?? 0, old.expenses.get(id) ?? 0))
    .sort((a, b) => b.amount - a.amount);
  const section = (id: PnLSection['id'], title: string, rows: PnLRow[]): PnLSection => ({ id, title, rows, total: sum(rows.map((r) => r.amount)), previousTotal: sum(rows.map((r) => r.previous)) });
  const sections = [
    section('revenue', 'Revenue', revenueRows),
    section('cogs', 'Cost of goods sold', [row('cogs', 'Cost of goods sold', cur.cogs, old.cogs)]),
    section('expenses', 'Operating expenses', expenseRows),
  ];
  const totals = (s: 'total' | 'previousTotal'): PnLTotals => {
    const revenue = sections[0][s], cogs = sections[1][s], expenses = sections[2][s];
    return { revenue, cogs, grossProfit: revenue - cogs, expenses, netProfit: revenue - cogs - expenses };
  };
  return { range, previousRange: prev, sections, totals: totals('total'), previousTotals: totals('previousTotal') };
});

// ---------- cash flow ----------

export interface CashFlowRow { id: string; label: string; amount: number }
export interface CashFlow {
  range: DateRange;
  openingBalance: number;
  inflows: CashFlowRow[];
  outflows: CashFlowRow[];
  totalIn: number;
  totalOut: number;
  net: number;
  closingBalance: number;
  /** Per account, transfers included, so each closing figure matches the account balance. */
  accounts: { account: Account; opening: number; moneyIn: number; moneyOut: number; closing: number }[];
}

const INFLOW_LABELS: Record<string, string> = { receipt: 'Customer receipts', refund: 'Supplier refunds', deposit: 'Owner deposits', opening: 'Opening balances' };
const OUTFLOW_LABELS: Record<string, string> = { supplier_payment: 'Supplier payments', expense: 'Operating expenses', refund: 'Customer refunds', withdrawal: 'Owner withdrawals' };

/** Transfers between accounts net to zero overall and are left out of the inflow/outflow rows. */
export const cashFlow = byRange((db, range): CashFlow => {
  const before = addDays(range.from, -1);
  const inflow = new Map<string, number>();
  const outflow = new Map<string, number>();
  const accounts = db.accounts.map((account) => {
    const rows = accountTransactions(db, account.id).filter((r) => inRange(r.date, range));
    let moneyIn = 0, moneyOut = 0;
    for (const r of rows) {
      const transfer = r.kind === 'transfer_in' || r.kind === 'transfer_out';
      if (r.direction === 'in') {
        moneyIn += r.amount;
        if (!transfer) inflow.set(r.kind, (inflow.get(r.kind) ?? 0) + r.amount);
      } else {
        moneyOut += r.amount;
        if (!transfer) outflow.set(r.kind, (outflow.get(r.kind) ?? 0) + r.amount);
      }
    }
    return { account, opening: accountBalanceAsOf(db, account.id, before), moneyIn, moneyOut, closing: accountBalanceAsOf(db, account.id, range.to) };
  });
  const toRows = (m: Map<string, number>, labels: Record<string, string>): CashFlowRow[] =>
    [...m.entries()].map(([id, amount]) => ({ id, label: labels[id] ?? id, amount })).sort((a, b) => b.amount - a.amount);
  const inflows = toRows(inflow, INFLOW_LABELS);
  const outflows = toRows(outflow, OUTFLOW_LABELS);
  const totalIn = sum(inflows.map((r) => r.amount));
  const totalOut = sum(outflows.map((r) => r.amount));
  return {
    range,
    openingBalance: sum(accounts.map((a) => a.opening)),
    inflows,
    outflows,
    totalIn,
    totalOut,
    net: totalIn - totalOut,
    closingBalance: sum(accounts.map((a) => a.closing)),
    accounts,
  };
});

// ---------- balance sheet ----------

const positions = memoBy((db, asOf) => {
  const paid = new Map<ID, number>();
  const unallocIn = new Map<ID, number>();
  const unallocOut = new Map<ID, number>();
  for (const p of db.payments) {
    if (p.status !== 'completed' || p.date > asOf) continue;
    let allocated = 0;
    for (const a of p.allocations) {
      paid.set(a.docId, (paid.get(a.docId) ?? 0) + a.amount);
      allocated += a.amount;
    }
    if (p.partyId) {
      const m = p.direction === 'in' ? unallocIn : unallocOut;
      m.set(p.partyId, (m.get(p.partyId) ?? 0) + p.amount - allocated);
    }
  }
  const balRet = new Map<ID, number>();
  for (const r of db.returns) {
    if (r.settlement === 'balance' && r.date <= asOf) balRet.set(r.originalId, (balRet.get(r.originalId) ?? 0) + returnTotals(r.items, r.taxRate).total);
  }
  const open = (id: ID, total: number) => Math.max(0, total - (paid.get(id) ?? 0) - (balRet.get(id) ?? 0));
  const invOpen = new Map<ID, number>();
  for (const i of db.invoices) if (i.state === 'final' && i.date <= asOf && i.customerId) invOpen.set(i.customerId, (invOpen.get(i.customerId) ?? 0) + open(i.id, invoiceTotals(i).total));
  const purOpen = new Map<ID, number>();
  for (const p of db.purchases) if (p.state === 'final' && p.date <= asOf) purOpen.set(p.supplierId, (purOpen.get(p.supplierId) ?? 0) + open(p.id, docTotals(p).total));
  let receivables = 0, advances = 0, payables = 0, supplierAdvances = 0;
  for (const c of db.customers) {
    const u = unallocIn.get(c.id) ?? 0;
    receivables += Math.max(0, c.openingBalance - u) + (invOpen.get(c.id) ?? 0);
    advances += Math.max(0, u - c.openingBalance);
  }
  for (const s of db.suppliers) {
    const u = unallocOut.get(s.id) ?? 0;
    payables += Math.max(0, s.openingBalance - u) + (purOpen.get(s.id) ?? 0);
    supplierAdvances += Math.max(0, u - s.openingBalance);
  }
  return { receivables, advances, payables, supplierAdvances };
});

export interface BalanceSheetRow { id: string; label: string; amount: number }
export interface BalanceSheetSection { title: string; rows: BalanceSheetRow[]; total: number }
export interface BalanceSheet {
  asOf: ISODate;
  assets: BalanceSheetSection;
  liabilities: BalanceSheetSection;
  equity: BalanceSheetSection;
  totals: { assets: number; liabilitiesAndEquity: number; balanced: boolean };
}

/**
 * Sales tax payable = tax collected − tax paid on purchases (net of returns); a negative result is shown as a
 * receivable. Equity is the balancing figure: retained profit since the opening date, plus derived owner's capital
 * (opening position, owner deposits/withdrawals, shipping and other charges collected).
 */
export const balanceSheet = (db: Dataset, asOf: ISODate = DEMO_TODAY): BalanceSheet => {
  const pos = positions(db, asOf);
  const cashRows = db.accounts.map((a) => ({ id: `acct-${a.id}`, label: a.name, amount: accountBalanceAsOf(db, a.id, asOf) }));
  const levels = stockLevelsAsOf(db, asOf);
  const inventory = sum(db.products.map((p) => Math.max(0, levels[p.id] ?? 0) * p.purchasePrice));
  let outTax = 0, inTax = 0;
  for (const i of db.invoices) if (i.state === 'final' && i.date <= asOf) outTax += invoiceTotals(i).tax;
  for (const p of db.purchases) if (p.state === 'final' && p.date <= asOf) inTax += docTotals(p).tax;
  for (const r of db.returns) {
    if (r.date > asOf) continue;
    const tax = returnTotals(r.items, r.taxRate).tax;
    if (r.type === 'sale') outTax -= tax;
    else inTax -= tax;
  }
  const netTax = outTax - inTax;

  const assetRows: BalanceSheetRow[] = [
    ...cashRows,
    { id: 'receivables', label: 'Accounts receivable', amount: pos.receivables },
    { id: 'inventory', label: 'Inventory (at cost)', amount: inventory },
    ...(pos.supplierAdvances > 0 ? [{ id: 'supplier-advances', label: 'Advances paid to suppliers', amount: pos.supplierAdvances }] : []),
    ...(netTax < 0 ? [{ id: 'tax-receivable', label: 'Sales tax receivable', amount: -netTax }] : []),
  ];
  const liabilityRows: BalanceSheetRow[] = [
    { id: 'payables', label: 'Accounts payable', amount: pos.payables },
    { id: 'advances', label: 'Customer advances', amount: pos.advances },
    ...(netTax > 0 ? [{ id: 'tax-payable', label: 'Sales tax payable', amount: netTax }] : []),
  ];
  const assets = sum(assetRows.map((r) => r.amount));
  const liabilities = sum(liabilityRows.map((r) => r.amount));
  const retained = periodMetrics(db, { from: OPENING_DATE, to: asOf }).netProfit;
  const equityRows: BalanceSheetRow[] = [
    { id: 'capital', label: "Owner's capital (derived)", amount: assets - liabilities - retained },
    { id: 'retained', label: 'Retained profit (to date)', amount: retained },
  ];
  const equity = sum(equityRows.map((r) => r.amount));
  return {
    asOf,
    assets: { title: 'Assets', rows: assetRows, total: assets },
    liabilities: { title: 'Liabilities', rows: liabilityRows, total: liabilities },
    equity: { title: 'Equity', rows: equityRows, total: equity },
    totals: { assets, liabilitiesAndEquity: liabilities + equity, balanced: Math.abs(assets - liabilities - equity) < 0.5 },
  };
};

// ---------- general ledger ----------

export interface GLRow {
  id: string;
  /** Rows of one journal entry share this id. */
  entryId: string;
  date: ISODate;
  ref: string;
  refRoute?: string;
  account: string;
  description: string;
  debit: number;
  credit: number;
}
export interface GeneralLedger { range: DateRange; rows: GLRow[]; totalDebit: number; totalCredit: number }

export const generalLedger = byRange((db, range): GeneralLedger => {
  const ix = indexOf(db);
  const rows: GLRow[] = [];
  let seq = 0;
  const post = (entryId: string, date: ISODate, ref: string, refRoute: string | undefined, description: string, lines: [string, number, number][]) => {
    if (!inRange(date, range)) return;
    seq += 1;
    lines.filter((l) => l[1] !== 0 || l[2] !== 0).forEach(([account, debit, credit], n) => {
      rows.push({ id: `gl-${seq}-${n}`, entryId, date, ref, refRoute, account, description, debit, credit });
    });
  };
  const acct = (id: ID) => ix.accounts.get(id)?.name ?? 'Account';
  const cogsOf = new Map<ID, number>();
  for (const l of salesLines(db)) cogsOf.set(l.invoiceId, (cogsOf.get(l.invoiceId) ?? 0) + l.cost);

  for (const i of db.invoices) {
    if (i.state !== 'final') continue;
    const t = invoiceTotals(i);
    const who = i.customerId ? ix.customers.get(i.customerId)?.name ?? '' : WALK_IN_LABEL;
    const cogs = cogsOf.get(i.id) ?? 0;
    post(i.id, i.date, i.number, `/invoices/${i.id}`, `Sale to ${who}`, [
      ['Accounts Receivable', t.total, 0], ['Sales', 0, t.taxable], ['Sales Tax Payable', 0, t.tax], ['Shipping & Other Charges', 0, t.shipping + t.otherCharges],
      ['Cost of Goods Sold', cogs, 0], ['Inventory', 0, cogs],
    ]);
  }
  for (const p of db.purchases) {
    if (p.state !== 'final') continue;
    const t = docTotals(p);
    post(p.id, p.date, p.number, `/purchases/${p.id}`, `Purchase from ${ix.suppliers.get(p.supplierId)?.name ?? ''}`, [
      ['Inventory', t.taxable + t.shipping + t.otherCharges, 0], ['Input Sales Tax', t.tax, 0], ['Accounts Payable', 0, t.total],
    ]);
  }
  for (const r of db.returns) {
    const t = returnTotals(r.items, r.taxRate);
    const route = `/returns/${r.id}`;
    if (r.type === 'sale') {
      const restocked = sum(r.items.filter((it) => it.restock).map((it) => it.qty * (ix.products.get(it.productId)?.purchasePrice ?? 0)));
      post(r.id, r.date, r.number, route, 'Sales return', [
        ['Sales Returns', t.subtotal, 0], ['Sales Tax Payable', t.tax, 0], ['Accounts Receivable', 0, t.total], ['Inventory', restocked, 0], ['Cost of Goods Sold', 0, restocked],
      ]);
      if (r.settlement === 'cash' && r.accountId) post(`${r.id}-refund`, r.date, r.number, route, 'Cash refund to customer', [['Accounts Receivable', t.total, 0], [acct(r.accountId), 0, t.total]]);
    } else {
      post(r.id, r.date, r.number, route, 'Purchase return', [['Accounts Payable', t.total, 0], ['Inventory', 0, t.subtotal], ['Input Sales Tax', 0, t.tax]]);
      if (r.settlement === 'cash' && r.accountId) post(`${r.id}-refund`, r.date, r.number, route, 'Cash refund from supplier', [[acct(r.accountId), t.total, 0], ['Accounts Payable', 0, t.total]]);
    }
  }
  for (const p of db.payments) {
    if (p.status !== 'completed') continue;
    const route = `/payments/${p.id}`;
    if (p.direction === 'in') post(p.id, p.date, p.number, route, `Receipt from ${p.partyId ? ix.customers.get(p.partyId)?.name ?? '' : WALK_IN_LABEL}`, [[acct(p.accountId), p.amount, 0], ['Accounts Receivable', 0, p.amount]]);
    else post(p.id, p.date, p.number, route, `Payment to ${p.partyId ? ix.suppliers.get(p.partyId)?.name ?? '' : 'supplier'}`, [['Accounts Payable', p.amount, 0], [acct(p.accountId), 0, p.amount]]);
  }
  for (const e of db.expenses) {
    for (const effect of expenseEffects(e)) {
      const amount = Math.abs(effect.amount); const reversal = effect.amount < 0;
      post(reversal ? `${e.id}-reversal` : e.id, effect.date, e.number, `/expenses/${e.id}`, `${reversal ? 'Reversal: ' : ''}${e.title}`, [[ix.expenseCategories.get(e.categoryId)?.name ?? 'Expenses', reversal ? 0 : amount, reversal ? amount : 0], [acct(e.accountId), reversal ? amount : 0, reversal ? 0 : amount]]);
    }
  }
  for (const t of db.transfers) post(t.id, t.date, t.number, `/accounts/${t.toAccountId}`, t.note || 'Account transfer', [[acct(t.toAccountId), t.amount, 0], [acct(t.fromAccountId), 0, t.amount]]);
  for (const a of db.accountAdjustments) {
    const lines: [string, number, number][] = a.type === 'deposit'
      ? [[acct(a.accountId), a.amount, 0], ["Owner's Capital", 0, a.amount]]
      : [["Owner's Drawings", a.amount, 0], [acct(a.accountId), 0, a.amount]];
    post(a.id, a.date, a.number, `/accounts/${a.accountId}`, a.note || (a.type === 'deposit' ? 'Owner deposit' : 'Owner withdrawal'), lines);
  }
  rows.sort((a, b) => a.date.localeCompare(b.date) || Number(a.id.split('-')[1]) - Number(b.id.split('-')[1]) || a.id.localeCompare(b.id));
  return { range, rows, totalDebit: sum(rows.map((r) => r.debit)), totalCredit: sum(rows.map((r) => r.credit)) };
});

// ---------- stock valuation ----------

export interface StockValuationRow {
  product: Product;
  category: Category | null;
  unit: Unit | null;
  qty: number;
  cost: number;
  /** qty × purchase price. */
  value: number;
  retailValue: number;
  potentialProfit: number;
}
export interface StockValuation {
  rows: StockValuationRow[];
  totals: { qty: number; value: number; retailValue: number; potentialProfit: number };
}

export const stockValuation = (db: Dataset): StockValuation => {
  const rows = productViews(db)
    .map((v) => ({
      product: v.product, category: v.category, unit: v.unit, qty: v.stock, cost: v.product.purchasePrice, value: v.stockValue,
      retailValue: v.stock * v.product.retailPrice, potentialProfit: v.stock * (v.product.retailPrice - v.product.purchasePrice),
    }))
    .sort((a, b) => b.value - a.value);
  return {
    rows,
    totals: { qty: sum(rows.map((r) => r.qty)), value: sum(rows.map((r) => r.value)), retailValue: sum(rows.map((r) => r.retailValue)), potentialProfit: sum(rows.map((r) => r.potentialProfit)) },
  };
};

// ---------- targets & performance ----------

export interface SalesTargetRow { key: string; label: string; target: number; actual: number; achievementPct: number; isCurrent: boolean }

/** Mock targets: the business's average month, nudged up 2% a month and rounded to 50,000. */
export const salesTargets = (db: Dataset): SalesTargetRow[] => {
  const all = monthlySeries(db, 12).filter((m) => m.sales > 0);
  const base = all.length ? sum(all.map((m) => m.sales)) / all.length : 0;
  const last = monthlySeries(db, 6);
  return last.map((m, i) => {
    const target = Math.max(50000, Math.round((base * (0.96 + 0.02 * i)) / 50000) * 50000);
    return { key: m.key, label: m.label, target, actual: m.sales, achievementPct: ratio(m.sales, target) * 100, isCurrent: m.key === monthKey(DEMO_TODAY) };
  });
};

export interface PerformanceKpi { id: string; label: string; value: number; unit: 'percent' | 'times' | 'days' | 'currency'; hint: string }

/** Last-12-months health indicators. */
export const businessPerformance = (db: Dataset): PerformanceKpi[] => {
  const range: DateRange = { from: monthStart(addMonths(DEMO_TODAY, -11)), to: DEMO_TODAY };
  const m = periodMetrics(db, range);
  const days = Math.max(1, rangeDays(range));
  const stockValue = sum(productViews(db).map((v) => v.stockValue));
  const invoices = db.invoices.filter((i) => i.state === 'final' && inRange(i.date, range));
  const billed = sum(invoices.map((i) => invoiceTotals(i).total));
  const open = sum(invoices.map((i) => Math.max(0, invoiceTotals(i).total - (indexOf(db).paidByDoc.get(i.id) ?? 0) - (indexOf(db).balanceReturnedByDoc.get(i.id) ?? 0))));
  return [
    { id: 'gross-margin', label: 'Gross margin', value: m.grossMarginPct, unit: 'percent', hint: 'Gross profit as a share of sales' },
    { id: 'net-margin', label: 'Net margin', value: m.netMarginPct, unit: 'percent', hint: 'Net profit as a share of sales' },
    { id: 'inventory-turnover', label: 'Inventory turnover', value: ratio(m.cogs, stockValue), unit: 'times', hint: 'Cost of goods sold ÷ stock at cost' },
    { id: 'receivable-days', label: 'Receivable days', value: ratio(receivablesTotal(db), m.salesInclTax) * days, unit: 'days', hint: 'Average days to collect from customers' },
    { id: 'payable-days', label: 'Payable days', value: ratio(payablesTotal(db), m.purchases) * days, unit: 'days', hint: 'Average days taken to pay suppliers' },
    { id: 'avg-order', label: 'Average order value', value: m.avgOrderValue, unit: 'currency', hint: 'Sales ÷ invoices' },
    { id: 'collection-rate', label: 'Collection rate', value: ratio(billed - open, billed) * 100, unit: 'percent', hint: 'Share of billed amount already collected' },
  ];
};
