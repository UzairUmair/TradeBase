import { describe, expect, test } from '@jest/globals';
import { assertBalancedJournal, reverseJournalLines, trialBalance } from '../accounting/journal';
import { DomainError } from '../errors';
import { issueAtMovingAverage, receiveWeightedAverage } from '../inventory/costing';
import {
  allocateProportionally,
  calculateInvoice,
  calculateReturnAllocation,
  formatMinorUnits,
  outstandingBalance,
  parseMinorUnits,
  percentageOf,
} from '../money';
import { mergeCatalogSelection } from '../money/catalogSelection';

describe('integer money engine', () => {
  test('merges compatible repeated catalog selections and preserves distinct variants', () => {
    const first = { catalogItemId: 'item', variantId: 'red', quantityMilli: 1_000, unitPriceMinor: 125, taxRateBps: 1_500 };
    expect(mergeCatalogSelection([first], { ...first, quantityMilli: 2_000 })).toEqual([{ ...first, quantityMilli: 3_000 }]);
    expect(mergeCatalogSelection([first], { ...first, variantId: 'blue' })).toHaveLength(2);
    expect(first.quantityMilli).toBe(1_000);
  });

  test('rejects repeated selections with incompatible price, tax, discount or warehouse', () => {
    const first = { catalogItemId: 'item', quantityMilli: 1_000, unitPriceMinor: 125, taxRateBps: 0, warehouseId: 'main' };
    for (const change of [{ unitPriceMinor: 126 }, { taxRateBps: 500 }, { warehouseId: 'other' }, { discount: { kind: 'percentage' as const, value: 100 } }]) {
      expect(() => mergeCatalogSelection([first], { ...first, ...change })).toThrow(/different pricing/);
    }
    expect(() => mergeCatalogSelection([first], { ...first, quantityMilli: Number.MAX_SAFE_INTEGER })).toThrow(/combined quantity/);
  });

  test('requires review for a fixed line discount instead of changing its total when merging quantities', () => {
    const first = { catalogItemId: 'item', quantityMilli: 1_000, unitPriceMinor: 125, discount: { kind: 'fixed' as const, value: 25 } };
    expect(() => mergeCatalogSelection([first], { ...first })).toThrow(/discount/);
    expect(first.discount.value).toBe(25);
    const zero = { ...first, discount: { kind: 'fixed' as const, value: 0 } };
    expect(mergeCatalogSelection([zero], { ...zero })[0].quantityMilli).toBe(2_000);
  });

  test('parses and formats PKR minor units without floating point', () => {
    expect(parseMinorUnits('100.50')).toBe(10_050);
    expect(formatMinorUnits(10_050)).toBe('100.50');
    expect(() => parseMinorUnits('3.141')).toThrow(DomainError);
    expect(() => parseMinorUnits('1e2')).toThrow(DomainError);
  });

  test('uses half-away-from-zero rounding and basis points', () => {
    expect(percentageOf(1, 5_000)).toBe(1);
    expect(percentageOf(12_000, 1_250)).toBe(1_500);
  });

  test('allocates document discounts deterministically and exactly', () => {
    const first = allocateProportionally(1_001, [
      { id: 'b', weight: 3_000 },
      { id: 'a', weight: 3_000 },
      { id: 'c', weight: 3_000 },
    ]);
    expect(first.get('a')).toBe(334);
    expect(first.get('b')).toBe(334);
    expect(first.get('c')).toBe(333);
    expect([...first.values()].reduce((sum, value) => sum + value, 0)).toBe(1_001);
  });

  test('rejects invalid precision and malformed allocation weights', () => {
    expect(() => parseMinorUnits('1', 1.5)).toThrow(DomainError);
    expect(() => allocateProportionally(0, [{ id: 'negative', weight: -1 }])).toThrow(DomainError);
    expect(() => allocateProportionally(0, [{ id: 'nan', weight: NaN }])).toThrow(DomainError);
  });

  test('calculates a tax-exclusive invoice with line and invoice discounts', () => {
    const totals = calculateInvoice({
      lines: [{ id: 'line-1', quantityMilli: 2_000, unitPriceMinor: 10_000, discount: { kind: 'percentage', value: 1_000 }, taxRateBps: 1_500 }],
      invoiceDiscountMinor: 500,
      shipping: { amountMinor: 200 },
    });
    expect(totals.grossMinor).toBe(20_000);
    expect(totals.itemDiscountMinor).toBe(2_000);
    expect(totals.invoiceDiscountMinor).toBe(500);
    expect(totals.lines[0]?.taxableMinor).toBe(17_500);
    expect(totals.lines[0]?.taxMinor).toBe(2_625);
    expect(totals.totalMinor).toBe(20_325);
  });

  test('extracts inclusive tax and excludes explicitly non-taxable charges', () => {
    const totals = calculateInvoice({
      lines: [{ id: 'inc', quantityMilli: 1_000, unitPriceMinor: 11_500, taxRateBps: 1_500, taxInclusive: true }],
      additionalCharges: [{ amountMinor: 500 }],
    });
    expect(totals.lines[0]?.taxableMinor).toBe(10_000);
    expect(totals.lines[0]?.taxMinor).toBe(1_500);
    expect(totals.totalMinor).toBe(12_000);
    expect(totals.taxMinor).toBe(1_500);
  });

  test('rejects a discount greater than eligible value and allocations above total', () => {
    expect(() => calculateInvoice({ lines: [{ id: 'l', quantityMilli: 1_000, unitPriceMinor: 100 }], invoiceDiscountMinor: 101 })).toThrow(DomainError);
    expect(() => outstandingBalance(100, 101)).toThrow(DomainError);
  });

  test('split returns use cumulative rounding and cannot exceed original quantity', () => {
    const one = calculateReturnAllocation({ originalQuantityMilli: 3_000, previouslyReturnedMilli: 0, requestedQuantityMilli: 1_000, originalSubtotalMinor: 1_000, originalTaxMinor: 150 });
    const two = calculateReturnAllocation({ originalQuantityMilli: 3_000, previouslyReturnedMilli: 1_000, requestedQuantityMilli: 2_000, originalSubtotalMinor: 1_000, originalTaxMinor: 150 });
    expect(one.subtotalMinor + two.subtotalMinor).toBe(1_000);
    expect(one.taxMinor + two.taxMinor).toBe(150);
    expect(() => calculateReturnAllocation({ originalQuantityMilli: 3_000, previouslyReturnedMilli: 2_000, requestedQuantityMilli: 2_000, originalSubtotalMinor: 1, originalTaxMinor: 0 })).toThrow(DomainError);
  });
});

