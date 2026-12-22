import type { DatabaseTransaction } from '@/database/client';
import { canonicalJson } from './canonical';
import { assertDownloadDevice, scopedDownloadWrite, type DownloadScope, type RecoveryManifest } from './download';
import { SyncFailure } from './types';

const identities = new Map(Object.entries({
  businesses: 'business', categories: 'category', units: 'unit', customers: 'customer', suppliers: 'supplier',
  warehouses: 'warehouse', catalog_items: 'catalog_item', financial_accounts: 'financial_account',
  journal_entries: 'journal', payments: 'payment', accounting_periods: 'accounting_period',
  financial_document_items: 'document_item', financial_corrections: 'transaction_correction',
}));

/** Only the authenticated materialization path calls this after projection.
 * Cloud UUIDs survive projection unchanged. Never manufacture a command or receipt. */
export function recordRecoveredIdentities(input: DownloadScope, assertCurrent: () => void) {
  const scope = { ...input };
  return scopedDownloadWrite(scope, assertCurrent)(tx => writeRecoveredIdentities(tx, scope));
}

export async function writeRecoveredIdentities(tx: DatabaseTransaction, scope: DownloadScope) {
  const params = [scope.projectUrl, scope.accountId, scope.businessId] as const;
  await assertDownloadDevice(tx, scope);
  const state = await tx.getFirstAsync<{ manifest_json: string; snapshot_id: string; snapshot_cursor: string }>(`
    SELECT r.manifest_json,r.snapshot_id,r.snapshot_cursor FROM sync_recovery_state r
    JOIN sync_download_checkpoints c USING(project_url,account_id,business_id)
    JOIN sync_business_state b USING(project_url,account_id,business_id)
    WHERE r.project_url=? AND r.account_id=? AND r.business_id=? AND r.state='verifying'
      AND r.schema_version=1 AND c.schema_version=1 AND c.cursor=r.snapshot_cursor
      AND c.device_id=? AND c.device_generation=? AND b.state='gated' AND b.download_cursor=c.cursor
      AND NOT EXISTS (SELECT 1 FROM sync_outbox WHERE business_id=r.business_id AND status<>'confirmed')`,
  ...params, scope.deviceId, scope.generation);
  if (!state) throw new SyncFailure('integrity');
  const { snapshotRequest: request, snapshot, download, projection } = JSON.parse(state.manifest_json) as RecoveryManifest;
  if (!request?.id || request.deviceId !== scope.deviceId || request.generation !== scope.generation ||
    !snapshot || snapshot.id !== state.snapshot_id || snapshot.frontier !== state.snapshot_cursor || snapshot.ordinal !== snapshot.rowCount ||
    !download?.complete || download.deviceId !== scope.deviceId || download.generation !== scope.generation ||
    download.cursor !== snapshot.frontier || download.snapshotCursor !== snapshot.frontier ||
    projection?.version !== 1 || projection.status !== 'projected') throw new SyncFailure('integrity');

  const records = await tx.getAllAsync<{ table_name: string; record_key: string; row_json: string; revision: string }>(
    'SELECT table_name,record_key,row_json,revision FROM sync_server_records WHERE project_url=? AND account_id=? AND business_id=?', ...params);
  if (String(records.length) !== snapshot.rowCount) throw new SyncFailure('integrity');
  let business = false;
  for (const record of records) {
    if (record.revision !== snapshot.frontier || !record.row_json) throw new SyncFailure('integrity');
    const table = record.table_name;
    const row = JSON.parse(record.row_json);
    if (table === 'customers' && row.is_walk_in === true) continue;
    const kind = table === 'financial_documents' ? row.kind === 'opening' ? 'opening_balance' : row.kind : identities.get(table);
    if (table === 'financial_documents' && !['invoice', 'purchase', 'expense', 'sales_return', 'purchase_return', 'opening_balance'].includes(kind)) throw new SyncFailure('integrity');
    if (!kind) continue;
    if (typeof row.id !== 'string' || canonicalJson({ id: row.id }) !== record.record_key ||
      (table === 'businesses' ? row.id : row.business_id) !== scope.businessId) throw new SyncFailure('integrity');
    if (table === 'businesses') business = true;
    const conflict = await tx.getFirstAsync(`SELECT 1 FROM sync_entity_mappings WHERE project_url=? AND account_id=? AND business_id=?
      AND entity_type=? AND ((local_entity_id=? AND cloud_entity_id<>?) OR (cloud_entity_id=? AND local_entity_id<>?))`,
    ...params, kind, row.id, row.id, row.id, row.id);
    if (conflict) throw new SyncFailure('integrity');
    const result = await tx.runAsync(`INSERT INTO sync_recovered_identities
      (project_url,account_id,business_id,entity_type,entity_id,snapshot_id,frontier,request_id,device_id,generation,table_name,record_key)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(project_url,account_id,business_id,entity_type,entity_id)
      DO UPDATE SET entity_id=excluded.entity_id WHERE snapshot_id=excluded.snapshot_id AND frontier=excluded.frontier
        AND request_id=excluded.request_id AND device_id=excluded.device_id AND generation=excluded.generation
        AND table_name=excluded.table_name AND record_key=excluded.record_key`,
    ...params, kind, row.id, snapshot.id, snapshot.frontier, request.id, scope.deviceId, scope.generation, table, record.record_key);
    if (result.changes !== 1) throw new SyncFailure('integrity');
  }
  if (!business) throw new SyncFailure('integrity');
}
