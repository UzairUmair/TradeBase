import { inWriteTransaction, requireAccountScope, type DatabaseTransaction } from '@/database/client';
import { canonicalJson, utf8Bytes } from './canonical';
import { SyncFailure, type OutboxCommand, type OutboxStore, type OutboxSummary, type SyncScope } from './types';
import { persistEntityMappings } from './identity';

export const MAX_COMMAND_BYTES = 256 * 1024;
export const LEASE_MS = 120_000;

/** Capture the workspace generation too: a late response cannot open a new handle. */
export function createOutboxStore(requestedScope: SyncScope): OutboxStore {
  const scope = { ...requestedScope };
  const account = requireAccountScope();
  const guard = () => {
    const current = requireAccountScope();
    if (current.generation !== account.generation || current.userId !== scope.accountId || current.projectUrl !== scope.projectUrl) throw new Error('Synchronization account changed.');
  };
  const write = async <T>(work: (db: DatabaseTransaction) => Promise<T>) => { guard(); return inWriteTransaction(async db => { guard(); const result = await work(db); guard(); return result; }); };
  const updated = (changes: number) => { if (changes !== 1) throw new Error('Synchronization lease changed.'); };
  return {
    claim: (now, leaseId, businesses, remainingBytes = MAX_COMMAND_BYTES) => write(async db => {
      if (!businesses.length) return null;
      // One head per business. An unaccepted predecessor blocks its dependants.
      // The SQL transaction provides the cross-tab/process claim boundary.
      const row = await db.getFirstAsync<OutboxCommand>(`SELECT o.operation_id AS operationId,o.business_id AS businessId,o.account_id AS accountId,o.project_url AS projectUrl,
        o.installation_id AS installationId,o.command_type AS commandType,o.payload_version AS payloadVersion,o.payload_json AS payloadJson,o.payload_hash AS payloadHash,
        o.local_result_json AS localResultJson,o.local_sequence AS localSequence,o.attempt_count AS attemptCount
        FROM sync_outbox o WHERE o.account_id=? AND o.project_url=? AND o.parent_operation_id IS NULL
          AND NOT EXISTS(SELECT 1 FROM sync_business_state g WHERE g.business_id=o.business_id)
          AND o.local_sequence IN (SELECT (SELECT p.local_sequence FROM sync_outbox p WHERE p.business_id=eligible.value AND p.parent_operation_id IS NULL AND p.status<>'confirmed' ORDER BY p.local_sequence LIMIT 1) FROM json_each(?) eligible)
          AND o.payload_json IS NOT NULL AND o.payload_hash IS NOT NULL AND o.local_result_json IS NOT NULL
          AND ((o.status IN ('pending','retry_scheduled') AND o.next_retry_at<=?) OR (o.status IN ('uploading','awaiting_confirmation') AND o.lease_expires_at<=?))
        ORDER BY o.next_retry_at,o.local_sequence LIMIT 1`, scope.accountId, scope.projectUrl, JSON.stringify(businesses), now, now);
      if (!row) return null;
      if (utf8Bytes(row.payloadJson) > MAX_COMMAND_BYTES) {
        await db.runAsync("UPDATE sync_outbox SET status='requires_review',last_error_code='payload_too_large' WHERE operation_id=?", row.operationId);
        return null;
      }
      if (utf8Bytes(row.payloadJson) > remainingBytes) return null;
      const result = await db.runAsync(`UPDATE sync_outbox SET status='uploading',attempt_count=attempt_count+1,lease_id=?,lease_expires_at=?,last_error_code=NULL WHERE operation_id=?`, leaseId, now + LEASE_MS, row.operationId);
      updated(result.changes);
      return { ...row, leaseId, attemptCount: row.attemptCount + 1 };
    }),
    awaiting: row => write(async db => {
      updated((await db.runAsync("UPDATE sync_outbox SET status='awaiting_confirmation' WHERE operation_id=? AND lease_id=? AND status='uploading'", row.operationId, row.leaseId)).changes);
    }),
    confirm: (row, receipt, now) => write(async db => {
      if (receipt.accountId !== scope.accountId || receipt.projectUrl !== scope.projectUrl || receipt.operationId !== row.operationId || receipt.businessId !== row.businessId || receipt.payloadHash !== row.payloadHash || !receipt.commitReference || receipt.result === undefined) throw new SyncFailure('integrity');
      const children = await db.getAllAsync<{ id: string }>(`WITH RECURSIVE children(id) AS (SELECT operation_id FROM sync_outbox WHERE parent_operation_id=? UNION ALL SELECT o.operation_id FROM sync_outbox o JOIN children c ON o.parent_operation_id=c.id) SELECT id FROM children ORDER BY id`, row.operationId);
      if (canonicalJson(children.map(child => child.id)) !== canonicalJson([...receipt.coveredOperationIds].sort())) throw new SyncFailure('integrity');
      if (receipt.entityMappings) {
        if (![1, 2].includes(receipt.receiptVersion ?? 1) || !receipt.serverRevision) throw new SyncFailure('integrity');
        const permitted = new Set([row.operationId, ...children.map(child => child.id)]);
        if (receipt.entityMappings.some(mapping => !permitted.has(mapping.operationId))) throw new SyncFailure('integrity');
        await persistEntityMappings(db, row, receipt.entityMappings, new Date(now).toISOString());
      }
      const encoded = canonicalJson(receipt);
      updated((await db.runAsync(`UPDATE sync_outbox SET status='confirmed',server_acknowledged_at=?,server_commit_reference=?,server_receipt_json=?,lease_id=NULL,lease_expires_at=NULL,last_error_code=NULL
        WHERE operation_id=? AND lease_id=? AND status='awaiting_confirmation'`, new Date(now).toISOString(), receipt.commitReference, encoded, row.operationId, row.leaseId)).changes);
      for (const child of children) updated((await db.runAsync(`UPDATE sync_outbox SET status='confirmed',server_acknowledged_at=?,server_commit_reference=?,server_receipt_json=? WHERE operation_id=? AND status='covered_by_parent'`, new Date(now).toISOString(), receipt.commitReference, encoded, child.id)).changes);
    }),
    fail: (row, status, code, nextRetryAt, discrepancy) => write(async db => {
      updated((await db.runAsync(`UPDATE sync_outbox SET status=?,last_error_code=?,next_retry_at=?,lease_id=NULL,lease_expires_at=NULL WHERE operation_id=? AND lease_id=? AND status IN ('uploading','awaiting_confirmation')`, status, code, nextRetryAt, row.operationId, row.leaseId)).changes);
      if (status === 'requires_review' && discrepancy !== undefined) await db.runAsync(`INSERT OR IGNORE INTO sync_reconciliation_issues(operation_id,business_id,code,details_json,recorded_at) VALUES (?,?,?,?,?)`, row.operationId, row.businessId, code, canonicalJson(discrepancy), new Date().toISOString());
    }),
    summary: () => write(async db => {
      const result = await db.getFirstAsync<OutboxSummary>(`SELECT
        COUNT(*) FILTER(WHERE status<>'confirmed' AND parent_operation_id IS NULL) AS pending,
        COUNT(*) FILTER(WHERE status IN ('requires_review','authorization_required','dependency_blocked')) AS review,
        COUNT(*) FILTER(WHERE status='confirmed' AND parent_operation_id IS NULL) AS confirmed,
        COUNT(*) FILTER(WHERE status IN ('uploading','awaiting_confirmation')) AS active,
        COUNT(*) FILTER(WHERE account_id IS NULL OR project_url IS NULL) AS unbound,
        MIN(CASE WHEN status='retry_scheduled' THEN next_retry_at WHEN status IN ('uploading','awaiting_confirmation') THEN lease_expires_at END) AS nextRetryAt
        FROM sync_outbox WHERE (account_id=? AND project_url=?) OR account_id IS NULL`, scope.accountId, scope.projectUrl);
      return result!;
    }),
  };
}
