import { CryptoDigestAlgorithm, digestStringAsync } from 'expo-crypto';
import type { DatabaseTransaction } from '@/database/client';
import { canonicalJson } from './canonical';

export interface CapturedCommand {
  businessId: string;
  operationId: string;
  operationType: string;
  now: string;
  payload?: unknown;
  parentOperationId?: string;
}

/** Called only inside the same SQLite transaction as the local operation. */
export async function captureCommand(tx: DatabaseTransaction, input: CapturedCommand, existing: boolean): Promise<void> {
  const payload = input.payload === undefined ? null : canonicalJson(input.payload);
  const saved = await tx.getFirstAsync<{ payload: string | null; type: string; parent: string | null }>(
    'SELECT payload_json AS payload,command_type AS type,parent_operation_id AS parent FROM sync_outbox WHERE operation_id=? AND business_id=?', input.operationId, input.businessId);
  if (saved) {
    if (saved.type !== input.operationType || saved.payload !== payload || saved.parent !== (input.parentOperationId ?? null)) throw new Error('This operation ID has already been used with different command inputs.');
    return;
  }
  // Old history has no reconstructable intent. An idempotent old retry is not a migration.
  if (existing) return;
  const hash = payload === null ? null : await digestStringAsync(CryptoDigestAlgorithm.SHA256, payload);
  const previous = await tx.getFirstAsync<{ id: string }>(
    `SELECT operation_id AS id FROM sync_outbox WHERE business_id=? AND parent_operation_id IS NULL ORDER BY local_sequence DESC LIMIT 1`, input.businessId);
  await tx.runAsync(`INSERT INTO sync_outbox(operation_id,business_id,account_id,project_url,installation_id,command_type,payload_json,payload_hash,parent_operation_id,predecessor_id,status,last_error_code,created_at)
    SELECT ?,?,
      (SELECT json_extract(value_json,'$.userId') FROM app_settings WHERE key='account_owner.v1' AND business_id IS NULL LIMIT 1),
      (SELECT json_extract(value_json,'$.projectUrl') FROM app_settings WHERE key='account_owner.v1' AND business_id IS NULL LIMIT 1),
      installation_id,?,?,?,?,?,'recording',?,? FROM sync_installation WHERE singleton=1`,
    input.operationId, input.businessId, input.operationType, payload, hash, input.parentOperationId ?? null,
    input.parentOperationId ? null : previous?.id ?? null, payload === null ? 'missing_command_input' : null, input.now);
}
