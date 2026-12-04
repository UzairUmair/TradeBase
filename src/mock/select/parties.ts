import type { Customer, Dataset, DateRange, ID, ISODate, Invoice, Payment, Purchase, ReturnDoc, Supplier } from '@/types';
import { ratio, sum } from '@/utils/calc';
import { DEMO_TODAY, diffDays } from '@/utils/format';
import { todayLocal } from '@/utils/localDate';
import { PAYMENT_METHOD_LABELS } from './labels';
import { indexOf, memo, returnValue } from './core';
import { invoiceBalance, invoiceTotals, purchaseBalance, purchaseTotals } from './documents';

// ---------- grouped documents ----------

const group = <T>(items: T[], key: (t: T) => ID | null): Map<ID, T[]> => {
  const m = new Map<ID, T[]>();
  for (const i of items) {
    const k = key(i);
    if (k) m.set(k, [...(m.get(k) ?? []), i]);
  }
  return m;
};

const docsByParty = memo((db) => ({
  invoices: group(db.invoices.filter((i) => i.state === 'final'), (i) => i.customerId),
  purchases: group(db.purchases.filter((p) => p.state === 'final'), (p) => p.supplierId),
  paymentsIn: group(db.payments.filter((p) => p.kind !== 'refund' && p.kind !== 'opening_advance_application' && p.direction === 'in' && p.status === 'completed'), (p) => p.partyId),
  paymentsOut: group(db.payments.filter((p) => p.kind !== 'refund' && p.kind !== 'opening_advance_application' && p.direction === 'out' && p.status === 'completed'), (p) => p.partyId),
  saleReturns: group(db.returns.filter((r) => r.type === 'sale'), (r) => r.partyId),
  purchaseReturns: group(db.returns.filter((r) => r.type === 'purchase'), (r) => r.partyId),
}));

const unallocated = (p: Payment): number => p.kind === 'opening_settlement' ? 0 : p.amount - sum(p.allocations.map((a) => a.amount));
const lastOf = (dates: ISODate[]): ISODate | null => (dates.length ? dates.reduce((a, b) => (a > b ? a : b)) : null);

// ---------- summaries ----------

export interface CustomerSummary {
  /** Final invoice totals including tax. */
  totalSales: number;
  /** Completed receipts, advances included. */
  totalPaid: number;
  /** All sale returns, whatever the settlement. */
  totalReturns: number;
  /** Open invoice balances plus any unsettled opening balance. */
  outstanding: number;
  /** Receipts not allocated to anything, after clearing the opening balance. */
  advanceCredit: number;
  /** Balance of invoices past their due date. */
  overdueAmount: number;
  invoiceCount: number;
  lastTransactionDate: ISODate | null;
  creditUsedPct: number;
  isOverdue: boolean;
}
export type CustomerSummaryRow = CustomerSummary & { customer: Customer };

export interface SupplierSummary {
  totalPurchases: number;
  totalPaid: number;
  totalReturns: number;
  outstanding: number;
  advanceCredit: number;
  overdueAmount: number;
  billCount: number;
  lastTransactionDate: ISODate | null;
  isOverdue: boolean;
}
export type SupplierSummaryRow = SupplierSummary & { supplier: Supplier };

const customerSummaryMap = memo((db) => {
  const docs = docsByParty(db);
  const out = new Map<ID, CustomerSummary>();
  for (const c of db.customers) {
    const invs = docs.invoices.get(c.id) ?? [];
    const pays = docs.paymentsIn.get(c.id) ?? [];
    const rets = docs.saleReturns.get(c.id) ?? [];
    const unalloc = sum(pays.map(unallocated));
    const open = invs.map((i) => ({ i, bal: invoiceBalance(db, i) }));
    const persisted = db.persistedPartyBalances?.filter(row => row.partyType === 'customer' && row.partyId === c.id);
    const outstanding = persisted ? Math.max(0, sum(persisted.filter(row => row.accountKey === 'accounts_receivable').map(row => row.balanceMinor)) / 100) : Math.max(0, c.openingBalance - unalloc) + sum(open.map((o) => o.bal));
    const overdueAmount = sum(open.filter((o) => o.i.dueDate < (db.persistedPartyBalances ? todayLocal() : DEMO_TODAY)).map((o) => o.bal));
    out.set(c.id, {
      totalSales: sum(invs.map((i) => invoiceTotals(i).total)),
      totalPaid: sum(pays.map((p) => p.amount)),
      totalReturns: sum(rets.map(returnValue)),
      outstanding,
      advanceCredit: persisted ? Math.max(0, -sum(persisted.filter(row => row.accountKey === 'customer_advances').map(row => row.balanceMinor)) / 100) : Math.max(0, unalloc - c.openingBalance),
      overdueAmount,
      invoiceCount: invs.length,
      lastTransactionDate: lastOf([...invs.map((i) => i.date), ...pays.map((p) => p.date), ...rets.map((r) => r.date)]),
      creditUsedPct: c.creditLimit > 0 ? Math.round(ratio(outstanding, c.creditLimit) * 100) : 0,
      isOverdue: overdueAmount > 0,
    });
  }
  return out;
});

