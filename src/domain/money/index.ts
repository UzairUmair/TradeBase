import { DomainError } from '../errors';

export const CURRENCY_MINOR_SCALE = 100;
export const QUANTITY_SCALE = 1_000;
export const BASIS_POINT_SCALE = 10_000;
const MAX_SAFE = BigInt(Number.MAX_SAFE_INTEGER);

function checkedInteger(value: number, label: string, minimum = 0): number {
  if (!Number.isSafeInteger(value) || value < minimum) {
    throw new DomainError('INVALID_MONEY', `${label} must be a safe integer of at least ${minimum}.`);
  }
  return value;
}

function toSafeNumber(value: bigint, label: string): number {
  if (value > MAX_SAFE || value < -MAX_SAFE) {
    throw new DomainError('INVALID_MONEY', `${label} exceeds the supported safe integer range.`);
  }
  return Number(value);
}

function sumMinorUnits(values: readonly number[], label: string): number {
  return toSafeNumber(values.reduce((sum, value) => sum + BigInt(checkedInteger(value, label)), 0n), label);
}

function validateBasisPoints(rateBps: number): void {
  if (!Number.isSafeInteger(rateBps) || rateBps < 0 || rateBps > BASIS_POINT_SCALE) {
    throw new DomainError('INVALID_PERCENTAGE', 'Percentage must be between 0% and 100%.');
  }
}

/** Parse user-entered currency without passing through binary float arithmetic. */
export function parseMinorUnits(input: string, fractionDigits = 2): number {
  const value = input.trim();
  const match = /^([+-]?)(\d+)(?:\.(\d+))?$/.exec(value);
  if (!match || !Number.isInteger(fractionDigits) || fractionDigits < 0 || fractionDigits > 4) {
    throw new DomainError('INVALID_MONEY', 'Enter a valid amount using digits and a decimal point.');
  }
  const fraction = match[3] ?? '';
  if (fraction.length > fractionDigits) {
    throw new DomainError('INVALID_MONEY', `This currency supports at most ${fractionDigits} decimal places.`);
  }
  const scale = 10n ** BigInt(fractionDigits);
  const magnitude = BigInt(match[2]) * scale + BigInt(fraction.padEnd(fractionDigits, '0') || '0');
  return toSafeNumber(match[1] === '-' ? -magnitude : magnitude, 'Amount');
}

export function formatMinorUnits(amountMinor: number, fractionDigits = 2): string {
  if (!Number.isInteger(fractionDigits) || fractionDigits < 0 || fractionDigits > 4) {
    throw new DomainError('INVALID_MONEY', 'Currency precision must be between zero and four digits.');
  }
  checkedInteger(Math.abs(amountMinor), 'Amount');
  const scale = 10 ** fractionDigits;
  const whole = Math.floor(Math.abs(amountMinor) / scale);
  const fraction = String(Math.abs(amountMinor) % scale).padStart(fractionDigits, '0');
  return `${amountMinor < 0 ? '-' : ''}${whole}${fractionDigits ? `.${fraction}` : ''}`;
}

/** Half away from zero, implemented with integer numerator/denominator. */
export function roundRatio(numerator: number | bigint, denominator: number | bigint): number {
  const n = typeof numerator === 'bigint' ? numerator : BigInt(checkedInteger(Math.abs(numerator), 'Numerator')) * BigInt(Math.sign(numerator));
  const d = typeof denominator === 'bigint' ? denominator : BigInt(checkedInteger(denominator, 'Denominator', 1));
  if (d <= 0n) throw new DomainError('INVALID_MONEY', 'The rounding denominator must be positive.');
  const sign = n < 0n ? -1n : 1n;
  const absolute = n < 0n ? -n : n;
  return toSafeNumber(sign * ((absolute + d / 2n) / d), 'Rounded amount');
}

export function multiplyPriceByQuantity(unitPriceMinor: number, quantityMilli: number): number {
  checkedInteger(unitPriceMinor, 'Unit price');
  if (!Number.isSafeInteger(quantityMilli) || quantityMilli < 0) {
    throw new DomainError('INVALID_QUANTITY', 'Quantity must be a non-negative safe integer in milli-units.');
  }
  return roundRatio(BigInt(unitPriceMinor) * BigInt(quantityMilli), BigInt(QUANTITY_SCALE));
}

export function percentageOf(amountMinor: number, rateBps: number): number {
  checkedInteger(amountMinor, 'Taxable amount');
  validateBasisPoints(rateBps);
  return roundRatio(BigInt(amountMinor) * BigInt(rateBps), BigInt(BASIS_POINT_SCALE));
}

export interface Discount {
  kind: 'fixed' | 'percentage';
  /** Minor units for fixed, basis points for percentage. */
  value: number;
}

export interface PricedLineInput {
  id: string;
  /** Stable tie breaker that preserves catalog order while distinguishing duplicate lines. */
  allocationKey?: string;
  quantityMilli: number;
  unitPriceMinor: number;
  discount?: Discount;
  taxRateBps?: number;
  taxInclusive?: boolean;
  taxEligible?: boolean;
}

