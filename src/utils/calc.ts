import type { LineItem, PricedDocument, ReturnItem } from '@/types';

/**
 * Prototype pricing maths. Pure, deterministic and UI-free so the same
 * functions drive forms, previews, fixtures and reports. This is demo logic,
 * not production accounting.
 */

/** Amounts are held in whole currency units; `decimals` widens that if needed. */
export const roundMoney = (value: number, decimals = 0): number => {
  const f = 10 ** decimals;
  return Math.round((value + Number.EPSILON) * f) / f;
};

export const lineGross = (item: Pick<LineItem, 'qty' | 'unitPrice'>): number => item.qty * item.unitPrice;

export const lineDiscount = (item: Pick<LineItem, 'qty' | 'unitPrice' | 'discountPct'>): number =>
  roundMoney((lineGross(item) * item.discountPct) / 100);

export const lineTotal = (item: Pick<LineItem, 'qty' | 'unitPrice' | 'discountPct'>): number =>
  lineGross(item) - lineDiscount(item);

export interface DocTotals {
  /** Sum of qty × unit price before any discount. */
  gross: number;
  /** Sum of per-line discounts. */
  itemDiscount: number;
  /** Gross less line discounts. */
  subtotal: number;
  /** Document-level discount amount. */
  discount: number;
  /** Amount tax is charged on. */
  taxable: number;
  tax: number;
  shipping: number;
  otherCharges: number;
  total: number;
  /** Total number of units across lines. */
  units: number;
}

export const docTotals = (doc: PricedDocument): DocTotals => {
  if (doc.postedAmounts) {
    const p = doc.postedAmounts;
    const gross = p.grossMinor / 100;
    const itemDiscount = p.itemDiscountMinor / 100;
    const subtotal = gross - itemDiscount;
    const discount = p.documentDiscountMinor / 100;
    return { gross, itemDiscount, subtotal, discount, taxable: subtotal - discount, tax: p.taxMinor / 100, shipping: p.shippingMinor / 100, otherCharges: p.chargesMinor / 100, total: p.totalMinor / 100, units: doc.items.reduce((sum, line) => sum + line.qty, 0) };
  }
  const gross = doc.items.reduce((s, i) => s + lineGross(i), 0);
  const itemDiscount = doc.items.reduce((s, i) => s + lineDiscount(i), 0);
  const subtotal = gross - itemDiscount;
  const discount = roundMoney((subtotal * doc.discountPct) / 100);
  const taxable = subtotal - discount;
  const tax = roundMoney((taxable * doc.taxRate) / 100);
  const total = taxable + tax + doc.shipping + doc.otherCharges;
  const units = doc.items.reduce((s, i) => s + i.qty, 0);
  return { gross, itemDiscount, subtotal, discount, taxable, tax, shipping: doc.shipping, otherCharges: doc.otherCharges, total, units };
};

/** Value of a return including the tax originally charged on those lines. */
export const returnTotals = (items: ReturnItem[], taxRate: number) => {
  const subtotal = items.reduce((s, i) => s + i.qty * i.unitPrice, 0);
  const tax = roundMoney((subtotal * taxRate) / 100);
  return { subtotal, tax, total: subtotal + tax };
};

export const changeDue = (total: number, received: number): number => Math.max(0, received - total);
export const balanceDue = (total: number, received: number): number => Math.max(0, total - received);

/** Percentage change, guarding the divide-by-zero case. `null` = not comparable. */
export const percentChange = (current: number, previous: number): number | null =>
  previous === 0 ? null : ((current - previous) / Math.abs(previous)) * 100;

export const ratio = (part: number, whole: number): number => (whole === 0 ? 0 : part / whole);

export const sum = (values: number[]): number => values.reduce((s, n) => s + n, 0);
