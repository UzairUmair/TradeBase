import type {
  Account, Category, Customer, Dataset, Employee, ID, ISODate, Product, Service, Supplier, Unit, Warehouse,
} from '@/types';
import { formatMoney } from '@/utils/format';
import { WALK_IN_LABEL, indexOf, memo, returnValue } from './core';
import { invoiceViews, purchaseViews } from './documents';
import { PAYMENT_METHOD_LABELS } from './labels';
import { customerSummary, supplierSummary } from './parties';
import { stockOf } from './inventory';

// ---------- lookups ----------

export const getCustomer = (db: Dataset, id: ID | null | undefined): Customer | undefined => (id ? indexOf(db).customers.get(id) : undefined);
export const getSupplier = (db: Dataset, id: ID | null | undefined): Supplier | undefined => (id ? indexOf(db).suppliers.get(id) : undefined);
export const getProduct = (db: Dataset, id: ID | null | undefined): Product | undefined => (id ? indexOf(db).products.get(id) : undefined);
export const getService = (db: Dataset, id: ID | null | undefined): Service | undefined => (id ? indexOf(db).services.get(id) : undefined);
export const getAccount = (db: Dataset, id: ID | null | undefined): Account | undefined => (id ? indexOf(db).accounts.get(id) : undefined);
export const getWarehouse = (db: Dataset, id: ID | null | undefined): Warehouse | undefined => (id ? indexOf(db).warehouses.get(id) : undefined);
export const getCategory = (db: Dataset, id: ID | null | undefined): Category | undefined => (id ? indexOf(db).categories.get(id) : undefined);
export const getUnit = (db: Dataset, id: ID | null | undefined): Unit | undefined => (id ? indexOf(db).units.get(id) : undefined);
export const getEmployee = (db: Dataset, id: ID | null | undefined): Employee | undefined => (id ? indexOf(db).employees.get(id) : undefined);

export type NumberKind =
  | 'invoice' | 'quotation' | 'purchase' | 'payment_in' | 'payment_out' | 'expense' | 'sale_return' | 'purchase_return'
  | 'transfer' | 'adjustment' | 'stock_adjustment' | 'stock_transfer';

const maxSeq = (numbers: string[]): number => numbers.reduce((m, n) => Math.max(m, Number(/(\d+)$/.exec(n)?.[1] ?? 0)), 0);

/** Preview of the next document number; it is only reserved when the document is saved. */
export const nextNumber = (db: Dataset, kind: NumberKind): string => {
  const spec: Record<NumberKind, [string, string[]]> = {
    invoice: [db.business.invoicePrefix, db.invoices.map((i) => i.number)],
    quotation: ['QUO-', db.quotations.map((q) => q.number)],
    purchase: ['PUR-', db.purchases.map((p) => p.number)],
    payment_in: ['RCV-', db.payments.filter((p) => p.direction === 'in').map((p) => p.number)],
    payment_out: ['PAY-', db.payments.filter((p) => p.direction === 'out').map((p) => p.number)],
    expense: ['EXP-', db.expenses.map((e) => e.number)],
    sale_return: ['SR-', db.returns.filter((r) => r.type === 'sale').map((r) => r.number)],
    purchase_return: ['PR-', db.returns.filter((r) => r.type === 'purchase').map((r) => r.number)],
    transfer: ['TRF-', db.transfers.map((t) => t.number)],
    adjustment: ['ADJ-', db.accountAdjustments.map((a) => a.number)],
    stock_adjustment: ['SA-', db.stockAdjustments.map((a) => a.number)],
    stock_transfer: ['ST-', db.stockTransfers.map((t) => t.number)],
  };
  const [prefix, numbers] = spec[kind];
  return `${prefix}${String(maxSeq(numbers) + 1).padStart(5, '0')}`;
};

// ---------- recent activity ----------

export type ActivityKind = 'invoice' | 'payment_in' | 'payment_out' | 'purchase' | 'expense' | 'return' | 'transfer';
export interface ActivityRow {
  id: string;
  kind: ActivityKind;
  title: string;
  subtitle: string;
  amount: number;
  direction: 'in' | 'out' | 'neutral';
  date: ISODate;
  route: string;
}