export interface ChargeInput {
  amountMinor: number;
  taxRateBps?: number;
  taxInclusive?: boolean;
}

export interface InvoiceCalculationInput {
  lines: readonly PricedLineInput[];
  invoiceDiscountMinor?: number;
  shipping?: ChargeInput;
  additionalCharges?: readonly ChargeInput[];
}

export interface CalculatedLine {
  id: string;
  quantityMilli: number;
  grossMinor: number;
  itemDiscountMinor: number;
  invoiceDiscountMinor: number;
  taxableMinor: number;
  taxMinor: number;
  totalMinor: number;
}

export interface InvoiceTotals {
  grossMinor: number;
  itemDiscountMinor: number;
  invoiceDiscountMinor: number;
  subtotalMinor: number;
  taxMinor: number;
  shippingMinor: number;
  additionalChargesMinor: number;
  totalMinor: number;
  lines: CalculatedLine[];
}

/** Deterministic largest-remainder allocation; ID breaks exact ties. */
export function allocateProportionally(total: number, weights: readonly { id: string; weight: number; allocationKey?: string }[]): Map<string, number> {
  checkedInteger(total, 'Allocated amount');
  if (new Set(weights.map((part) => part.id)).size !== weights.length) {
    throw new DomainError('INVALID_ALLOCATION', 'Allocation line identifiers must be unique.');
  }
  weights.forEach((part) => checkedInteger(part.weight, 'Allocation weight'));
  const eligible = weights.filter((part) => part.weight > 0);
  const denominator = eligible.reduce((sum, part) => sum + BigInt(checkedInteger(part.weight, 'Allocation weight')), 0n);
  if (total === 0 || denominator === 0n) {
    if (total > 0) throw new DomainError('DISCOUNT_TOO_LARGE', 'There is no eligible amount to receive the discount.');
    return new Map(weights.map((part) => [part.id, 0]));
  }
  if (BigInt(total) > denominator) throw new DomainError('DISCOUNT_TOO_LARGE', 'Allocated amount exceeds eligible value.');
  const requested = BigInt(total);
  const rows = eligible.map((part) => {
    const numerator = requested * BigInt(part.weight);
    return { id: part.id, allocationKey: part.allocationKey ?? part.id, amount: numerator / denominator, remainder: numerator % denominator };
  });
  let remaining = requested - rows.reduce((sum, row) => sum + row.amount, 0n);
  rows.sort((a, b) => (a.remainder === b.remainder ? (a.allocationKey < b.allocationKey ? -1 : a.allocationKey > b.allocationKey ? 1 : 0) : a.remainder > b.remainder ? -1 : 1));
  for (const row of rows) {
    if (remaining === 0n) break;
    row.amount += 1n;
    remaining -= 1n;
  }
  return new Map([
    ...weights.filter((part) => part.weight === 0).map((part) => [part.id, 0] as const),
    ...rows.map((row) => [row.id, toSafeNumber(row.amount, 'Allocated amount')] as const),
  ]);
}

function taxFromInclusive(totalInclusiveMinor: number, taxRateBps: number): number {
  validateBasisPoints(taxRateBps);
  if (taxRateBps === 0) return 0;
  return roundRatio(BigInt(totalInclusiveMinor) * BigInt(taxRateBps), BigInt(BASIS_POINT_SCALE + taxRateBps));
}

function chargeTotals(charge: ChargeInput | undefined): { total: number; tax: number } {
  if (!charge) return { total: 0, tax: 0 };
  checkedInteger(charge.amountMinor, 'Additional charge');
  const rate = charge.taxRateBps ?? 0;
  validateBasisPoints(rate);
  if (charge.taxInclusive) return { total: charge.amountMinor, tax: taxFromInclusive(charge.amountMinor, rate) };
  const tax = percentageOf(charge.amountMinor, rate);
  return { total: sumMinorUnits([charge.amountMinor, tax], 'Additional charge total'), tax };
}

