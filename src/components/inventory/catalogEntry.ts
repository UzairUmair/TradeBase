import { multiplyPriceByQuantity, parseMinorUnits } from '@/domain/money';

/** Parse every setup field before creating the catalog item. */
export function priceCatalogSetup(input: { name: string; unit: string; kind: 'product' | 'service'; price: string; cost: string; opening: string; warehouse: string }) {
  if (!input.name.trim()) throw new Error('Enter a product or service name.');
  if (!input.unit) throw new Error('Choose a unit under More details.');
  const priceMinor = parseMinorUnits(input.price);
  const costMinor = input.kind === 'service' ? 0 : parseMinorUnits(input.cost);
  const quantityMilli = input.kind === 'service' ? 0 : parseMinorUnits(input.opening, 3);
  if (priceMinor < 0 || costMinor < 0 || quantityMilli < 0) throw new Error('Prices, cost and opening quantity cannot be negative.');
  if (quantityMilli && !input.warehouse) throw new Error('Choose a warehouse for opening stock.');
  return { priceMinor, costMinor, quantityMilli, amountMinor: multiplyPriceByQuantity(costMinor, quantityMilli) };
}
