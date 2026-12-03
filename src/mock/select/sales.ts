import type { Dataset, DateRange, ID, ISODate } from '@/types';
import { docTotals, lineTotal, ratio } from '@/utils/calc';
import { indexOf, memo, memoBy } from './core';
import { inRange, rangeKey } from './periods';

/** Caches a (db, range) selector. */
export const byRange = <R>(fn: (db: Dataset, range: DateRange) => R): ((db: Dataset, range: DateRange) => R) => {
  const cached = memoBy((db, key) => {
    const [from, to] = key.split('|');
    return fn(db, { from, to });
  });
  return (db, range) => cached(db, rangeKey(range));
};

export interface SalesLine {
  date: ISODate;
  invoiceId: ID;
  customerId: ID | null;
  kind: 'product' | 'service';
  refId: ID;
  qty: number;
  /** Line total after line discount and its share of the invoice discount; tax excluded. */
  net: number;
  /** Quantity × purchase price; 0 for services. */
  cost: number;
}

/** One row per line of every final invoice. Sums of `net` equal the taxable sales. */
export const salesLines = memo((db): SalesLine[] => {
  const ix = indexOf(db);
  const out: SalesLine[] = [];
  for (const inv of db.invoices) {
    if (inv.state !== 'final') continue;
    const t = docTotals(inv);
    const k = t.subtotal === 0 ? 0 : t.taxable / t.subtotal;
    for (const l of inv.items) {
      out.push({
        date: inv.date, invoiceId: inv.id, customerId: inv.customerId, kind: l.kind, refId: l.refId, qty: l.qty,
        net: lineTotal(l) * k,
        cost: l.kind === 'product' ? l.qty * (ix.products.get(l.refId)?.purchasePrice ?? 0) : 0,
      });
    }
  }
  return out;
});

export interface ReturnLine {
  date: ISODate;
  returnId: ID;
  partyId: ID | null;
  productId: ID;
  qty: number;
  /** qty × unit price, tax excluded. */
  subtotal: number;
  /** Cost recovered when the units went back to stock. */
  restockedCost: number;
}

export const saleReturnLines = memo((db): ReturnLine[] => {
  const ix = indexOf(db);
  const out: ReturnLine[] = [];
  for (const r of db.returns) {
    if (r.type !== 'sale') continue;
    for (const it of r.items) {
      out.push({
        date: r.date, returnId: r.id, partyId: r.partyId, productId: it.productId, qty: it.qty, subtotal: it.qty * it.unitPrice,
        restockedCost: it.restock ? it.qty * (ix.products.get(it.productId)?.purchasePrice ?? 0) : 0,
      });
    }
  }
  return out;
});

export interface ProductSalesRow {
  productId: ID;
  name: string;
  /** Units sold net of returns. */
  qty: number;
  revenue: number;
  cogs: number;
  profit: number;
  marginPct: number;
}

/** Per product (services excluded), best revenue first. */
export const productSales = byRange((db, range): ProductSalesRow[] => {
  const ix = indexOf(db);
  const acc = new Map<ID, { qty: number; revenue: number; cogs: number }>();
  const row = (id: ID) => {
    let r = acc.get(id);
    if (!r) acc.set(id, (r = { qty: 0, revenue: 0, cogs: 0 }));
    return r;
  };
  for (const l of salesLines(db)) {
    if (l.kind !== 'product' || !inRange(l.date, range)) continue;
    const r = row(l.refId);
    r.qty += l.qty;
    r.revenue += l.net;
    r.cogs += l.cost;
  }
  for (const l of saleReturnLines(db)) {
    if (!inRange(l.date, range)) continue;
    const r = row(l.productId);
    r.qty -= l.qty;
    r.revenue -= l.subtotal;
    r.cogs -= l.restockedCost;
  }
  return [...acc.entries()]
    .map(([productId, r]) => ({
      productId, name: ix.products.get(productId)?.name ?? 'Unknown product', qty: r.qty, revenue: r.revenue, cogs: r.cogs,
      profit: r.revenue - r.cogs, marginPct: ratio(r.revenue - r.cogs, r.revenue) * 100,
    }))
    .sort((a, b) => b.revenue - a.revenue);
});
