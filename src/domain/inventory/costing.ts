import { DomainError } from '../errors';
import { roundRatio } from '../money';

export interface StockPosition {
  quantityMilli: number;
  inventoryValueMinor: number;
}

function validatePosition(position: StockPosition): void {
  if (!Number.isSafeInteger(position.quantityMilli) || position.quantityMilli < 0 ||
      !Number.isSafeInteger(position.inventoryValueMinor) || position.inventoryValueMinor < 0 ||
      (position.quantityMilli === 0 && position.inventoryValueMinor !== 0)) {
    throw new DomainError('INVALID_QUANTITY', 'Stock quantity and value must be non-negative safe integers; empty stock must have zero value.');
  }
}

export function receiveWeightedAverage(
  current: StockPosition,
  received: StockPosition,
): StockPosition {
  validatePosition(current);
  validatePosition(received);
  if (current.quantityMilli < 0 || received.quantityMilli <= 0 || current.inventoryValueMinor < 0 || received.inventoryValueMinor < 0) {
    throw new DomainError('INVALID_QUANTITY', 'Stock receipts require non-negative values and positive quantity.');
  }
  const result = {
    quantityMilli: current.quantityMilli + received.quantityMilli,
    inventoryValueMinor: current.inventoryValueMinor + received.inventoryValueMinor,
  };
  validatePosition(result);
  return result;
}

export function issueAtMovingAverage(current: StockPosition, issuedQuantityMilli: number): { costMinor: number; remaining: StockPosition } {
  validatePosition(current);
  if (!Number.isSafeInteger(issuedQuantityMilli) || issuedQuantityMilli <= 0 || issuedQuantityMilli > current.quantityMilli) {
    throw new DomainError('INSUFFICIENT_STOCK', 'Requested quantity exceeds available stock.');
  }
  const costMinor = issuedQuantityMilli === current.quantityMilli
    ? current.inventoryValueMinor
    : roundRatio(BigInt(current.inventoryValueMinor) * BigInt(issuedQuantityMilli), BigInt(current.quantityMilli));
  return {
    costMinor,
    remaining: {
      quantityMilli: current.quantityMilli - issuedQuantityMilli,
      inventoryValueMinor: current.inventoryValueMinor - costMinor,
    },
  };
}

export function assertStockReconciles(position: StockPosition, movementQuantityMilli: number, movementValueMinor: number): void {
  if (position.quantityMilli !== movementQuantityMilli || position.inventoryValueMinor !== movementValueMinor) {
    throw new Error('Cached stock balance does not reconcile to inventory movements.');
  }
}
