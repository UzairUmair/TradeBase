import type { CloudAccountScope, CloudAuthClient } from '@/cloud/client';
import { assertAccountScope, inReadTransaction, requireAccountScope, type DatabaseTransaction } from '@/database/client';
import { assertBillingReplacement, validateBillingRecoveryPreview, validateBillingRecoveryReceiptV2, type BillingReplacement } from './billingRecoveryReceipt';
import { newUuid } from '@/database/ids';
import { canonicalJson } from './canonical';
import { scopedDownloadWrite } from './download';
import { createProductionDelivery, readReceipt } from './productionDelivery';
import { prepareBillingDeviceKey } from './pilotDeviceProof';
import { assertRecoveredProjectionReady } from './recoveryReadiness';
import { SyncFailure } from './types';

type Intent = { operation_id: string; request_json: string; receipt_json: string | null };
function check(ok: unknown): asserts ok {
  if (!ok) throw new SyncFailure('integrity');
}

type RecoveredBillingScope = Parameters<typeof assertRecoveredProjectionReady>[1];

export class BillingSnapshotNeedsRefresh extends SyncFailure {
  constructor() { super('authorization'); }
}

/** Obtain the previous writer from the server and bind confirmation to this
 * account, reader, generation and snapshot. A pending intent resumes separately. */
export async function prepareRecoveredBillingConfirmation(auth: CloudAuthClient, account: CloudAccountScope,
  input: RecoveredBillingScope, signal: AbortSignal) {
  const scope = { ...input };
  const accountScope = { ...account };
  check(accountScope.userId === scope.accountId && accountScope.url === scope.projectUrl && !signal.aborted);
  const revision = await auth.preparePilotSession(accountScope);
  const current = () => {
    if (signal.aborted) throw new SyncFailure('network');
    auth.assertBillingSession(accountScope, revision);
  };
  await inReadTransaction(async tx => {
    current();
    await assertRecoveredProjectionReady(tx, scope);
    current();
  });
  const response = await auth.requestBillingRecoveryPreview(accountScope,
    { businessId: scope.businessId, snapshotId: scope.snapshotId }, signal, revision);
  if (!response.ok || response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    await response.body?.cancel();
    if (response.status === 403 || response.status === 409) throw new BillingSnapshotNeedsRefresh();
    throw new SyncFailure(response.status >= 500 ? 'server' : 'authorization');
  }
  const previousDeviceId = validateBillingRecoveryPreview(scope, await readReceipt(response.body, signal, current, 2048));
  current();
  const intent: BillingReplacement = {
    accountId: scope.accountId, businessId: scope.businessId, deviceId: scope.deviceId, snapshotId: scope.snapshotId,
    expectedGeneration: scope.generation, expectedFrontier: scope.frontier,
    confirmedPreviousDevice: previousDeviceId, operationId: newUuid(),
  };
  return Object.freeze({
    confirm: (confirmationSignal: AbortSignal) => {
      current();
      return activateRecoveredBilling(auth, accountScope, intent, confirmationSignal, revision);
    },
  });
}

