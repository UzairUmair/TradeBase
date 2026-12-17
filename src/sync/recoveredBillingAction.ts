import { cloudAuth } from '@/cloud/runtime';
import { assertAccountScope, inReadTransaction, requireAccountScope } from '@/database/client';
import { assertAccountAccess, captureAccountAccess } from '@/services/accountAccessEpoch';
import { useAccountSessionStore } from '@/stores/accountSessionStore';
import { prepareRecoveredBillingConfirmation, resumeRecoveredBilling } from './billingActivation';
import { requestAutomaticSyncCheck } from './runtime';
import { SyncFailure } from './types';

export async function readRecoveredBillingAction(businessId: string) {
  const epoch = captureAccountAccess();
  const account = requireAccountScope();
  const current = () => {
    assertAccountAccess(epoch);
    assertAccountScope(account);
    const { user, online, businesses } = useAccountSessionStore.getState();
    return user?.id === account.userId && online && businesses.some(business =>
      business.id === businessId && business.role === 'owner' && business.localAvailable && !business.archivedAt);
  };
  if (!current()) return null;
  const row = await inReadTransaction(tx => tx.getFirstAsync<{
    snapshot_id: string; device_id: string; device_generation: number; cursor: string; pending: number;
  }>(`SELECT r.snapshot_id,c.device_id,c.device_generation,c.cursor,
      EXISTS(SELECT 1 FROM sync_billing_activation h WHERE h.project_url=r.project_url
        AND h.account_id=r.account_id AND h.business_id=r.business_id AND h.receipt_json IS NULL
        AND h.installation_id=(SELECT installation_id FROM sync_installation WHERE singleton=1)) AS pending
    FROM sync_recovery_state r
    JOIN sync_download_checkpoints c USING(project_url,account_id,business_id)
    JOIN sync_business_state b USING(project_url,account_id,business_id)
    WHERE r.project_url=? AND r.account_id=? AND r.business_id=? AND r.state='verifying'
      AND b.state='gated' AND c.cursor=r.snapshot_cursor AND c.cursor=b.download_cursor
      AND json_extract(r.manifest_json,'$.publishedSnapshotId')=r.snapshot_id`, account.projectUrl, account.userId, businessId));
  if (!current() || !row) return null;
  const scope = {
    projectUrl: account.projectUrl, accountId: account.userId, businessId, deviceId: row.device_id,
    generation: row.device_generation, snapshotId: row.snapshot_id, frontier: row.cursor,
  };
  const authorize = () => {
    if (!current()) throw new SyncFailure('authorization');
    return cloudAuth.captureAccount();
  };
  const activate = async (work: Promise<unknown>) => {
    await work;
    requestAutomaticSyncCheck();
  };
  return row.pending === 1 ? {
    state: 'pending' as const,
    resume: (signal: AbortSignal) => activate(resumeRecoveredBilling(cloudAuth, authorize(), businessId, signal)),
  } : {
    state: 'confirmation_required' as const,
    prepare: async (signal: AbortSignal) => {
      const preview = await prepareRecoveredBillingConfirmation(cloudAuth, authorize(), scope, signal);
      return { confirm: (confirmationSignal: AbortSignal) => activate(preview.confirm(confirmationSignal)) };
    },
  };
}
