import type {
  Customer, Dataset, ID, ISODate, Invoice, InvoiceStatus, Payment, Purchase, PurchaseStatus, Quotation, QuotationStatus,
  Supplier,
} from '@/types';
import { DocTotals, docTotals, ratio } from '@/utils/calc';
import { DEMO_TODAY, diffDays } from '@/utils/format';
import { WALK_IN_LABEL, indexOf, memo } from './core';
import { todayLocal } from '@/utils/localDate';

// ---------- invoices ----------

export const invoiceTotals = (inv: Pick<Invoice, 'items' | 'discountPct' | 'taxRate' | 'shipping' | 'otherCharges'>): DocTotals => docTotals(inv);

/** Completed allocations only; reversed payments are ignored. */
export const invoicePaid = (db: Dataset, id: ID): number => indexOf(db).paidByDoc.get(id) ?? 0;
/** Value of all returns against the invoice, whatever the settlement. */
export const invoiceReturned = (db: Dataset, id: ID): number => indexOf(db).returnedByDoc.get(id) ?? 0;

/** total − paid − balance-settled returns; 0 for drafts and cancelled invoices. */
export const invoiceBalance = (db: Dataset, inv: Invoice): number => {
  if (inv.state !== 'final') return 0;
  const ix = indexOf(db);
  return Math.max(0, invoiceTotals(inv).total - (ix.paidByDoc.get(inv.id) ?? 0) - (ix.balanceReturnedByDoc.get(inv.id) ?? 0));
};

/** Past due with money outstanding reads as overdue even when partly paid. */
export const invoiceStatus = (db: Dataset, inv: Invoice, today: ISODate = db.persistedInventory ? todayLocal() : DEMO_TODAY): InvoiceStatus => {
  if (inv.state === 'draft') return 'draft';
  if (inv.state === 'cancelled') return 'cancelled';
  const balance = invoiceBalance(db, inv);
  if (balance <= 0) return 'paid';
  if (inv.dueDate < today) return 'overdue';
  return invoicePaid(db, inv.id) > 0 ? 'partial' : 'unpaid';
};

export interface InvoiceView {
  invoice: Invoice;
  customer: Customer | null;
  customerName: string;
  totals: DocTotals;
  paid: number;
  returned: number;
  balance: number;
  status: InvoiceStatus;
  overdueDays: number;
  /** 0–100, share of the total already settled (payments and balance returns). */
  paidPct: number;
}

export const invoiceView = (db: Dataset, inv: Invoice, today: ISODate = db.persistedInventory ? todayLocal() : DEMO_TODAY): InvoiceView => {
  const ix = indexOf(db);
  const customer = inv.customerId ? ix.customers.get(inv.customerId) ?? null : null;
  const totals = invoiceTotals(inv);
  const balance = invoiceBalance(db, inv);
  const status = invoiceStatus(db, inv, today);
  return {
    invoice: inv,
    customer,
    customerName: customer?.name ?? WALK_IN_LABEL,
    totals,
    paid: invoicePaid(db, inv.id),
    returned: invoiceReturned(db, inv.id),
    balance,
    status,
    overdueDays: status === 'overdue' ? diffDays(today, inv.dueDate) : 0,
    paidPct: inv.state === 'final' ? Math.round(ratio(totals.total - balance, totals.total) * 100) : 0,
  };
};

const byNewest = <T extends { date: ISODate; number: string }>(a: T, b: T) => b.date.localeCompare(a.date) || b.number.localeCompare(a.number);

const invoiceViewMap = memo((db) => new Map(db.invoices.map((i) => [i.id, invoiceView(db, i)])));
/** Newest first. */
export const invoiceViews = memo((db): InvoiceView[] => [...invoiceViewMap(db).values()].sort((a, b) => byNewest(a.invoice, b.invoice)));
export const getInvoiceView = (db: Dataset, id: ID): InvoiceView | undefined => invoiceViewMap(db).get(id);

/** Every payment touching the invoice, oldest first (reversed ones keep their status). */
export const invoicePayments = (db: Dataset, id: ID): Payment[] =>
  [...(indexOf(db).paymentsByDoc.get(id) ?? [])].sort((a, b) => a.date.localeCompare(b.date) || a.number.localeCompare(b.number));