/** Called only after explicit confirmation. Retry with the same operation and snapshot. */
export async function activateRecoveredBilling(auth: CloudAuthClient, accountScope: CloudAccountScope,
  input: BillingReplacement, signal: AbortSignal, expectedRevision?: number) {
  const account = { ...accountScope };
  const intent = Object.freeze({ ...input });
  assertBillingReplacement(intent);
  const { businessId, deviceId, expectedGeneration: generation, snapshotId, expectedFrontier: frontier,
    confirmedPreviousDevice, operationId, accountId } = intent;
  const projectUrl = account.url;
  check(account.userId === accountId && !signal.aborted);
  const scope = { projectUrl, accountId, businessId, deviceId, generation, snapshotId, frontier };
  const params = [projectUrl, accountId, businessId] as const;
  const request = Object.freeze({ operationId, businessId, deviceId, snapshotId, expectedGeneration: String(generation),
    expectedFrontier: frontier, confirmedPreviousDevice });
  const body = canonicalJson(request);
  const workspace = requireAccountScope();
  const revision = await auth.preparePilotSession(account);
  check(expectedRevision === undefined || expectedRevision === revision);
  assertAccountScope(workspace);
  const current = () => {
    if (signal.aborted) throw new SyncFailure('network');
    auth.assertBillingSession(account, revision);
  };
  const write = scopedDownloadWrite(scope, current);
  const load = async (tx: DatabaseTransaction) => {
    const row = await tx.getFirstAsync<Intent>(`SELECT operation_id,request_json,receipt_json FROM sync_billing_activation
      WHERE project_url=? AND account_id=? AND business_id=? AND installation_id=(SELECT installation_id FROM sync_installation WHERE singleton=1)`, ...params);
    check(row && row.operation_id === operationId && row.request_json === body);
    return row.receipt_json === null ? null : validateBillingRecoveryReceiptV2(intent, JSON.parse(row.receipt_json));
  };
  const next = generation + 1;
  // Only local counters use a fresh namespace. Never infer a frontier from history
  // or replace an existing counter. The verified generation fences older writers.
  const paymentPrefix = `PAY-G${next}`;
  const journalPrefix = `JE-G${next}`;
  const expensePrefix = `EXP-G${next}`;
  const ready = async (tx: DatabaseTransaction) => {
    await assertRecoveredProjectionReady(tx, scope);
    check(!await tx.getFirstAsync(`SELECT 1 FROM document_sequences WHERE business_id=? AND document_type IN ('payment','journal','expense')
      UNION ALL SELECT 1 FROM payments WHERE business_id=? AND payment_number LIKE ?
      UNION ALL SELECT 1 FROM journal_entries WHERE business_id=? AND entry_number LIKE ?
      UNION ALL SELECT 1 FROM expenses WHERE business_id=? AND expense_number LIKE ? LIMIT 1`,
    businessId, businessId, `${paymentPrefix}-%`, businessId, `${journalPrefix}-%`, businessId, `${expensePrefix}-%`));
    check(!await tx.getFirstAsync(`SELECT 1 FROM sync_document_number_authority WHERE business_id=?
      UNION ALL SELECT 1 FROM sync_device_authority WHERE business_id=? AND state<>'registered'`, businessId, businessId));
  };
  const completed = await write(async tx => {
    if (!await tx.getFirstAsync('SELECT 1 FROM sync_billing_activation WHERE business_id=?', businessId)) {
      await tx.runAsync(`INSERT INTO sync_billing_activation(project_url,account_id,business_id,operation_id,request_json,installation_id)
        SELECT ?,?,?,?,?,installation_id FROM sync_installation WHERE singleton=1`, ...params, operationId, body);
    }
    const saved = await load(tx);
    if (!saved) await ready(tx);
    return saved;
  });
  if (completed) return completed;
  current();
  const target = { businessId, deviceId, generation: next };
  const deviceKey = await prepareBillingDeviceKey(scope, target, current);
  const response = await auth.requestBillingReplacement(account, { ...request, deviceKey }, signal, revision);
  current();
  if (!response.ok || response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    await response.body?.cancel();
    throw new SyncFailure(response.status >= 500 ? 'server' : 'authorization');
  }
  const envelope = validateBillingRecoveryReceiptV2(intent, await readReceipt(response.body, signal, current, 8192));
  const delivery = createProductionDelivery({ auth, account, acceptedBusinesses: [businessId] });
  current();
  await delivery.verifyDeviceProof(target, false, signal);
  return write(async tx => {
    const saved = await load(tx);
    if (saved) {
      check(canonicalJson(saved) === canonicalJson(envelope));
      return saved;
    }
    await ready(tx);
    const now = new Date().toISOString();
    await tx.runAsync(`INSERT INTO sync_device_authority(project_url,account_id,business_id,device_id,generation,state,verified_at)
      VALUES(?,?,?,?,?,'active',?) ON CONFLICT(business_id) DO UPDATE SET generation=excluded.generation,state='active',verified_at=excluded.verified_at`,
    ...params, deviceId, next, now);
    await tx.runAsync('INSERT INTO sync_document_number_authority(project_url,account_id,business_id,verified) VALUES(?,?,?,1)', ...params);
    await tx.runAsync(`INSERT INTO document_sequences(business_id,document_type,prefix,next_number,width)
      VALUES(?,'payment',?,1,6),(?,'journal',?,1,6),(?,'expense',?,1,6)`, businessId, paymentPrefix, businessId, journalPrefix, businessId, expensePrefix);
    for (const range of [envelope.receipt.invoiceRange, envelope.receipt.purchaseRange]) {
      await tx.runAsync(`INSERT INTO sync_document_number_reservations(business_id,reservation_id,document_type,device_id,
        device_generation,batch_size,prefix,first_number,next_unreserved,next_number) VALUES(?,?,?,?,?,64,?,?,?,?)`,
      businessId, range.reservationId, range.documentType, deviceId, next, range.prefix, range.firstNumber, range.nextUnreserved, range.firstNumber);
    }
    check((await tx.runAsync(`UPDATE sync_download_checkpoints SET device_generation=?,updated_at=?
      WHERE project_url=? AND account_id=? AND business_id=? AND device_id=? AND device_generation=? AND cursor=?`,
    next, now, ...params, deviceId, generation, frontier)).changes === 1);
    check((await tx.runAsync(`UPDATE sync_recovery_state SET state='ready',updated_at=?
      WHERE project_url=? AND account_id=? AND business_id=? AND state='verifying'`, now, ...params)).changes === 1);
    check((await tx.runAsync(`UPDATE sync_billing_activation SET receipt_json=? WHERE operation_id=? AND receipt_json IS NULL`,
    canonicalJson(envelope), operationId)).changes === 1);
    check((await tx.runAsync(`DELETE FROM sync_business_state WHERE project_url=? AND account_id=? AND business_id=? AND state='gated'`, ...params)).changes === 1);
    return envelope;
  });
}

/** Resume only a previously committed confirmation. Never allocate a second operation. */
export async function resumeRecoveredBilling(auth: CloudAuthClient, accountScope: CloudAccountScope,
  businessId: string, signal: AbortSignal) {
  const account = { ...accountScope };
  const workspace = requireAccountScope();
  auth.assertAccount(account);
  check(workspace.projectUrl === account.url && workspace.userId === account.userId && !signal.aborted);
  const row = await inReadTransaction(tx => tx.getFirstAsync<Intent>(`SELECT operation_id,request_json,receipt_json
    FROM sync_billing_activation WHERE project_url=? AND account_id=? AND business_id=?
      AND installation_id=(SELECT installation_id FROM sync_installation WHERE singleton=1)`, account.url, account.userId, businessId));
  assertAccountScope(workspace);
  check(row);
  const request = JSON.parse(row.request_json);
  check(request.businessId === businessId && request.operationId === row.operation_id);
  return activateRecoveredBilling(auth, account, { ...request, accountId: account.userId,
    expectedGeneration: Number(request.expectedGeneration) }, signal);
}