const activityRows = memo((db): (ActivityRow & { sort: string })[] => {
  const ix = indexOf(db);
  const rows: (ActivityRow & { sort: string })[] = [];
  const push = (r: ActivityRow, number: string) => rows.push({ ...r, sort: `${r.date}|${number}` });
  for (const v of invoiceViews(db)) {
    if (v.invoice.state !== 'final') continue;
    push({ id: `act-${v.invoice.id}`, kind: 'invoice', title: `Invoice ${v.invoice.number}`, subtitle: v.customerName, amount: v.totals.total, direction: 'in', date: v.invoice.date, route: `/invoices/${v.invoice.id}` }, v.invoice.number);
  }
  for (const v of purchaseViews(db)) {
    if (v.purchase.state !== 'final') continue;
    push({ id: `act-${v.purchase.id}`, kind: 'purchase', title: `Purchase ${v.purchase.number}`, subtitle: v.supplierName, amount: v.totals.total, direction: 'out', date: v.purchase.date, route: `/purchases/${v.purchase.id}` }, v.purchase.number);
  }
  for (const p of db.payments) {
    if (p.status !== 'completed') continue;
    const incoming = p.direction === 'in';
    const who = p.partyId ? (incoming ? ix.customers.get(p.partyId)?.name : ix.suppliers.get(p.partyId)?.name) ?? '' : WALK_IN_LABEL;
    push({ id: `act-${p.id}`, kind: incoming ? 'payment_in' : 'payment_out', title: incoming ? `Payment received · ${p.number}` : `Payment made · ${p.number}`, subtitle: `${who} · ${PAYMENT_METHOD_LABELS[p.method]}`, amount: p.amount, direction: incoming ? 'in' : 'out', date: p.date, route: `/payments/${p.id}` }, p.number);
  }
  for (const e of db.expenses) {
    push({ id: `act-${e.id}`, kind: 'expense', title: `${e.state === 'reversed' ? 'Reversed · ' : ''}${e.title}`, subtitle: `${ix.expenseCategories.get(e.categoryId)?.name ?? 'Expense'} · ${e.number}`, amount: e.amount, direction: e.state === 'reversed' ? 'neutral' : 'out', date: e.date, route: `/expenses/${e.id}` }, e.number);
  }
  for (const r of db.returns) {
    const sale = r.type === 'sale';
    const who = r.partyId ? (sale ? ix.customers.get(r.partyId)?.name : ix.suppliers.get(r.partyId)?.name) ?? '' : WALK_IN_LABEL;
    push({ id: `act-${r.id}`, kind: 'return', title: `${sale ? 'Sales' : 'Purchase'} return ${r.number}`, subtitle: who, amount: returnValue(r), direction: sale ? 'out' : 'in', date: r.date, route: `/returns/${r.id}` }, r.number);
  }
  for (const t of db.transfers) {
    push({ id: `act-${t.id}`, kind: 'transfer', title: `Transfer ${t.number}`, subtitle: `${ix.accounts.get(t.fromAccountId)?.name ?? ''} → ${ix.accounts.get(t.toAccountId)?.name ?? ''}`, amount: t.amount, direction: 'neutral', date: t.date, route: `/accounts/${t.toAccountId}` }, t.number);
  }
  return rows.sort((a, b) => b.sort.localeCompare(a.sort));
});

/** Unified newest-first feed of money and stock documents. */
export const recentActivity = (db: Dataset, limit = 10): ActivityRow[] =>
  activityRows(db).slice(0, limit).map(({ sort: _sort, ...row }) => row);

// ---------- search ----------

export type SearchGroupKind = 'customers' | 'suppliers' | 'products' | 'invoices' | 'purchases' | 'payments' | 'expenses';
export type SearchFilter = 'all' | SearchGroupKind;
export interface SearchResult { id: ID; title: string; subtitle: string; meta?: string; route: string }
export interface SearchGroup { kind: SearchGroupKind; label: string; results: SearchResult[]; /** Matches before the per-group cap. */ total: number }

const GROUP_CAP = 6;
const GROUP_LABELS: Record<SearchGroupKind, string> = {
  customers: 'Customers', suppliers: 'Suppliers', products: 'Products', invoices: 'Invoices', purchases: 'Purchases', payments: 'Payments', expenses: 'Expenses',
};

