import type { DownloadScope } from './download';
import { createBusinessRecovery } from './recovery';
import { writeRecoveredIdentities } from './recoveredIdentities';
import { assertRecoveredProjectionReady } from './recoveryReadiness';
import { markCommandChanged } from './events';
import { SyncFailure } from './types';

/** Publish the normal read workspace only when exhaustive validation and
 * identity reconciliation commit with the projection and its write gate. */
export function publishRecoveredWorkspace(input: DownloadScope, assertCurrent: () => void) {
  const scope = { ...input };
  return createBusinessRecovery(scope, assertCurrent).projectSupportedSnapshot(async (tx, manifest) => {
    if (!manifest.snapshot) throw new SyncFailure('integrity');
    await writeRecoveredIdentities(tx, scope);
    await assertRecoveredProjectionReady(tx, { ...scope, snapshotId: manifest.snapshot.id, frontier: manifest.snapshot.frontier }, 'member');
    const published = await tx.runAsync(`UPDATE sync_recovery_state
      SET manifest_json=json_set(manifest_json,'$.publishedSnapshotId',snapshot_id)
      WHERE project_url=? AND account_id=? AND business_id=? AND snapshot_id=?`,
    scope.projectUrl, scope.accountId, scope.businessId, manifest.snapshot.id);
    if (published.changes !== 1) throw new SyncFailure('integrity');
    markCommandChanged(tx);
  });
}
