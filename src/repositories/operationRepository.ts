import type { DatabaseTransaction } from '@/database/client';
import { DomainError } from '@/domain/errors';
import { captureCommand, type CapturedCommand } from '@/sync/capture';
import { markCommandChanged } from '@/sync/events';

export interface CompletedOperation {
  state: 'started' | 'completed' | 'failed';
  operationType: string;
  entityType: string | null;
  entityId: string | null;
  resultJson: string | null;
}

export async function beginOperation(
  tx: DatabaseTransaction,
  input: CapturedCommand,
): Promise<CompletedOperation | null> {
  const found = await tx.getFirstAsync<CompletedOperation>(
    `SELECT state, operation_type AS operationType, entity_type AS entityType,
            entity_id AS entityId, result_json AS resultJson
       FROM operations WHERE business_id = ? AND id = ?`,
    input.businessId,
    input.operationId,
  );
  if (found) {
    if (found.operationType !== input.operationType) {
      throw new DomainError('DUPLICATE_OPERATION', 'This operation ID has already been used for a different action.');
    }
    await captureCommand(tx, input, true);
    if (found.state === 'completed') return found;
    if (found.state === 'started') {
      throw new DomainError('DUPLICATE_OPERATION', 'This operation is already in progress.');
    }
    await tx.runAsync(
      `UPDATE operations SET state='started', result_json=NULL, completed_at=NULL
       WHERE business_id=? AND id=?`,
      input.businessId,
      input.operationId,
    );
    return null;
  }
  await tx.runAsync(
    `INSERT INTO operations (id, business_id, operation_type, state, created_at)
     VALUES (?, ?, ?, 'started', ?)`,
    input.operationId,
    input.businessId,
    input.operationType,
    input.now,
  );
  await captureCommand(tx, input, false);
  return null;
}

export async function completeOperation(
  tx: DatabaseTransaction,
  input: { businessId: string; operationId: string; entityType: string; entityId: string; result?: unknown; now: string },
): Promise<void> {
  const result = await tx.runAsync(
    `UPDATE operations
       SET state='completed', entity_type=?, entity_id=?, result_json=?, completed_at=?
     WHERE business_id=? AND id=? AND state='started'`,
    input.entityType,
    input.entityId,
    JSON.stringify(input.result ?? { id: input.entityId }),
    input.now,
    input.businessId,
    input.operationId,
  );
  if (result.changes !== 1) throw new Error('Operation could not be marked complete.');
  markCommandChanged(tx);
}

export async function appendAudit(
  tx: DatabaseTransaction,
  input: {
    id: string;
    businessId: string;
    operationId?: string;
    action: string;
    entityType: string;
    entityId: string;
    summary?: Readonly<Record<string, string | number | boolean | null>>;
    now: string;
  },
): Promise<void> {
  await tx.runAsync(
    `INSERT INTO audit_logs (id, business_id, operation_id, action, entity_type, entity_id, summary_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    input.id,
    input.businessId,
    input.operationId ?? null,
    input.action,
    input.entityType,
    input.entityId,
    JSON.stringify(input.summary ?? {}),
    input.now,
  );
}
