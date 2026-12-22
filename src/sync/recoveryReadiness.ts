import { assertAccountScope, requireAccountScope, type DatabaseTransaction } from '@/database/client';
import { storedPaymentMethods } from '@/services/paymentPreferences';
import { canonicalJson } from './canonical';
import { assertDownloadDevice, decimalCursor, type DownloadScope, type RecoveryManifest } from './download';
import { FULL_PROJECTION_BLOCKERS, planProjection, verifyPlan, type StagedRow } from './recovery';
import { assertRecoveredAttachments } from './recoveredAttachments';
import { SyncFailure } from './types';

type Scope = DownloadScope & { snapshotId: string; frontier: string };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const identities = new Map(Object.entries({
  businesses: 'business', categories: 'category', units: 'unit', customers: 'customer', suppliers: 'supplier',
  warehouses: 'warehouse', catalog_items: 'catalog_item', financial_accounts: 'financial_account',
  journal_entries: 'journal', payments: 'payment', accounting_periods: 'accounting_period',
  financial_document_items: 'document_item', financial_corrections: 'transaction_correction',
}));
const compositeKeys = new Map(Object.entries({
  business_members: ['business_id', 'user_id'], ledger_accounts: ['business_id', 'key'],
  stock_balances: ['business_id', 'catalog_item_id', 'warehouse_id'], attachment_metadata: ['business_id', 'id'],
}));
// verifyPlan counts nonempty tables. Empty tables need checking too: local-only
// effects, even balanced ones, have no provenance in this snapshot.
const scopedTables = [
  'categories', 'units', 'customers', 'suppliers', 'warehouses', 'catalog_items', 'catalog_variant_links',
  'business_settings', 'chart_of_accounts', 'financial_accounts', 'operations', 'accounting_periods',
  'journal_entries', 'journal_lines', 'payments', 'payment_allocations', 'invoices', 'invoice_items',
  'purchases', 'purchase_items', 'stock_movements', 'stock_balances', 'opening_balances', 'expenses',
  'account_transfers', 'transaction_corrections', 'sales_returns', 'purchase_returns', 'sales_return_items', 'purchase_return_items', 'quotations',
  'sync_outbox', 'sync_reconciliation_issues', 'sync_entity_mappings',
];
function check(value: unknown): asserts value {
  if (!value) throw new SyncFailure('integrity');
}

/** Validate inside the caller's transaction. Member publication can stage
 * verified file metadata; owner activation only verifies what was published. */
