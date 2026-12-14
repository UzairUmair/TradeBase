import { getAccountScope, inReadTransaction } from '@/database/client';
import type { AccountBusiness } from '@/stores/accountSessionStore';
import { SyncFailure, type SyncScope } from './types';

export interface PilotDevice {
  businessId: string;
  deviceId: string;
  generation: number;
  hasInitialRanges: boolean;
  initializationOperationId: string;
  initialized: boolean;
}

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Discovery starts from the device's reviewed local cutover, not arbitrary
 * memberships, environment flags, or public business identifiers. */
export function loadPilotDevices(scope: SyncScope, workspaceGeneration: number, memberships: readonly AccountBusiness[]): Promise<PilotDevice[]> {
  const permitted = new Set(memberships.filter(business => business.localAvailable && !business.archivedAt &&
    ['owner', 'admin'].includes(business.role) && uuid.test(business.id)).map(business => business.id));
  if (!permitted.size) return Promise.resolve([]);
  return inReadTransaction(async db => {
    const current = getAccountScope();
    if (current?.generation !== workspaceGeneration || current.userId !== scope.accountId || current.projectUrl !== scope.projectUrl) {
      throw new SyncFailure('authorization');
    }
    const rows = await db.getAllAsync<{ business_id: string; device_id: string; generation: number; operation_id: string;
      initialized: number; has_initial_ranges: number }>(
      `SELECT d.business_id,d.device_id,d.generation,coalesce(h.operation_id,i.operation_id) AS operation_id,
          h.operation_id IS NOT NULL OR (i.status='confirmed' AND i.server_receipt_json IS NOT NULL) AS initialized,
          a.verified=1 AND (SELECT count(DISTINCT r.document_type)
            FROM sync_document_number_reservations r
            WHERE r.business_id=d.business_id AND r.device_id=d.device_id
              AND r.device_generation=d.generation AND r.first_number IS NOT NULL)=2 AS has_initial_ranges
        FROM sync_device_authority d
        JOIN sync_document_number_authority a USING (business_id,account_id,project_url)
        JOIN businesses b ON b.id=d.business_id AND b.archived_at IS NULL
        LEFT JOIN sync_billing_activation h ON h.business_id=d.business_id AND h.account_id=d.account_id
          AND h.project_url=d.project_url AND h.installation_id=(SELECT installation_id FROM sync_installation WHERE singleton=1)
          AND json_extract(h.receipt_json,'$.schemaVersion')=2 AND json_extract(h.receipt_json,'$.operationId')=h.operation_id
          AND json_extract(h.receipt_json,'$.accountId')=d.account_id AND json_extract(h.receipt_json,'$.receipt.businessId')=d.business_id
          AND json_extract(h.receipt_json,'$.receipt.deviceId')=d.device_id
          AND json_extract(h.receipt_json,'$.receipt.generation')=CAST(d.generation AS TEXT)
          AND EXISTS (SELECT 1 FROM sync_recovery_state s WHERE s.business_id=d.business_id AND s.project_url=d.project_url
            AND s.account_id=d.account_id AND s.state='ready' AND s.snapshot_id=json_extract(h.receipt_json,'$.snapshotId'))
        LEFT JOIN sync_outbox i ON i.local_sequence=(
          SELECT p.local_sequence FROM sync_outbox p WHERE p.business_id=d.business_id AND p.parent_operation_id IS NULL
          ORDER BY p.local_sequence LIMIT 1
        ) AND i.command_type='business.create' AND i.account_id=d.account_id AND i.project_url=d.project_url
        WHERE d.account_id=? AND d.project_url=? AND d.state='active'
          AND NOT EXISTS (SELECT 1 FROM sync_business_state g WHERE g.business_id=d.business_id)
        ORDER BY d.business_id`, scope.accountId, scope.projectUrl,
    );
    return rows.filter(row => permitted.has(row.business_id) && uuid.test(row.device_id) && uuid.test(row.operation_id) &&
      Number.isSafeInteger(row.generation) && row.generation > 0).map(row => ({
      businessId: row.business_id, deviceId: row.device_id, generation: row.generation,
      hasInitialRanges: row.has_initial_ranges === 1, initializationOperationId: row.operation_id,
      initialized: row.initialized === 1,
    }));
  });
}

export function verifyPilotEligibility(raw: unknown, accountId: string, device: PilotDevice): boolean {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new SyncFailure('integrity');
  const result = raw as Record<string, unknown>;
  if (result.schemaVersion !== 1 || result.accountId !== accountId || result.businessId !== device.businessId ||
    result.deviceId !== device.deviceId || result.generation !== String(device.generation) || typeof result.eligible !== 'boolean') {
    throw new SyncFailure('integrity');
  }
  return result.eligible;
}

/** A blocked head cannot cause polling on later commands in its business. */
export function nextPilotDeliveryDelay(scope: SyncScope, businessIds: readonly string[], now: number): Promise<number | null> {
  if (!businessIds.length) return Promise.resolve(null);
  return inReadTransaction(async db => {
    const row = await db.getFirstAsync<{ deadline: number | null }>(
      `SELECT MIN(CASE WHEN o.status IN ('pending','retry_scheduled') THEN o.next_retry_at
        WHEN o.status IN ('uploading','awaiting_confirmation') THEN o.lease_expires_at END) AS deadline
        FROM sync_outbox o WHERE o.account_id=? AND o.project_url=? AND o.parent_operation_id IS NULL
          AND o.payload_json IS NOT NULL AND o.payload_hash IS NOT NULL AND o.local_result_json IS NOT NULL
          AND o.local_sequence IN (
            SELECT (SELECT p.local_sequence FROM sync_outbox p
              WHERE p.business_id=eligible.value AND p.parent_operation_id IS NULL AND p.status<>'confirmed'
              ORDER BY p.local_sequence LIMIT 1)
            FROM json_each(?) eligible
          )`, scope.accountId, scope.projectUrl, JSON.stringify(businessIds),
    );
    return row?.deadline == null ? null : Math.max(0, row.deadline - now);
  });
}