export function calculateInvoice(input: InvoiceCalculationInput): InvoiceTotals {
  if (new Set(input.lines.map((line) => line.id)).size !== input.lines.length) {
    throw new DomainError('INVALID_ALLOCATION', 'Invoice line identifiers must be unique.');
  }
  const lineBase = input.lines.map((line) => {
    if (!line.id) throw new DomainError('INVALID_MONEY', 'Each invoice line requires a stable identifier.');
    if (!Number.isSafeInteger(line.quantityMilli) || line.quantityMilli <= 0) {
      throw new DomainError('INVALID_QUANTITY', 'Invoice quantities must be greater than zero.');
    }
    const grossMinor = multiplyPriceByQuantity(line.unitPriceMinor, line.quantityMilli);
    const discount = line.discount;
    const taxRateBps = line.taxRateBps ?? 0;
    validateBasisPoints(taxRateBps);
    let itemDiscountMinor = 0;
    if (discount) {
      if (discount.kind === 'fixed') itemDiscountMinor = checkedInteger(discount.value, 'Line discount');
      else itemDiscountMinor = percentageOf(grossMinor, discount.value);
    }
    if (itemDiscountMinor > grossMinor) throw new DomainError('DISCOUNT_TOO_LARGE', 'A line discount cannot exceed its line amount.');
    const eligibleAmount = grossMinor - itemDiscountMinor;
    return { line, grossMinor, itemDiscountMinor, eligibleAmount };
  });
  const beforeInvoiceDiscount = sumMinorUnits(lineBase.map((line) => line.eligibleAmount), 'Eligible amount');
  const invoiceDiscountMinor = input.invoiceDiscountMinor ?? 0;
  checkedInteger(invoiceDiscountMinor, 'Invoice discount');
  if (invoiceDiscountMinor > beforeInvoiceDiscount) {
    throw new DomainError('DISCOUNT_TOO_LARGE', 'Invoice discount cannot exceed eligible item value.');
  }
  const allocations = allocateProportionally(invoiceDiscountMinor, lineBase.map((line) => ({
    id: line.line.id,
    weight: line.eligibleAmount,
    allocationKey: line.line.allocationKey,
  })));
  const lines = lineBase.map(({ line, grossMinor, itemDiscountMinor, eligibleAmount }): CalculatedLine => {
    const documentPart = allocations.get(line.id) ?? 0;
    const reducedAmount = eligibleAmount - documentPart;
    const taxRate = line.taxEligible === false ? 0 : (line.taxRateBps ?? 0);
    const taxMinor = line.taxInclusive ? taxFromInclusive(reducedAmount, taxRate) : percentageOf(reducedAmount, taxRate);
    const taxableMinor = line.taxInclusive ? reducedAmount - taxMinor : reducedAmount;
    return {
      id: line.id,
      quantityMilli: line.quantityMilli,
      grossMinor,
      itemDiscountMinor,
      invoiceDiscountMinor: documentPart,
      taxableMinor,
      taxMinor,
      totalMinor: line.taxInclusive ? reducedAmount : sumMinorUnits([reducedAmount, taxMinor], 'Invoice line total'),
    };
  });
  const shipping = chargeTotals(input.shipping);
  const additional = (input.additionalCharges ?? []).map(chargeTotals);
  const itemDiscountTotal = sumMinorUnits(lineBase.map((line) => line.itemDiscountMinor), 'Item discounts');
  const subtotalMinor = sumMinorUnits(lines.map((line) => line.taxableMinor), 'Invoice subtotal');
  const taxMinor = sumMinorUnits([...lines.map((line) => line.taxMinor), shipping.tax, ...additional.map((charge) => charge.tax)], 'Invoice tax');
  const additionalChargesMinor = sumMinorUnits(additional.map((charge) => charge.total), 'Additional charges');
  const totalMinor = sumMinorUnits([...lines.map((line) => line.totalMinor), shipping.total, additionalChargesMinor], 'Invoice total');
  return {
    grossMinor: sumMinorUnits(lineBase.map((line) => line.grossMinor), 'Invoice gross'),
    itemDiscountMinor: itemDiscountTotal,
    invoiceDiscountMinor,
    subtotalMinor,
    taxMinor,
    shippingMinor: shipping.total,
    additionalChargesMinor,
    totalMinor,
    lines,
  };
}

export function outstandingBalance(totalMinor: number, allocatedMinor: number): number {
  checkedInteger(totalMinor, 'Document total');
  checkedInteger(allocatedMinor, 'Allocated payment');
  if (allocatedMinor > totalMinor) throw new DomainError('INVALID_ALLOCATION', 'Payments allocated cannot exceed the document total.');
  return totalMinor - allocatedMinor;
}

export interface ReturnAllocation {
  quantityMilli: number;
  subtotalMinor: number;
  taxMinor: number;
  totalMinor: number;
}

/** Allocate from original snapshots using cumulative differences, so split returns sum exactly. */
export function calculateReturnAllocation(input: {
  originalQuantityMilli: number;
  previouslyReturnedMilli: number;
  requestedQuantityMilli: number;
  originalSubtotalMinor: number;
  originalTaxMinor: number;
}): ReturnAllocation {
  const { originalQuantityMilli: original, previouslyReturnedMilli: previous, requestedQuantityMilli: requested } = input;
  checkedInteger(input.originalSubtotalMinor, 'Original line subtotal');
  checkedInteger(input.originalTaxMinor, 'Original line tax');
  if (!Number.isSafeInteger(original) || original <= 0 || !Number.isSafeInteger(previous) || previous < 0 || !Number.isSafeInteger(requested) || requested <= 0 || previous + requested > original) {
    throw new DomainError('RETURN_LIMIT_EXCEEDED', 'Returned quantity cannot exceed the original unreturned quantity.');
  }
  const split = (amount: number) => roundRatio(BigInt(amount) * BigInt(previous + requested), BigInt(original)) - roundRatio(BigInt(amount) * BigInt(previous), BigInt(original));
  const subtotalMinor = split(input.originalSubtotalMinor);
  const taxMinor = split(input.originalTaxMinor);
  return { quantityMilli: requested, subtotalMinor, taxMinor, totalMinor: sumMinorUnits([subtotalMinor, taxMinor], 'Return total') };
}