export async function assertRecoveredProjectionReady(tx: DatabaseTransaction, input: Scope, access: 'owner' | 'member' = 'owner'): Promise<void> {
  const scope = { ...input };
  const { projectUrl, accountId, businessId, deviceId, generation, snapshotId, frontier } = scope;
  const params = [projectUrl, accountId, businessId] as const;
  const account = requireAccountScope();
  check(account.userId === accountId && account.projectUrl === projectUrl && deviceId.trim() && deviceId.length <= 200);
  check(projectUrl.trim() && [accountId, businessId, snapshotId].every(id => uuid.test(id)) &&
    Number.isSafeInteger(generation) && generation > 0 && decimalCursor(frontier) === frontier);
  await assertDownloadDevice(tx, scope);
  const state = await tx.getFirstAsync<{ manifest_json: string }>(`SELECT r.manifest_json FROM sync_recovery_state r
    JOIN sync_download_checkpoints c USING(project_url,account_id,business_id)
    JOIN sync_business_state b USING(project_url,account_id,business_id)
    WHERE r.project_url=? AND r.account_id=? AND r.business_id=? AND r.state='verifying'
      AND r.schema_version=1 AND c.schema_version=1 AND c.cursor=r.snapshot_cursor
      AND c.device_id=? AND c.device_generation=? AND b.state='gated' AND b.download_cursor=c.cursor
      AND r.snapshot_id=? AND r.snapshot_cursor=?`, ...params, deviceId, generation, snapshotId, frontier);
  check(state);
  const { snapshotRequest: request, snapshot, download, projection } = JSON.parse(state.manifest_json) as RecoveryManifest;
  check(request && uuid.test(request.id) && request.deviceId === deviceId && request.generation === generation &&
    Number.isSafeInteger(request.startedAt) && request.startedAt > 0 && snapshot?.id === snapshotId &&
    snapshot.frontier === frontier && snapshot.ordinal === snapshot.rowCount && Number.isFinite(Date.parse(snapshot.expiresAt)) &&
    download?.complete === true && download.deviceId === deviceId && download.generation === generation &&
    download.cursor === frontier && download.snapshotCursor === frontier && projection?.version === 1 &&
    projection.status === 'projected' && Array.isArray(projection.blockers) &&
    projection.blockers.every(code => FULL_PROJECTION_BLOCKERS.includes(code)));
  const staged = await tx.getAllAsync<StagedRow>(`SELECT table_name,record_key,revision,row_json FROM sync_server_records
    WHERE project_url=? AND account_id=? AND business_id=? ORDER BY table_name,record_key`, ...params);
  check(String(staged.length) === snapshot.rowCount);
  const evidence = await tx.getAllAsync<{ table_name: string; record_key: string; entity_type: string; entity_id: string }>(`
    SELECT table_name,record_key,entity_type,entity_id FROM sync_recovered_identities
    WHERE project_url=? AND account_id=? AND business_id=? AND snapshot_id=? AND frontier=?
      AND request_id=? AND device_id=? AND generation=?`, ...params, snapshotId, frontier, request.id, deviceId, generation);
  const count = await tx.getFirstAsync<{ n: number }>('SELECT COUNT(*) n FROM sync_recovered_identities WHERE business_id=?', businessId);
  check(count?.n === evidence.length);
  const remaining = new Set(evidence.map(e => canonicalJson([e.table_name, e.record_key, e.entity_type, e.entity_id])));
  let authorized = false;
  const settings = new Map<string, unknown>();
  const ledgers = new Set<string>();
  for (const { table_name: table, record_key: key, revision, row_json: json } of staged) {
    check(json && revision === frontier);
    const row = JSON.parse(json);
    const columns = compositeKeys.get(table) ?? ['id'];
    check(columns.every(k => typeof row[k] === 'string' && row[k].trim()) &&
      canonicalJson(Object.fromEntries(columns.map(k => [k, row[k]]))) === key);
    if (table === 'businesses') check(row.archived_at === null &&
      (access === 'member' || row.owner_user_id === accountId));
    if (table === 'business_members' && row.user_id === accountId) {
      authorized = row.active === true && (access === 'owner' ? row.role === 'owner' : ['owner', 'admin', 'member'].includes(row.role));
    }
    if (table === 'business_settings') settings.set(row.key, row.value_json);
    if (table === 'ledger_accounts') ledgers.add(row.key);
    if (table === 'customers') check(typeof row.is_walk_in === 'boolean');
    if (table === 'financial_documents') check(Object.hasOwn(row, 'due_date'));
    if (table === 'financial_accounts') check(Number.isSafeInteger(row.version) && row.version > 0);
    if (table === 'customers' && row.is_walk_in) continue;
    const kind = table === 'financial_documents' ? row.kind === 'opening' ? 'opening_balance' : row.kind : identities.get(table);
    if (kind) check(remaining.delete(canonicalJson([table, key, kind, row.id])));
  }
  check(authorized && !remaining.size);
  check(['cash', 'inventory', 'accounts_receivable', 'accounts_payable', 'customer_advances', 'supplier_advances',
    'owner_equity', 'sales_revenue', 'service_revenue', 'sales_returns', 'sales_tax_payable', 'cost_of_goods_sold',
    'expense', 'inventory_losses', 'other_income'].every(key => ledgers.has(key)));
  check(settings.get('negative_stock_allowed') === false && settings.has('default_tax_rate_bps') &&
    storedPaymentMethods.some(method => method === settings.get('default_payment_method')));
  const plan = planProjection(scope, staged);
  check(plan.length === projection.records);
  for (const [table, key] of [['warehouses', 'default_warehouse_id'], ['financial_accounts', 'default_financial_account_id']]) {
    const defaults = plan.filter(item => item.table === table && item.row.is_default === 1);
    check(defaults.length === 1 && defaults[0].row.archived_at === null && defaults[0].row.id === settings.get(key));
  }
  const populated = new Set(plan.map(item => item.table));
  for (const table of scopedTables) {
    if (!populated.has(table)) check(!await tx.getFirstAsync(`SELECT 1 FROM ${table} WHERE business_id=? LIMIT 1`, businessId));
  }
  await assertRecoveredAttachments(tx, scope, staged, access === 'member');
  check(!(await verifyPlan(tx, plan, businessId, true)).length);
  assertAccountScope(account);
}
