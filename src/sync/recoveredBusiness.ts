import { cloudAuth } from '@/cloud/runtime';
import { assertAccountScope, inReadTransaction, inWriteTransaction, requireAccountScope } from '@/database/client';
import { newUuid } from '@/database/ids';
import { assertAccountAccess, captureAccountAccess } from '@/services/accountAccessEpoch';
import { useAccountSessionStore } from '@/stores/accountSessionStore';
import { createDownloadStore, decimalCursor, DownloadIntegrityError, MAX_DOWNLOAD_PAGE_BYTES, type RecoveryManifest } from './download';
import { readReceipt } from './productionDelivery';
import { applyCloudSnapshotPage } from './snapshotRecovery';
import { bounded } from './worker';

export const recoveredSections = ['customers', 'catalog_items', 'financial_documents'] as const;
export type RecoveredSection = typeof recoveredSections[number];
type RecoveredRow = { id: string; label: string; detail: string | null; amount: number | null };
const PAGE_SIZE = 50;
const active = new Map<string, Promise<void>>();

function recoveryAccess(businessId: string) {
  const epoch = captureAccountAccess();
  const account = requireAccountScope();
  const check = () => {
    assertAccountAccess(epoch);
    assertAccountScope(account);
    const { user, businesses } = useAccountSessionStore.getState();
    if (user?.id !== account.userId || !businesses.some(b => b.id === businessId && !b.archivedAt && !b.localAvailable)) {
      throw new DownloadIntegrityError('recovery_membership_unavailable');
    }
  };
  check();
  return { check, account, epoch, params: [account.projectUrl, account.userId, businessId] as const };
}

async function cached(access: ReturnType<typeof recoveryAccess>) {
  return inReadTransaction(async tx => {
    access.check();
    const row = await tx.getFirstAsync<{ manifest_json: string }>(`SELECT manifest_json FROM sync_recovery_state
      WHERE project_url=? AND account_id=? AND business_id=?`, ...access.params);
    const manifest = row ? JSON.parse(row.manifest_json) as RecoveryManifest : undefined;
    return Boolean(manifest?.download?.complete && manifest.snapshot?.ordinal === manifest.snapshot?.rowCount && manifest.snapshot);
  });
}

/** Downloads confirmed records into the account's snapshot cache. It never
 * creates a writable business, queues commands, or copies billing authority. */
export function recoverCloudBusiness(businessId: string): Promise<void> {
  const access = recoveryAccess(businessId);
  const key = `${access.epoch}:${businessId}`;
  const running = active.get(key);
  if (running) return running;
  const recovery = (async () => {
    if (await cached(access)) return;
    const account = cloudAuth.captureAccount();
    const check = () => { access.check(); cloudAuth.assertAccount(account); };
    const registrationId = newUuid();
    const requestId = newUuid();
    let limit = PAGE_SIZE;
    async function fetchPage(snapshotId: string | null, cursor: string): Promise<Record<string, unknown>> {
      return bounded(new AbortController().signal, 25_000, async signal => {
        for (;;) {
          check();
          const response = await cloudAuth.requestRecoverySnapshot(account, { businessId, registrationId, requestId, snapshotId, cursor, limit }, signal);
          check();
          if (response.ok && response.headers.get('content-type')?.startsWith('application/json')) {
            const page = await readReceipt(response.body, signal, check, MAX_DOWNLOAD_PAGE_BYTES);
            if (page && typeof page === 'object' && !Array.isArray(page)) return page as Record<string, unknown>;
          }
          await response.body?.cancel().catch(() => undefined);
          if (response.status !== 413 || limit === 1) throw new DownloadIntegrityError('cloud_recovery_unavailable');
          limit = Math.max(1, Math.floor(limit / 2));
        }
      });
    }
    const first = await fetchPage(null, '0');
    const generation = Number(decimalCursor(first.deviceGeneration));
    if (first.accountId !== account.userId || first.businessId !== businessId || typeof first.deviceId !== 'string'
      || !Number.isSafeInteger(generation) || generation < 1) throw new DownloadIntegrityError('recovery_scope_mismatch');
    const scope = { projectUrl: account.url, accountId: account.userId, businessId, deviceId: first.deviceId, generation };
    await inWriteTransaction(async tx => {
      check();
      if (await tx.getFirstAsync('SELECT id FROM businesses WHERE id=?', businessId)) throw new DownloadIntegrityError('existing_local_business_requires_reconciliation');
      for (const table of ['sync_server_records', 'sync_download_checkpoints', 'sync_recovery_state']) {
        await tx.runAsync(`DELETE FROM ${table} WHERE project_url=? AND account_id=? AND business_id=?`, ...access.params);
      }
      check();
    });
    const store = createDownloadStore(scope, check);
    let page = first;
    for (;;) {
      const progress = await store.prepareSnapshotRequest(() => requestId);
      if (progress.complete) return;
      const result = await applyCloudSnapshotPage(store, scope, progress, page);
      if (!result.hasMore) return;
      const next = await store.prepareSnapshotRequest(() => requestId);
      if (next.complete) return;
      page = await fetchPage(next.snapshotId, next.afterOrdinal);
    }
  })().finally(() => active.delete(key));
  active.set(key, recovery);
  return recovery;
}

export async function readRecoveredBusiness(businessId: string, section: RecoveredSection, after = '') {
  const access = recoveryAccess(businessId);
  if (!await cached(access)) return null;
  return inReadTransaction(async tx => {
    access.check();
    const invoice = section === 'financial_documents';
    const items = await tx.getAllAsync<RecoveredRow>(`
      SELECT json_extract(row_json,'$.id') AS id,
        json_extract(row_json,?) AS label, json_extract(row_json,?) AS detail,
        json_extract(row_json,?) AS amount
      FROM sync_server_records
      WHERE project_url=? AND account_id=? AND business_id=? AND table_name=?
        AND json_extract(row_json,'$.id') > ? AND json_extract(row_json,'$.archived_at') IS NULL
        AND (?=0 OR json_extract(row_json,'$.kind')='invoice')
      ORDER BY id LIMIT ?`, invoice ? '$.document_number' : '$.name',
      invoice ? '$.transaction_date' : section === 'customers' ? '$.phone' : '$.sku',
      invoice ? '$.total_minor' : section === 'catalog_items' ? '$.retail_price_minor' : '$.unused',
      ...access.params, section, after, invoice ? 1 : 0, PAGE_SIZE + 1);
    access.check();
    if (items.some(row => typeof row.id !== 'string' || typeof row.label !== 'string')) throw new DownloadIntegrityError('invalid_recovered_record');
    return { rows: items.slice(0, PAGE_SIZE), next: items.length > PAGE_SIZE ? items[PAGE_SIZE - 1]!.id : null };
  });
}
