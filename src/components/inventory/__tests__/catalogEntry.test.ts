import { priceCatalogSetup } from '../catalogEntry';

const product = { name: 'Rice', unit: 'kg', kind: 'product' as const, price: '200', cost: '125.50', opening: '2.125', warehouse: 'shop' };

test('opening stock uses exact quantity and cost with engine rounding', () => {
  expect(priceCatalogSetup(product)).toEqual({ priceMinor: 20000, costMinor: 12550, quantityMilli: 2125, amountMinor: 26669 });
});

test('services never inherit hidden stock or purchase cost fields', () => {
  expect(priceCatalogSetup({ ...product, kind: 'service', cost: 'invalid', opening: 'invalid', warehouse: '' })).toEqual({ priceMinor: 20000, costMinor: 0, quantityMilli: 0, amountMinor: 0 });
});

test('invalid opening setup is rejected before a catalog item can be saved', () => {
  for (const patch of [{ name: ' ' }, { unit: '' }, { warehouse: '' }, { opening: '-1' }, { opening: '1.0001' }, { price: 'abc' }, { cost: '-1' }]) {
    expect(() => priceCatalogSetup({ ...product, ...patch })).toThrow();
  }
  expect(priceCatalogSetup({ ...product, opening: '0', warehouse: '' }).amountMinor).toBe(0);
});
