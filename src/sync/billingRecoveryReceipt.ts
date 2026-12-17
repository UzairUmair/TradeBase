import { decimalCursor } from './download';
import { SyncFailure } from './types';

type Replacement = Readonly<{
  businessId: string;
  deviceId: string;
  snapshotId: string;
  confirmedPreviousDevice: string;
  expectedGeneration: number;
  expectedFrontier: string;
}>;

function requireIntegrity(condition: unknown): asserts condition {
  if (!condition) throw new SyncFailure('integrity');
}

function fields(value: unknown, keys: string[]): Record<string, unknown> {
  requireIntegrity(value !== null && typeof value === 'object' && !Array.isArray(value));
  const prototype = Object.getPrototypeOf(value);
  requireIntegrity((prototype === Object.prototype || prototype === null) && Object.keys(value).length === keys.length &&
    keys.every(key => Object.prototype.propertyIsEnumerable.call(value, key)));
  return value as Record<string, unknown>;
}

function uuid(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value);
}

function numberBoundary(value: unknown) {
  requireIntegrity(typeof value === 'string' && /^[1-9][0-9]{0,15}$/.test(value) && Number.isSafeInteger(Number(value)));
  return Number(value);
}

export function validateBillingRecoveryPreview(scope: {
  accountId: string; businessId: string; deviceId: string; snapshotId: string; generation: number; frontier: string;
}, value: unknown): string {
  const preview = fields(value, ['schemaVersion', 'accountId', 'businessId', 'deviceId', 'snapshotId',
    'previousDeviceId', 'generation', 'frontier']);
  requireIntegrity(preview.schemaVersion === 1 && preview.accountId === scope.accountId &&
    preview.businessId === scope.businessId && preview.deviceId === scope.deviceId && preview.snapshotId === scope.snapshotId &&
    preview.generation === String(scope.generation) && preview.frontier === scope.frontier &&
    uuid(preview.previousDeviceId) && preview.previousDeviceId !== scope.deviceId);
  return preview.previousDeviceId;
}

/** Checks a decoded SQL receipt only. Snapshot and prior writer are not echoed;
 * the caller must retain the original request and verify projection readiness separately. */
export function validateBillingRecoveryReceipt(request: Replacement, value: unknown) {
  const { businessId, deviceId, snapshotId, confirmedPreviousDevice, expectedGeneration, expectedFrontier } = request;
  requireIntegrity([businessId, deviceId, snapshotId, confirmedPreviousDevice].every(uuid) && deviceId !== confirmedPreviousDevice);
  requireIntegrity(Number.isSafeInteger(expectedGeneration) && expectedGeneration >= 1 && expectedGeneration < Number.MAX_SAFE_INTEGER);
  requireIntegrity(typeof expectedFrontier === 'string');
  try {
    decimalCursor(expectedFrontier);
  } catch {
    throw new SyncFailure('integrity');
  }
  const generation = String(expectedGeneration + 1);
  const scope = { schemaVersion: 1, businessId, deviceId, generation } as const;
  function scoped(input: unknown, keys: string[]) {
    const row = fields(input, [...Object.keys(scope), ...keys]);
    requireIntegrity(Object.entries(scope).every(([key, expected]) => row[key] === expected));
    return row;
  }
  const receipt = scoped(value, ['frontier', 'invoiceRange', 'purchaseRange']);
  requireIntegrity(receipt.frontier === expectedFrontier);
  function range<K extends 'invoice' | 'purchase'>(documentType: K) {
    const row = scoped(receipt[`${documentType}Range`], ['documentType', 'reservationId', 'prefix', 'width', 'firstNumber', 'nextUnreserved']);
    const { reservationId, prefix } = row;
    requireIntegrity(row.documentType === documentType && uuid(reservationId) && row.width === 6 &&
      typeof prefix === 'string' && /^[A-Z0-9-]{1,12}$/.test(prefix));
    const first = numberBoundary(row.firstNumber);
    const end = numberBoundary(row.nextUnreserved);
    requireIntegrity(end - first === 64);
    return Object.freeze({ ...scope, documentType, reservationId, prefix, width: 6 as const,
      firstNumber: String(first), nextUnreserved: String(end) });
  }
  const invoiceRange = range('invoice');
  const purchaseRange = range('purchase');
  requireIntegrity(invoiceRange.reservationId !== purchaseRange.reservationId && invoiceRange.nextUnreserved === purchaseRange.firstNumber);
  return Object.freeze({ ...scope, frontier: expectedFrontier, invoiceRange, purchaseRange });
}

export type BillingReplacement = Replacement & { readonly operationId: string; readonly accountId: string };

export function assertBillingReplacement(input: BillingReplacement) {
  const { accountId, operationId, businessId, deviceId, snapshotId, confirmedPreviousDevice, expectedGeneration, expectedFrontier } = input;
  requireIntegrity([accountId, operationId, businessId, deviceId, snapshotId, confirmedPreviousDevice].every(uuid) &&
    deviceId !== confirmedPreviousDevice && Number.isSafeInteger(expectedGeneration) && expectedGeneration > 0 &&
    expectedGeneration < Number.MAX_SAFE_INTEGER && typeof expectedFrontier === 'string' && expectedFrontier !== '0');
  try { decimalCursor(expectedFrontier); } catch { throw new SyncFailure('integrity'); }
}

export function validateBillingRecoveryReceiptV2(input: BillingReplacement, value: unknown) {
  assertBillingReplacement(input);
  const row = fields(value, ['schemaVersion', 'operationId', 'accountId', 'snapshotId', 'previousDeviceId', 'previousGeneration', 'receipt']);
  const { accountId, operationId, snapshotId, confirmedPreviousDevice: previousDeviceId } = input;
  const previousGeneration = String(input.expectedGeneration);
  requireIntegrity(row.schemaVersion === 2 && row.operationId === operationId && row.accountId === accountId &&
    row.snapshotId === snapshotId && row.previousDeviceId === previousDeviceId && row.previousGeneration === previousGeneration);
  return Object.freeze({ schemaVersion: 2 as const, operationId, accountId, snapshotId, previousDeviceId, previousGeneration,
    receipt: validateBillingRecoveryReceipt(input, row.receipt) });
}