const EMPTY_CUSTOMER: CustomerSummary = {
  totalSales: 0, totalPaid: 0, totalReturns: 0, outstanding: 0, advanceCredit: 0, overdueAmount: 0, invoiceCount: 0,
  lastTransactionDate: null, creditUsedPct: 0, isOverdue: false,
};
export const customerSummary = (db: Dataset, id: ID): CustomerSummary => customerSummaryMap(db).get(id) ?? EMPTY_CUSTOMER;
export const customerSummaries = memo((db): CustomerSummaryRow[] =>
  db.customers.map((customer) => ({ customer, ...customerSummary(db, customer.id) })));

const supplierSummaryMap = memo((db) => {
  const docs = docsByParty(db);
  const out = new Map<ID, SupplierSummary>();
  for (const s of db.suppliers) {
    const purs = docs.purchases.get(s.id) ?? [];
    const pays = docs.paymentsOut.get(s.id) ?? [];
    const rets = docs.purchaseReturns.get(s.id) ?? [];
    const unalloc = sum(pays.map(unallocated));
    const open = purs.map((p) => ({ p, bal: purchaseBalance(db, p) }));
    const persisted = db.persistedPartyBalances?.filter(row => row.partyType === 'supplier' && row.partyId === s.id);
    const overdueAmount = sum(open.filter((o) => o.p.dueDate < (db.persistedPartyBalances ? todayLocal() : DEMO_TODAY)).map((o) => o.bal));
    out.set(s.id, {
      totalPurchases: sum(purs.map((p) => purchaseTotals(p).total)),
      totalPaid: sum(pays.map((p) => p.amount)),
      totalReturns: sum(rets.map(returnValue)),
      outstanding: persisted ? Math.max(0, -sum(persisted.filter(row => row.accountKey === 'accounts_payable').map(row => row.balanceMinor)) / 100) : Math.max(0, s.openingBalance - unalloc) + sum(open.map((o) => o.bal)),
      advanceCredit: persisted ? Math.max(0, sum(persisted.filter(row => row.accountKey === 'supplier_advances').map(row => row.balanceMinor)) / 100) : Math.max(0, unalloc - s.openingBalance),
      overdueAmount,
      billCount: purs.length,
      lastTransactionDate: lastOf([...purs.map((p) => p.date), ...pays.map((p) => p.date), ...rets.map((r) => r.date)]),
      isOverdue: overdueAmount > 0,
    });
  }
  return out;
});

const EMPTY_SUPPLIER: SupplierSummary = {
  totalPurchases: 0, totalPaid: 0, totalReturns: 0, outstanding: 0, advanceCredit: 0, overdueAmount: 0, billCount: 0,
  lastTransactionDate: null, isOverdue: false,
};
export const supplierSummary = (db: Dataset, id: ID): SupplierSummary => supplierSummaryMap(db).get(id) ?? EMPTY_SUPPLIER;
export const supplierSummaries = memo((db): SupplierSummaryRow[] =>
  db.suppliers.map((supplier) => ({ supplier, ...supplierSummary(db, supplier.id) })));

export const receivablesTotal = (db: Dataset): number => sum(customerSummaries(db).map((c) => c.outstanding));
export const payablesTotal = (db: Dataset): number => sum(supplierSummaries(db).map((s) => s.outstanding));

// ---------- ledgers ----------

export type LedgerEntryType = 'opening' | 'invoice' | 'purchase' | 'payment' | 'return' | 'refund';
export interface LedgerEntry {
  id: ID;
  date: ISODate;
  refNumber: string;
  refRoute?: string;
  type: LedgerEntryType;
  description: string;
  debit: number;
  credit: number;
  balance: number;
}

interface Raw {
  id: ID;
  date: ISODate;
  order: number;
  refNumber: string;
  refRoute?: string;
  type: LedgerEntryType;
  description: string;
  debit: number;
  credit: number;
}

const paymentText = (p: Payment): string => {
  const base = PAYMENT_METHOD_LABELS[p.method];
  const how = p.methodLabel && p.methodLabel !== base ? `${base} · ${p.methodLabel}` : base;
  return unallocated(p) > 0 ? `${how} (incl. unallocated amount)` : how;
};

