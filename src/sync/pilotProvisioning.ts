import type { CloudAuthClient } from '@/cloud/client';
import { getAccountScope, inReadTransaction, inWriteTransaction, type DatabaseTransaction } from '@/database/client';
import { useAccountSessionStore } from '@/stores/accountSessionStore';
import { markCommandChanged } from './events';
import { createProductionDelivery } from './productionDelivery';
import { SyncFailure, type SyncScope } from './types';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export async function findPilotEnrollmentCandidates(scope: SyncScope, businessIds: readonly string[]) {
  if (!businessIds.length) return [];
  return inReadTransaction(tx => tx.getAllAsync<{ businessId: string; operationId: string }>(
    `SELECT i.business_id AS businessId,i.operation_id AS operationId
      FROM sync_outbox i JOIN business_settings s ON s.business_id=i.business_id
        AND s.key='canonical_initialization.v1' AND json_extract(s.value_json,'$.operationId')=i.operation_id
      WHERE i.account_id=? AND i.project_url=? AND i.business_id IN (SELECT value FROM json_each(?))
        AND i.command_type='business.create' AND i.status='pending' AND i.attempt_count=0
        AND NOT EXISTS (SELECT 1 FROM operations o WHERE o.business_id=i.business_id AND o.id<>i.operation_id)
        AND NOT EXISTS (SELECT 1 FROM sync_device_authority d WHERE d.business_id=i.business_id AND d.state='active')
      ORDER BY i.local_sequence`, scope.accountId, scope.projectUrl, JSON.stringify(businessIds),
  ));
}

/** Internal pilot provisioning. Call for the reviewed synthetic business
 * only. The result supplies the IDs for the separately approved server grant.
 * Run again after server approval to activate the matching local device. */