describe('weighted-average inventory policy', () => {
  test('matches the acceptance scenario and releases historical cost', () => {
    const received = receiveWeightedAverage(
      { quantityMilli: 0, inventoryValueMinor: 0 },
      { quantityMilli: 100_000, inventoryValueMinor: 8_000_000 },
    );
    expect(received).toEqual({ quantityMilli: 100_000, inventoryValueMinor: 8_000_000 });
    const sale = issueAtMovingAverage(received, 10_000);
    expect(sale.costMinor).toBe(800_000);
    expect(sale.remaining).toEqual({ quantityMilli: 90_000, inventoryValueMinor: 7_200_000 });
    const returned = receiveWeightedAverage(sale.remaining, { quantityMilli: 2_000, inventoryValueMinor: 160_000 });
    expect(returned).toEqual({ quantityMilli: 92_000, inventoryValueMinor: 7_360_000 });
  });

  test('rejects stock issues beyond the available quantity', () => {
    expect(() => issueAtMovingAverage({ quantityMilli: 10, inventoryValueMinor: 100 }, 11)).toThrow(DomainError);
  });

  test('rejects invalid stock snapshots and unsafe accumulated quantities', () => {
    expect(() => issueAtMovingAverage({ quantityMilli: 1.5, inventoryValueMinor: 100 }, 1)).toThrow(DomainError);
    expect(() => receiveWeightedAverage({ quantityMilli: 0, inventoryValueMinor: 100 }, { quantityMilli: 1, inventoryValueMinor: 1 })).toThrow(DomainError);
    expect(() => receiveWeightedAverage({ quantityMilli: Number.MAX_SAFE_INTEGER, inventoryValueMinor: 0 }, { quantityMilli: 1, inventoryValueMinor: 0 })).toThrow(DomainError);
  });
});

describe('double-entry accounting', () => {
  const balanced = [
    { accountKey: 'cash', debitMinor: 10_000, creditMinor: 0 },
    { accountKey: 'capital', debitMinor: 0, creditMinor: 10_000 },
  ] as const;

  test('requires balanced, nonzero debit and credit lines', () => {
    expect(() => assertBalancedJournal(balanced)).not.toThrow();
    expect(() => assertBalancedJournal([...balanced, { accountKey: 'x', debitMinor: 0, creditMinor: 1 }])).toThrow(DomainError);
  });

  test('reverses entries rather than editing the source and balances the trial balance', () => {
    const reversed = reverseJournalLines(balanced);
    expect(reversed[0]).toMatchObject({ debitMinor: 0, creditMinor: 10_000 });
    expect(reversed[1]).toMatchObject({ debitMinor: 10_000, creditMinor: 0 });
    expect([...trialBalance([...balanced, ...reversed]).values()].reduce((sum, row) => sum + row.debitMinor - row.creditMinor, 0)).toBe(0);
  });
});