/** `sign` 1: customer (debit raises the balance). −1: supplier (credit raises the balance). */
const assemble = (opening: number, createdAt: ISODate, raws: Raw[], range: DateRange | undefined, sign: 1 | -1): LedgerEntry[] => {
  const sorted = [...raws].sort((a, b) => a.date.localeCompare(b.date) || a.order - b.order || a.refNumber.localeCompare(b.refNumber));
  const delta = (r: Raw) => sign * (r.debit - r.credit);
  const side = (bal: number) => (sign === 1 ? { debit: Math.max(bal, 0), credit: Math.max(-bal, 0) } : { credit: Math.max(bal, 0), debit: Math.max(-bal, 0) });
  const before = range ? sorted.filter((r) => r.date < range.from) : [];
  const shown = range ? sorted.filter((r) => r.date >= range.from && r.date <= range.to) : sorted;
  const start = opening + sum(before.map(delta));
  let balance = start;
  const first = shown[0]?.date;
  const entries: LedgerEntry[] = [{
    id: 'opening',
    date: range ? range.from : first && first < createdAt ? first : createdAt,
    refNumber: '—',
    type: 'opening',
    description: range ? 'Balance brought forward' : 'Opening balance',
    ...side(start),
    balance,
  }];
  for (const r of shown) {
    balance += delta(r);
    entries.push({ id: r.id, date: r.date, refNumber: r.refNumber, refRoute: r.refRoute, type: r.type, description: r.description, debit: r.debit, credit: r.credit, balance });
  }
  return entries;
};

export const customerLedger = (db: Dataset, id: ID, range?: DateRange): LedgerEntry[] => {
  const c = indexOf(db).customers.get(id);
  if (!c) return [];
  const docs = docsByParty(db);
  const raws: Raw[] = [];
  for (const i of docs.invoices.get(id) ?? []) {
    raws.push({ id: i.id, date: i.date, order: 0, refNumber: i.number, refRoute: `/invoices/${i.id}`, type: 'invoice', description: `Invoice ${i.number}`, debit: invoiceTotals(i).total, credit: 0 });
  }
  for (const r of docs.saleReturns.get(id) ?? []) {
    const v = returnValue(r);
    const inv = indexOf(db).invoices.get(r.originalId);
    raws.push({ id: r.id, date: r.date, order: 1, refNumber: r.number, refRoute: `/returns/${r.id}`, type: 'return', description: `Sales return against ${inv?.number ?? 'invoice'}`, debit: 0, credit: v });
    if (r.settlement === 'cash') raws.push({ id: `${r.id}-refund`, date: r.date, order: 2, refNumber: r.number, refRoute: `/returns/${r.id}`, type: 'refund', description: 'Cash refund to customer', debit: v, credit: 0 });
  }
  for (const p of docs.paymentsIn.get(id) ?? []) {
    raws.push({ id: p.id, date: p.date, order: 3, refNumber: p.number, refRoute: `/payments/${p.id}`, type: 'payment', description: paymentText(p), debit: 0, credit: p.amount });
  }
  for (const p of db.payments.filter(p => p.kind === 'refund' && p.partyType === 'customer' && p.partyId === id && p.status === 'completed')) {
    raws.push({ id: p.id, date: p.date, order: 4, refNumber: p.number, refRoute: `/payments/${p.id}`, type: 'refund', description: 'Refund to customer', debit: p.amount, credit: 0 });
  }
  return assemble(c.openingBalance, c.createdAt, raws, range, 1);
};

export const supplierLedger = (db: Dataset, id: ID, range?: DateRange): LedgerEntry[] => {
  const s = indexOf(db).suppliers.get(id);
  if (!s) return [];
  const docs = docsByParty(db);
  const raws: Raw[] = [];
  for (const p of docs.purchases.get(id) ?? []) {
    raws.push({ id: p.id, date: p.date, order: 0, refNumber: p.number, refRoute: `/purchases/${p.id}`, type: 'purchase', description: `Purchase ${p.number} · bill ${p.billNo}`, debit: 0, credit: purchaseTotals(p).total });
  }
  for (const r of docs.purchaseReturns.get(id) ?? []) {
    const v = returnValue(r);
    const pur = indexOf(db).purchases.get(r.originalId);
    raws.push({ id: r.id, date: r.date, order: 1, refNumber: r.number, refRoute: `/returns/${r.id}`, type: 'return', description: `Purchase return against ${pur?.number ?? 'purchase'}`, debit: v, credit: 0 });
    if (r.settlement === 'cash') raws.push({ id: `${r.id}-refund`, date: r.date, order: 2, refNumber: r.number, refRoute: `/returns/${r.id}`, type: 'refund', description: 'Cash refund from supplier', debit: 0, credit: v });
  }
  for (const p of docs.paymentsOut.get(id) ?? []) {
    raws.push({ id: p.id, date: p.date, order: 3, refNumber: p.number, refRoute: `/payments/${p.id}`, type: 'payment', description: paymentText(p), debit: p.amount, credit: 0 });
  }
  for (const p of db.payments.filter(p => p.kind === 'refund' && p.partyType === 'supplier' && p.partyId === id && p.status === 'completed')) {
    raws.push({ id: p.id, date: p.date, order: 4, refNumber: p.number, refRoute: `/payments/${p.id}`, type: 'refund', description: 'Refund from supplier', debit: 0, credit: p.amount });
  }
  return assemble(s.openingBalance, s.createdAt, raws, range, -1);
};