/** Case-insensitive substring match on names, numbers, SKUs, phones and references. */
export const globalSearch = (db: Dataset, query: string, filter: SearchFilter = 'all'): SearchGroup[] => {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const ix = indexOf(db);
  const hit = (...fields: (string | undefined)[]) => fields.some((f) => f?.toLowerCase().includes(q));
  const groups: SearchGroup[] = [];
  const add = (kind: SearchGroupKind, all: SearchResult[]) => {
    if ((filter === 'all' || filter === kind) && all.length) groups.push({ kind, label: GROUP_LABELS[kind], results: all.slice(0, GROUP_CAP), total: all.length });
  };
  add('customers', db.customers.filter((c) => hit(c.name, c.code, c.phone, c.contactPerson, c.city, c.email)).map((c) => ({
    id: c.id, title: c.name, subtitle: `${c.city} · ${c.phone}`, meta: customerSummary(db, c.id).outstanding > 0 ? `Owes ${formatMoney(customerSummary(db, c.id).outstanding)}` : undefined, route: `/customers/${c.id}`,
  })));
  add('suppliers', db.suppliers.filter((s) => hit(s.name, s.code, s.phone, s.contactPerson, s.city, s.email)).map((s) => ({
    id: s.id, title: s.name, subtitle: `${s.city} · ${s.phone}`, meta: supplierSummary(db, s.id).outstanding > 0 ? `We owe ${formatMoney(supplierSummary(db, s.id).outstanding)}` : undefined, route: `/suppliers/${s.id}`,
  })));
  add('products', db.products.filter((p) => hit(p.name, p.sku, p.barcode)).map((p) => ({
    id: p.id, title: p.name, subtitle: `SKU ${p.sku} · ${ix.categories.get(p.categoryId)?.name ?? ''}`, meta: `${stockOf(db, p.id)} in stock`, route: `/products/${p.id}`,
  })));
  add('invoices', invoiceViews(db).filter((v) => hit(v.invoice.number, v.customerName)).map((v) => ({
    id: v.invoice.id, title: v.invoice.number, subtitle: v.customerName, meta: `${formatMoney(v.totals.total)} · ${v.status}`, route: `/invoices/${v.invoice.id}`,
  })));
  add('purchases', purchaseViews(db).filter((v) => hit(v.purchase.number, v.purchase.billNo, v.supplierName)).map((v) => ({
    id: v.purchase.id, title: v.purchase.number, subtitle: `${v.supplierName} · bill ${v.purchase.billNo}`, meta: `${formatMoney(v.totals.total)} · ${v.status}`, route: `/purchases/${v.purchase.id}`,
  })));
  add('payments', [...db.payments].sort((a, b) => b.date.localeCompare(a.date)).filter((p) => hit(p.number, p.methodLabel, p.partyId ? (ix.customers.get(p.partyId) ?? ix.suppliers.get(p.partyId))?.name : WALK_IN_LABEL)).map((p) => ({
    id: p.id, title: p.number, subtitle: `${p.direction === 'in' ? 'Received' : 'Paid'} · ${PAYMENT_METHOD_LABELS[p.method]}`, meta: formatMoney(p.amount), route: `/payments/${p.id}`,
  })));
  add('expenses', [...db.expenses].sort((a, b) => b.date.localeCompare(a.date)).filter((e) => hit(e.number, e.title, e.payee)).map((e) => ({
    id: e.id, title: e.title, subtitle: `${e.number} · ${e.payee}`, meta: formatMoney(e.amount), route: `/expenses/${e.id}`,
  })));
  return groups;
};

/** A handful of real names and numbers to seed the search box. */
export const searchSuggestions = (db: Dataset): string[] => {
  const out: string[] = [];
  const topCustomer = [...db.customers].sort((a, b) => customerSummary(db, b.id).totalSales - customerSummary(db, a.id).totalSales)[0];
  const lastInvoice = invoiceViews(db).find((v) => v.invoice.state === 'final');
  const lastPurchase = purchaseViews(db).find((v) => v.purchase.state === 'final');
  if (topCustomer) out.push(topCustomer.name.split(' ').slice(0, 2).join(' '));
  if (lastInvoice) out.push(lastInvoice.invoice.number);
  if (db.products[0]) out.push(db.products[0].name);
  if (db.suppliers[0]) out.push(db.suppliers[0].name.split(' ')[0]);
  if (lastPurchase) out.push(lastPurchase.purchase.number);
  if (db.products[3]) out.push(db.products[3].sku);
  return out;
};
