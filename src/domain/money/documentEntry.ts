import { calculateInvoice, parseMinorUnits, percentageOf } from './index';

/** Shared preview/posting input: catalog IDs break discount-allocation ties. */
export function priceDocumentEntry(input: {
  items: readonly { refId: string; qty: number; unitPrice: number; discountPct: number }[];
  discount: string;
  tax: string;
}) {
  const discountBps = parseMinorUnits(input.discount);
  const taxRateBps = parseMinorUnits(input.tax);
  const items = input.items.map((item) => ({
    id: item.refId, catalogItemId: item.refId,
    quantityMilli: parseMinorUnits(String(item.qty), 3),
    unitPriceMinor: parseMinorUnits(String(item.unitPrice)),
    discount: { kind: 'percentage' as const, value: parseMinorUnits(String(item.discountPct)) },
    taxRateBps,
  }));
  const before = calculateInvoice({ lines: items });
  const invoiceDiscountMinor = percentageOf(before.grossMinor - before.itemDiscountMinor, discountBps);
  return { items, invoiceDiscountMinor, totals: calculateInvoice({ lines: items, invoiceDiscountMinor }) };
}