// ---------- aging ----------

export type AgingKey = 'current' | 'd1_30' | 'd31_60' | 'd61_90' | 'd90plus';
export const AGING_LABELS: Record<AgingKey, string> = { current: 'Current', d1_30: '1–30 days', d31_60: '31–60 days', d61_90: '61–90 days', d90plus: '90+ days' };
const AGING_KEYS: AgingKey[] = ['current', 'd1_30', 'd31_60', 'd61_90', 'd90plus'];
const bucketOf = (daysPastDue: number): AgingKey =>
  daysPastDue <= 0 ? 'current' : daysPastDue <= 30 ? 'd1_30' : daysPastDue <= 60 ? 'd31_60' : daysPastDue <= 90 ? 'd61_90' : 'd90plus';

export interface AgingRow extends Record<AgingKey, number> {
  partyId: ID;
  name: string;
  total: number;
}
export interface AgingResult {
  buckets: { key: AgingKey; label: string; amount: number; count: number }[];
  rows: AgingRow[];
  total: number;
}

const buildAging = (
  parties: { id: ID; name: string; opening: number; unalloc: number; docs: { due: ISODate; balance: number }[] }[],
): AgingResult => {
  const count: Record<AgingKey, number> = { current: 0, d1_30: 0, d31_60: 0, d61_90: 0, d90plus: 0 };
  const amount: Record<AgingKey, number> = { ...count };
  const rows: AgingRow[] = [];
  for (const p of parties) {
    const row: AgingRow = { partyId: p.id, name: p.name, current: 0, d1_30: 0, d31_60: 0, d61_90: 0, d90plus: 0, total: 0 };
    // Old opening balances are carried in as 90+ until settled.
    const open = Math.max(0, p.opening - p.unalloc);
    if (open > 0) { row.d90plus += open; count.d90plus += 1; }
    for (const d of p.docs) {
      if (d.balance <= 0) continue;
      const k = bucketOf(diffDays(DEMO_TODAY, d.due));
      row[k] += d.balance;
      count[k] += 1;
    }
    row.total = sum(AGING_KEYS.map((k) => row[k]));
    if (row.total > 0) {
      rows.push(row);
      AGING_KEYS.forEach((k) => (amount[k] += row[k]));
    }
  }
  rows.sort((a, b) => b.total - a.total);
  return { buckets: AGING_KEYS.map((key) => ({ key, label: AGING_LABELS[key], amount: amount[key], count: count[key] })), rows, total: sum(AGING_KEYS.map((k) => amount[k])) };
};

export const receivablesAging = memo((db): AgingResult => {
  const docs = docsByParty(db);
  return buildAging(db.customers.map((c) => ({
    id: c.id, name: c.name, opening: c.openingBalance,
    unalloc: sum((docs.paymentsIn.get(c.id) ?? []).map(unallocated)),
    docs: (docs.invoices.get(c.id) ?? []).map((i: Invoice) => ({ due: i.dueDate, balance: invoiceBalance(db, i) })),
  })));
});

export const payablesAging = memo((db): AgingResult => {
  const docs = docsByParty(db);
  return buildAging(db.suppliers.map((s) => ({
    id: s.id, name: s.name, opening: s.openingBalance,
    unalloc: sum((docs.paymentsOut.get(s.id) ?? []).map(unallocated)),
    docs: (docs.purchases.get(s.id) ?? []).map((p: Purchase) => ({ due: p.dueDate, balance: purchaseBalance(db, p) })),
  })));
});

/** Return documents against one party, newest first. */
export const partyReturns = (db: Dataset, kind: 'sale' | 'purchase', id: ID): ReturnDoc[] => {
  const docs = docsByParty(db);
  return [...((kind === 'sale' ? docs.saleReturns : docs.purchaseReturns).get(id) ?? [])].sort((a, b) => b.date.localeCompare(a.date));
};
