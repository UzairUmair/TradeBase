import { cloudAuth } from '@/cloud/runtime';
import { assertAccountScope, inReadTransaction, inWriteTransaction, requireAccountScope } from '@/database/client';
import { newUuid } from '@/database/ids';
import { assertAccountAccess, captureAccountAccess } from '@/services/accountAccessEpoch';
import { useAccountSessionStore } from '@/stores/accountSessionStore';
import { createDownloadStore, decimalCursor, DownloadIntegrityError, MAX_DOWNLOAD_PAGE_BYTES, type RecoveryManifest } from './download';
import { readReceipt } from './productionDelivery';
import { applyCloudSnapshotPage } from './snapshotRecovery';
import { bounded } from './worker';

export const recoveredSections = ['customers', 'catalog_items', 'financial_documents', 'purchases', 'payments', 'stock_balances'] as const;
export type RecoveredSection = typeof recoveredSections[number];
type RecoveredRow = { id: string; label: string; detail: string | null; amount: number | null; quantityMilli?: number; cancelled?: 0 | 1 };
const historyViews = {
  customers: { table: 'customers', kind: null, label: '$.name', detail: '$.phone', amount: '$.unused' },
  catalog_items: { table: 'catalog_items', kind: null, label: '$.name', detail: '$.sku', amount: '$.retail_price_minor' },
  financial_documents: { table: 'financial_documents', kind: 'invoice', label: '$.document_number', detail: '$.transaction_date', amount: '$.total_minor' },
  purchases: { table: 'financial_documents', kind: 'purchase', label: '$.document_number', detail: '$.transaction_date', amount: '$.total_minor' },
  payments: { table: 'payments', kind: null, label: '$.document_number', detail: '$.transaction_date', amount: '$.amount_minor' },
} satisfies Record<Exclude<RecoveredSection, 'stock_balances'>, { table: string; kind: string | null; label: string; detail: string; amount: string }>;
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
    const view = section === 'stock_balances' ? null : historyViews[section];
    const items = view ? await tx.getAllAsync<RecoveredRow>(`
      SELECT json_extract(s.row_json,'$.id') AS id,
        json_extract(s.row_json,?) AS label, json_extract(s.row_json,?) AS detail,
        json_extract(s.row_json,?) AS amount,
        (?='invoice' AND EXISTS (SELECT 1 FROM sync_server_records c
          WHERE c.project_url=s.project_url AND c.account_id=s.account_id AND c.business_id=s.business_id
          AND c.table_name='financial_corrections' AND json_extract(c.row_json,'$.original_type')='invoice'
          AND json_extract(c.row_json,'$.original_id')=json_extract(s.row_json,'$.id'))) AS cancelled
      FROM sync_server_records s
      WHERE s.project_url=? AND s.account_id=? AND s.business_id=? AND s.table_name=?
        AND json_extract(s.row_json,'$.id') > ? AND json_extract(s.row_json,'$.archived_at') IS NULL
        AND (? IS NULL OR json_extract(s.row_json,'$.kind')=?)
      ORDER BY id LIMIT ?`, view.label, view.detail, view.amount, view.kind ?? '', ...access.params, view.table, after, view.kind, view.kind, PAGE_SIZE + 1)
      : await tx.getAllAsync<RecoveredRow>(`
      SELECT s.record_key AS id, json_extract(c.row_json,'$.name') AS label,
        json_extract(w.row_json,'$.name') AS detail, json_extract(s.row_json,'$.inventory_value_minor') AS amount,
        json_extract(s.row_json,'$.quantity_milli') AS quantityMilli
      FROM sync_server_records s
      LEFT JOIN sync_server_records c ON c.project_url=s.project_url AND c.account_id=s.account_id AND c.business_id=s.business_id
        AND c.table_name='catalog_items' AND c.record_key=json_object('id',json_extract(s.row_json,'$.catalog_item_id'))
      LEFT JOIN sync_server_records w ON w.project_url=s.project_url AND w.account_id=s.account_id AND w.business_id=s.business_id
        AND w.table_name='warehouses' AND w.record_key=json_object('id',json_extract(s.row_json,'$.warehouse_id'))
      WHERE s.project_url=? AND s.account_id=? AND s.business_id=? AND s.table_name='stock_balances' AND s.record_key>? AND s.row_json IS NOT NULL
      ORDER BY s.record_key LIMIT ?`, ...access.params, after, PAGE_SIZE + 1);
    access.check();
    if (items.some(row => typeof row.id !== 'string' || typeof row.label !== 'string' ||
      (section === 'stock_balances' && (typeof row.detail !== 'string' || !Number.isSafeInteger(row.quantityMilli))))) throw new DownloadIntegrityError('invalid_recovered_record');
    return { rows: items.slice(0, PAGE_SIZE), next: items.length > PAGE_SIZE ? items[PAGE_SIZE - 1]!.id : null };
  });
}