export async function prepareInitialPilot(input: SyncScope & {
  auth: CloudAuthClient;
  businessId: string;
  initializationOperationId: string;
  signal: AbortSignal;
  approvedOnly?: boolean;
}) {
  const { auth, businessId, initializationOperationId, signal } = input;
  const account = auth.captureAccount();
  const workspace = getAccountScope();
  if (!workspace || ![input.accountId, businessId, initializationOperationId].every(value => uuid.test(value))) {
    throw new SyncFailure('authorization');
  }
  const guard = () => {
    auth.assertAccount(account);
    const session = useAccountSessionStore.getState();
    const current = getAccountScope();
    if (signal.aborted) throw new SyncFailure('network');
    if (account.userId !== input.accountId || account.url !== input.projectUrl || current?.generation !== workspace.generation ||
      current.userId !== input.accountId || current.projectUrl !== input.projectUrl || session.user?.id !== input.accountId ||
      !session.online || !session.businesses.some(b => b.id === businessId && b.ownerUserId === input.accountId &&
        b.role === 'owner' && b.localAvailable && !b.archivedAt)) throw new SyncFailure('authorization');
  };
  const initial = async (tx: DatabaseTransaction) => {
    const row = await tx.getFirstAsync<{ installation_id: string }>(
      `SELECT i.installation_id FROM sync_outbox i
         JOIN sync_installation installation ON installation.singleton=1 AND installation.installation_id=i.installation_id
         JOIN businesses b ON b.id=i.business_id AND b.archived_at IS NULL
         JOIN business_settings s ON s.business_id=b.id AND s.key='canonical_initialization.v1'
           AND json_extract(s.value_json,'$.operationId')=i.operation_id
         WHERE i.business_id=? AND i.account_id=? AND i.project_url=? AND i.operation_id=?
           AND i.command_type='business.create' AND i.parent_operation_id IS NULL AND i.status='pending'
           AND i.attempt_count=0
           AND NOT EXISTS (SELECT 1 FROM operations p WHERE p.business_id=i.business_id AND p.id<>i.operation_id)
           AND NOT EXISTS (SELECT 1 FROM journal_entries j WHERE j.business_id=i.business_id)
           AND NOT EXISTS (SELECT 1 FROM invoices d WHERE d.business_id=i.business_id)
           AND NOT EXISTS (SELECT 1 FROM purchases d WHERE d.business_id=i.business_id)
           AND NOT EXISTS (SELECT 1 FROM sync_business_state g WHERE g.business_id=i.business_id)
           AND NOT EXISTS (SELECT 1 FROM sync_document_number_reservations r WHERE r.business_id=i.business_id)
           AND (SELECT count(*) FROM document_sequences seq WHERE seq.business_id=i.business_id
             AND seq.document_type IN ('invoice','purchase') AND seq.next_number=1 AND seq.width=6)=2`,
      businessId, input.accountId, input.projectUrl, initializationOperationId,
    );
    const id = row?.installation_id.match(/^([0-9a-f]{8})([0-9a-f]{4})([0-9a-f]{4})([0-9a-f]{4})([0-9a-f]{12})$/);
    if (!id) throw new SyncFailure('validation');
    return id.slice(1).join('-');
  };
  guard();
  const delivery = createProductionDelivery({ auth, account, acceptedBusinesses: [businessId] });
  const approvedRegistration = input.approvedOnly ? await inReadTransaction(async tx => {
    guard();
    return initial(tx);
  }) : null;
  const approval = approvedRegistration === null ? null :
    await delivery.pilotEnrollmentStatus(businessId, approvedRegistration, initializationOperationId, signal);
  if (approval && approval.deviceId === null && !approval.registrationAllowed) return null;
  guard();
  // Freeze the reviewed empty workspace before registering. A lost registration
  // response retries the same installation ID with issuance still frozen.
  const registrationId = await inWriteTransaction(async tx => {
    guard();
    const id = await initial(tx);
    if (approvedRegistration !== null && id !== approvedRegistration) throw new SyncFailure('authorization');
    await tx.runAsync(`INSERT INTO sync_document_number_authority(business_id,account_id,project_url)
      VALUES(?,?,?) ON CONFLICT(business_id) DO NOTHING`, businessId, input.accountId, input.projectUrl);
    if (!await tx.getFirstAsync(`SELECT 1 FROM sync_document_number_authority
      WHERE business_id=? AND account_id=? AND project_url=? AND verified=0`, businessId, input.accountId, input.projectUrl)) {
      throw new SyncFailure('authorization');
    }
    guard();
    return id;
  });
  const result = await delivery.registerPilotDevice(businessId, registrationId, signal);
  guard();
  if (!result || typeof result !== 'object' || Array.isArray(result)) throw new SyncFailure('integrity');
  const { schemaVersion, businessId: returnedBusiness, deviceId, generation, frontier, active } = result as Record<string, unknown>;
  if (schemaVersion !== 1 || returnedBusiness !== businessId || typeof deviceId !== 'string' || !uuid.test(deviceId) ||
    typeof active !== 'boolean' || generation !== (active ? '1' : '0') ||
    (approval && (!active || (approval.deviceId !== null && deviceId !== approval.deviceId))) ||
    typeof frontier !== 'string' || !/^(0|[1-9][0-9]{0,18})$/.test(frontier)) throw new SyncFailure('integrity');
  if (active) {
    await delivery.verifyDeviceProof({ businessId, deviceId, generation: 1 }, true, signal);
    guard();
  }
  await inWriteTransaction(async tx => {
    guard();
    if (await initial(tx) !== registrationId) throw new SyncFailure('authorization');
    const existing = await tx.getFirstAsync<{ account_id: string; project_url: string; device_id: string; generation: number; state: string }>(
      'SELECT account_id,project_url,device_id,generation,state FROM sync_device_authority WHERE business_id=?', businessId,
    );
    if (existing && (existing.account_id !== input.accountId || existing.project_url !== input.projectUrl ||
      existing.device_id !== deviceId || existing.generation !== 1 || !['registered', 'active'].includes(existing.state) ||
      (existing.state === 'active' && !active))) throw new SyncFailure('authorization');
    await tx.runAsync(`INSERT INTO sync_device_authority(business_id,account_id,project_url,device_id,generation,state,verified_at)
      VALUES(?,?,?,?,1,?,?) ON CONFLICT(business_id) DO UPDATE SET state=excluded.state,verified_at=excluded.verified_at`,
    businessId, input.accountId, input.projectUrl, deviceId, active ? 'active' : 'registered', new Date().toISOString());
    guard();
    if (active) markCommandChanged(tx);
  });
  return { businessId, accountId: input.accountId, deviceId, initializationOperationId, generation: 1, frontier, active };
}