// ---------- purchases ----------

export const purchaseTotals = invoiceTotals;
export const purchasePaid = (db: Dataset, id: ID): number => indexOf(db).paidByDoc.get(id) ?? 0;
export const purchaseReturned = (db: Dataset, id: ID): number => indexOf(db).returnedByDoc.get(id) ?? 0;
export const purchaseBalance = (db: Dataset, p: Purchase): number => {
  if (p.state !== 'final') return 0;
  const ix = indexOf(db);
  return Math.max(0, purchaseTotals(p).total - (ix.paidByDoc.get(p.id) ?? 0) - (ix.balanceReturnedByDoc.get(p.id) ?? 0));
};
export const purchaseStatus = (db: Dataset, p: Purchase, today: ISODate = db.persistedInventory ? todayLocal() : DEMO_TODAY): PurchaseStatus => {
  if (p.state === 'draft') return 'draft';
  if (p.state === 'cancelled') return 'cancelled';
  if (purchaseBalance(db, p) <= 0) return 'paid';
  if (p.dueDate < today) return 'overdue';
  return purchasePaid(db, p.id) > 0 ? 'partial' : 'unpaid';
};

export interface PurchaseView {
  purchase: Purchase;
  supplier: Supplier | null;
  supplierName: string;
  totals: DocTotals;
  paid: number;
  returned: number;
  balance: number;
  status: PurchaseStatus;
  overdueDays: number;
  paidPct: number;
}

export const purchaseView = (db: Dataset, p: Purchase, today: ISODate = db.persistedInventory ? todayLocal() : DEMO_TODAY): PurchaseView => {
  const supplier = indexOf(db).suppliers.get(p.supplierId) ?? null;
  const totals = purchaseTotals(p);
  const balance = purchaseBalance(db, p);
  const status = purchaseStatus(db, p, today);
  return {
    purchase: p,
    supplier,
    supplierName: supplier?.name ?? 'Unknown supplier',
    totals,
    paid: purchasePaid(db, p.id),
    returned: purchaseReturned(db, p.id),
    balance,
    status,
    overdueDays: status === 'overdue' ? diffDays(today, p.dueDate) : 0,
    paidPct: p.state === 'final' ? Math.round(ratio(totals.total - balance, totals.total) * 100) : 0,
  };
};

const purchaseViewMap = memo((db) => new Map(db.purchases.map((p) => [p.id, purchaseView(db, p)])));
export const purchaseViews = memo((db): PurchaseView[] => [...purchaseViewMap(db).values()].sort((a, b) => byNewest(a.purchase, b.purchase)));
export const getPurchaseView = (db: Dataset, id: ID): PurchaseView | undefined => purchaseViewMap(db).get(id);
export const purchasePayments = (db: Dataset, id: ID): Payment[] => invoicePayments(db, id);

// ---------- quotations ----------

export interface QuotationView {
  quotation: Quotation;
  customer: Customer | null;
  customerName: string;
  totals: DocTotals;
  /** Days until `validUntil`; negative once lapsed. */
  daysLeft: number;
  /** A sent quotation past its validity reads as expired. */
  status: QuotationStatus;
}

export const quotationView = (db: Dataset, q: Quotation, today: ISODate = db.persistedInventory ? todayLocal() : DEMO_TODAY): QuotationView => {
  const customer = indexOf(db).customers.get(q.customerId) ?? null;
  const daysLeft = diffDays(q.validUntil, today);
  return {
    quotation: q,
    customer,
    customerName: customer?.name ?? 'Unknown customer',
    totals: docTotals(q),
    daysLeft,
    status: q.status === 'sent' && daysLeft < 0 ? 'expired' : q.status,
  };
};

export const quotationViews = memo((db): QuotationView[] =>
  db.quotations.map((q) => quotationView(db, q)).sort((a, b) => b.quotation.date.localeCompare(a.quotation.date) || b.quotation.number.localeCompare(a.quotation.number)));
