import type { Discount } from './index';

export interface CatalogSelection {
  catalogItemId: string;
  variantId?: string;
  warehouseId?: string;
  quantityMilli: number;
  unitPriceMinor: number;
  discount?: Discount;
  taxRateBps?: number;
  taxInclusive?: boolean;
}

/** Entry-only consolidation. Never rewrite persisted lines or captured commands. */
export function mergeCatalogSelection<T extends CatalogSelection>(lines: readonly T[], selection: T): T[] {
  if (!Number.isSafeInteger(selection.quantityMilli) || selection.quantityMilli <= 0) throw new Error('Enter a positive quantity within the supported range.');
  const index = lines.findIndex(line => line.catalogItemId === selection.catalogItemId && line.variantId === selection.variantId);
  if (index < 0) return [...lines, selection];
  const existing = lines[index]!;
  const discount = existing.discount ?? { kind: 'percentage', value: 0 };
  const addedDiscount = selection.discount ?? { kind: 'percentage', value: 0 };
  if (existing.unitPriceMinor !== selection.unitPriceMinor || existing.warehouseId !== selection.warehouseId ||
      (existing.taxRateBps ?? 0) !== (selection.taxRateBps ?? 0) || !!existing.taxInclusive !== !!selection.taxInclusive ||
      discount.kind !== addedDiscount.kind || discount.value !== addedDiscount.value || (discount.kind === 'fixed' && discount.value !== 0)) {
    throw new Error('This item is already listed with different pricing, discount, warehouse or tax. Update or remove the existing item before adding it again.');
  }
  const quantityMilli = existing.quantityMilli + selection.quantityMilli;
  if (!Number.isSafeInteger(quantityMilli)) throw new Error('The combined quantity exceeds the supported range.');
  return lines.map((line, position) => position === index ? { ...line, quantityMilli } : line);
}
