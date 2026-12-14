import { expect, test } from '@jest/globals';
import { validateBillingRecoveryReceipt as validate } from '../billingRecoveryReceipt';
import { SyncFailure } from '../types';

const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const request = { businessId: id(1), deviceId: id(2), snapshotId: id(3), confirmedPreviousDevice: id(4),
  expectedGeneration: 7, expectedFrontier: '9007199254740993' };
const scope = { businessId: id(1), deviceId: id(2), schemaVersion: 1, generation: '8' };
const invoiceRange = { ...scope, reservationId: id(5), prefix: 'INV-', documentType: 'invoice', width: 6,
  firstNumber: '1', nextUnreserved: '65' };
const purchaseRange = { ...invoiceRange, reservationId: id(6), prefix: 'PUR-', documentType: 'purchase',
  firstNumber: '65', nextUnreserved: '129' };
const receipt = { ...scope, frontier: request.expectedFrontier, invoiceRange, purchaseRange };

test('exact retries preserve bigint frontier and return detached immutable ranges', () => {
  const input = { ...receipt, invoiceRange: { ...invoiceRange } };
  const result = validate(request, input);
  input.invoiceRange.prefix = 'OTHER';
  expect(result).toEqual(receipt);
  expect(result).toEqual(validate(request, receipt));
  expect([result, result.invoiceRange, result.purchaseRange].every(Object.isFrozen)).toBe(true);
});

test.each([{ generation: '7' }, { generation: 8 }, { businessId: id(7) }, { deviceId: id(4) },
  { frontier: '9007199254740992' }, { schemaVersion: 2 }, { extra: true }, { invoiceRange: null },
  { purchaseRange: invoiceRange }, { purchaseRange: { ...purchaseRange, reservationId: id(5) } },
  { purchaseRange: { ...purchaseRange, firstNumber: '66', nextUnreserved: '130' } },
  { purchaseRange: { ...purchaseRange, firstNumber: '64', nextUnreserved: '128' } },
])('rejects invalid envelope or pair %#', patch => {
  expect(() => validate(request, { ...receipt, ...patch })).toThrow(SyncFailure);
});

for (const key of ['invoiceRange', 'purchaseRange'] as const) {
  test.each([{ businessId: id(7) }, { deviceId: id(4) }, { generation: '9' }, { schemaVersion: '1' },
    { width: '6' }, { prefix: 'bad' }, { reservationId: 'invalid' }, { firstNumber: '01' },
    { firstNumber: 1 }, { nextUnreserved: '9007199254740992' }, { nextUnreserved: '128' }, { extra: true },
  ])(`rejects invalid ${key} %#`, patch => {
    expect(() => validate(request, { ...receipt, [key]: { ...receipt[key], ...patch } })).toThrow(SyncFailure);
  });
}

test.each([{ confirmedPreviousDevice: id(2) }, { snapshotId: '' }, { expectedGeneration: Number.MAX_SAFE_INTEGER },
  { expectedGeneration: 0 }, { expectedFrontier: '01' }, { expectedFrontier: '9223372036854775808' },
])('rejects invalid request even with matching frontier %#', patch => {
  const invalid = { ...request, ...patch };
  expect(() => validate(invalid, { ...receipt, frontier: invalid.expectedFrontier })).toThrow(SyncFailure);
});
