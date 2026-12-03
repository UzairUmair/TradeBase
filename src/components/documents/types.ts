import type { Business, LineItem } from '@/types';
import { lineTotal, type DocTotals } from '@/utils/calc';

export type { DocTotals };

/** Subset of Business printed on documents. */
export interface DocBusiness {
  name: string;
  address: string;
  city: string;
  phone: string;
  email: string;
  ntn: string;
  strn: string;
  initials: string;
  tagline: string;
}

export interface DocParty {
  name: string;
  code?: string;
  address?: string;
  city?: string;
  phone?: string;
  ntn?: string;
}

export interface DocLine {
  no: number;
  name: string;
  sku?: string;
  qty: number;
  unit?: string;
  unitPrice: number;
  discountPct: number;
  /** Line total after line discount (`lineTotal`). */
  amount: number;
}

export const toDocBusiness = (b: Business): DocBusiness => ({
  name: b.name,
  address: b.address,
  city: b.city,
  phone: b.phone,
  email: b.email,
  ntn: b.ntn,
  strn: b.strn,
  initials: b.initials,
  tagline: b.tagline,
});

export const toDocLines = (items: LineItem[], unit?: string): DocLine[] =>
  items.map((i, idx) => ({
    no: idx + 1,
    name: i.name,
    sku: i.sku || undefined,
    qty: i.qty,
    unit,
    unitPrice: i.unitPrice,
    discountPct: i.discountPct,
    amount: lineTotal(i),
  }));
