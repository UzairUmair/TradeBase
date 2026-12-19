import { assertAccountScope, inWriteTransaction, requireAccountScope, type DatabaseTransaction } from '@/database/client';
import { canonicalJson, utf8Bytes } from './canonical';
import type { SyncScope } from './types';

/** Raw application rows only. SQL identifiers are never taken from a response. */
export const DOWNLOAD_TABLES = [
  'businesses', 'business_members', 'categories', 'units', 'customers', 'suppliers', 'warehouses',
  'catalog_items', 'catalog_variant_links', 'business_settings', 'ledger_accounts', 'financial_accounts',
  'accounting_periods', 'journal_entries', 'journal_lines', 'financial_documents',
  'financial_document_items', 'payments', 'payment_allocations', 'stock_balances', 'stock_movements',
  'financial_corrections',
  'attachment_metadata',
] as const;
export type DownloadTable = typeof DOWNLOAD_TABLES[number];
export interface DownloadScope extends SyncScope { businessId: string; deviceId: string; generation: number }
export interface DownloadChange { revision: string; table: DownloadTable; key: string; row: Record<string, unknown> | null }
export interface DownloadPage {
  schemaVersion: 1; accountId: string; businessId: string; deviceId: string; generation: number;
  fromCursor: string; nextCursor: string; hasMore: boolean; changes: DownloadChange[];
  /** A pinned server high-water mark. Required for recovery projection across pages. */
  snapshotCursor?: string;
}
export interface DownloadCheckpoint {
  cursor: string; schema_version: number; device_id: string; device_generation: number;
}
export interface RecoveryManifest {
  publishedSnapshotId?: string;
  download?: { complete: boolean; deviceId: string; generation: number; cursor: string; snapshotCursor?: string };
  projection?: { version: 1; status: 'blocked' | 'projected'; blockers: string[]; records?: number };
  snapshot?: { id: string; frontier: string; rowCount: string; ordinal: string; expiresAt: string };
  snapshotRequest?: { id: string; deviceId: string; generation: number; startedAt: number };
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const MAX_DOWNLOAD_PAGE_BYTES = 2 * 1024 * 1024;
const MAX_PAGE_ROWS = 1000;
const SNAPSHOT_LIFETIME_MS = 60 * 60 * 1000;

export class DownloadIntegrityError extends Error {
  constructor(public readonly code: string) { super(`Download rejected: ${code}`); this.name = 'DownloadIntegrityError'; }
}
const fail = (code: string): never => { throw new DownloadIntegrityError(code); };
export function decimalCursor(value: unknown): string {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) return String(value);
  if (typeof value !== 'string' || !/^(0|[1-9][0-9]{0,18})$/.test(value) || BigInt(value) > 9223372036854775807n) return fail('invalid_cursor');
  return value;
}
function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value) && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
}
const KEY_COLUMNS: Partial<Record<DownloadTable, readonly string[]>> = {
  business_members: ['business_id', 'user_id'], ledger_accounts: ['business_id', 'key'],
  stock_balances: ['business_id', 'catalog_item_id', 'warehouse_id'], attachment_metadata: ['business_id', 'id'],
};
function nativeRecord(input: unknown, scope: DownloadScope, revisionField: 'revision' | 'ordinal'): DownloadChange {
  if (!object(input) || !(DOWNLOAD_TABLES as readonly unknown[]).includes(input.table) || !object(input.key)) return fail('unsupported_table_or_key');
  const table = input.table as DownloadTable;
  const keys = KEY_COLUMNS[table] ?? ['id'];
  if (Object.keys(input.key).length !== keys.length || keys.some(key => typeof (input.key as Record<string, unknown>)[key] !== 'string')) return fail('invalid_record_key');
  if (input.deleted !== (input.row === null)) return fail('invalid_tombstone');
  if (input.row !== null && (!object(input.row) || keys.some(key => (input.key as Record<string, unknown>)[key] !== (input.row as Record<string, unknown>)[key]))) return fail('record_key_mismatch');
  if (input.key.business_id !== undefined && input.key.business_id !== scope.businessId) return fail('key_business_mismatch');
  if (table === 'businesses' && input.key.id !== scope.businessId) return fail('key_business_mismatch');
  return { revision: decimalCursor(input[revisionField]), table, key: canonicalJson(input.key), row: input.row as Record<string, unknown> | null };
}
function nativeEnvelope(input: unknown, scope: DownloadScope): Record<string, unknown> {
  if (!object(input) || input.schemaVersion !== 1 || input.cursorVersion !== 1 || input.recordFormat !== 'raw_postgres_rows' || input.revisionEncoding !== 'decimal_string') return fail('unsupported_schema');
  if (input.businessId !== scope.businessId || input.deviceId !== scope.deviceId || decimalCursor(input.generation) !== String(scope.generation)) return fail('response_scope_mismatch');
  return input;
}

/** Adapter for migration 016's authenticated read_sync_feed RPC response. The
 * account binding comes from the captured authenticated request context. */
export function normalizeServerFeed(input: unknown, scope: DownloadScope): DownloadPage {
  const envelope = nativeEnvelope(input, scope);
  if (!Array.isArray(envelope.records) || envelope.records.length > MAX_PAGE_ROWS) return fail('invalid_page');
  return validateDownloadPage({ schemaVersion: 1, accountId: scope.accountId, businessId: scope.businessId, deviceId: scope.deviceId, generation: scope.generation,
    fromCursor: envelope.afterRevision, nextCursor: envelope.nextRevision, snapshotCursor: envelope.untilRevision,
    hasMore: envelope.hasMore, changes: envelope.records.map(record => nativeRecord(record, scope, 'revision')) }, scope);
}
function validateJson(value: unknown, depth = 0): void {
  if (depth > 30) fail('row_too_deep');
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return;
  if (typeof value === 'number') { if (!Number.isSafeInteger(value)) fail('unsafe_numeric_value'); return; }
  if (Array.isArray(value)) { value.forEach(item => validateJson(item, depth + 1)); return; }
  if (!object(value)) fail('invalid_json_value');
  Object.values(value as Record<string, unknown>).forEach(item => validateJson(item, depth + 1));
}

/** Validates every row before any durable cursor or staging change. */
export function validateDownloadPage(input: unknown, scope: DownloadScope): DownloadPage {
  if (!object(input) || input.schemaVersion !== 1) return fail('unsupported_schema');
  if (input.accountId !== scope.accountId || input.businessId !== scope.businessId || input.deviceId !== scope.deviceId || input.generation !== scope.generation) return fail('response_scope_mismatch');
  if (typeof input.hasMore !== 'boolean' || !Array.isArray(input.changes) || input.changes.length > MAX_PAGE_ROWS) return fail('invalid_page');
  const fromCursor = decimalCursor(input.fromCursor), nextCursor = decimalCursor(input.nextCursor);
  const snapshotCursor = input.snapshotCursor === undefined ? undefined : decimalCursor(input.snapshotCursor);
  if (BigInt(nextCursor) < BigInt(fromCursor) || (snapshotCursor !== undefined && BigInt(nextCursor) > BigInt(snapshotCursor))) return fail('cursor_regression');
  if (input.hasMore && (BigInt(nextCursor) === BigInt(fromCursor) || !input.changes.length)) return fail('nonadvancing_page');
  if (input.hasMore && nextCursor === snapshotCursor) return fail('invalid_page_boundary');
  if (snapshotCursor !== undefined && !input.hasMore && nextCursor !== snapshotCursor) return fail('incomplete_snapshot');
  let previous = BigInt(fromCursor);
  const changes = input.changes.map((change): DownloadChange => {
    if (!object(change) || !(DOWNLOAD_TABLES as readonly unknown[]).includes(change.table)) return fail('unsupported_table');
    if (typeof change.key !== 'string' || !change.key.length || change.key.length > 1024) return fail('invalid_record_key');
    const revision = decimalCursor(change.revision);
    if (BigInt(revision) <= previous || BigInt(revision) > BigInt(nextCursor)) return fail('invalid_revision_order');
    previous = BigInt(revision);
    if (change.row !== null) {
      if (!object(change.row)) return fail('invalid_row');
      validateJson(change.row);
      if (change.table === 'businesses' ? change.row.id !== scope.businessId : change.row.business_id !== scope.businessId) return fail('row_business_mismatch');
    }
    return { revision, table: change.table as DownloadTable, key: change.key, row: change.row as Record<string, unknown> | null };
  });
  if (previous !== BigInt(nextCursor)) return fail('cursor_skips_records');
  const page: DownloadPage = { schemaVersion: 1, accountId: scope.accountId, businessId: scope.businessId, deviceId: scope.deviceId, generation: scope.generation, fromCursor, nextCursor, hasMore: input.hasMore, changes, ...(snapshotCursor === undefined ? {} : { snapshotCursor }) };
  if (utf8Bytes(canonicalJson(page)) > MAX_DOWNLOAD_PAGE_BYTES) return fail('page_too_large');
  return page;
}

/** Captures the account generation; never reacquires a different account after I/O. */
export function scopedDownloadWrite(scope: DownloadScope, assertCurrent?: () => void) {
  if (!UUID.test(scope.accountId) || !UUID.test(scope.businessId) || !scope.deviceId || scope.deviceId.length > 200 || !Number.isSafeInteger(scope.generation) || scope.generation <= 0) fail('invalid_scope');
  const account = requireAccountScope();
  const guard = () => {
    assertCurrent?.();
    assertAccountScope(account);
    const current = requireAccountScope();
    if (current.userId !== scope.accountId || current.projectUrl !== scope.projectUrl) fail('account_scope_mismatch');
  };
  guard();
  return async <T>(work: (tx: DatabaseTransaction) => Promise<T>): Promise<T> => {
    guard();
    return inWriteTransaction(async tx => { guard(); const result = await work(tx); guard(); return result; });
  };
}

export async function assertDownloadDevice(tx: DatabaseTransaction, scope: DownloadScope): Promise<void> {
  const authority = await tx.getFirstAsync<{ account_id: string; project_url: string; device_id: string; generation: number; state: string }>('SELECT account_id,project_url,device_id,generation,state FROM sync_device_authority WHERE business_id=?', scope.businessId);
  // Fresh hydration has no business row (and therefore no FK-backed authority)
  // yet. Its authenticated feed scope is still checked on every response.
  if (authority && (authority.account_id !== scope.accountId || authority.project_url !== scope.projectUrl || authority.device_id !== scope.deviceId || authority.generation !== scope.generation || !['registered', 'active'].includes(authority.state))) fail('device_authority_changed');
}

export const recoveryStageSuffix = "#recovery-staging";

/** One page, one existing SQLite write transaction. This is not another worker. */
export function createDownloadStore(requestedScope: DownloadScope, assertCurrent?: () => void, staging = false) {
  const scope = { ...requestedScope };
  const write = scopedDownloadWrite(scope, assertCurrent);
  const params = [staging ? scope.projectUrl + recoveryStageSuffix : scope.projectUrl, scope.accountId, scope.businessId] as const;
  const store = {
    checkpoint: () => write(async tx => {
      await assertDownloadDevice(tx, scope);
      const row = await tx.getFirstAsync<DownloadCheckpoint>('SELECT cursor,schema_version,device_id,device_generation FROM sync_download_checkpoints WHERE project_url=? AND account_id=? AND business_id=?', ...params);
      if (row && (row.schema_version !== 1 || row.device_id !== scope.deviceId || row.device_generation !== scope.generation)) fail('checkpoint_scope_mismatch');
      return row?.cursor ?? '0';
    }),
    applyPage: (input: unknown) => {
      const page = validateDownloadPage(input, scope);
      return write(async tx => {
        await assertDownloadDevice(tx, scope);
        const checkpoint = await tx.getFirstAsync<DownloadCheckpoint>('SELECT cursor,schema_version,device_id,device_generation FROM sync_download_checkpoints WHERE project_url=? AND account_id=? AND business_id=?', ...params);
        if (checkpoint && (checkpoint.schema_version !== 1 || checkpoint.device_id !== scope.deviceId || checkpoint.device_generation !== scope.generation)) fail('checkpoint_scope_mismatch');
        if ((checkpoint?.cursor ?? '0') !== page.fromCursor) fail('checkpoint_cursor_mismatch');
        const recovery = await tx.getFirstAsync<{ manifest_json: string; snapshot_cursor: string; snapshot_id: string; next_page: number }>('SELECT manifest_json,snapshot_cursor,snapshot_id,next_page FROM sync_recovery_state WHERE project_url=? AND account_id=? AND business_id=?', ...params);
        const manifest: RecoveryManifest = recovery ? JSON.parse(recovery.manifest_json) : {};
        if ((manifest.snapshotRequest && !manifest.snapshot) ||
          (manifest.snapshot && manifest.snapshot.ordinal !== manifest.snapshot.rowCount)) fail('snapshot_in_progress');
        const priorSnapshot = manifest.download?.snapshotCursor;
        // A new incremental cycle can pin a new boundary after the previous
        // complete cycle. A boundary must never change halfway through pages.
        if (manifest.download && !manifest.download.complete && priorSnapshot !== page.snapshotCursor) fail('snapshot_boundary_changed');
        for (const change of page.changes) {
          const existing = await tx.getFirstAsync<{ revision: string }>('SELECT revision FROM sync_server_records WHERE project_url=? AND account_id=? AND business_id=? AND table_name=? AND record_key=?', ...params, change.table, change.key);
          if (existing && BigInt(decimalCursor(existing.revision)) >= BigInt(change.revision)) fail('record_revision_regression');
          await tx.runAsync(`INSERT INTO sync_server_records(project_url,account_id,business_id,table_name,record_key,revision,row_json) VALUES(?,?,?,?,?,?,?)
            ON CONFLICT(project_url,account_id,business_id,table_name,record_key) DO UPDATE SET revision=excluded.revision,row_json=excluded.row_json`, ...params, change.table, change.key, change.revision, change.row === null ? null : canonicalJson(change.row));
        }
        const now = new Date().toISOString();
        await tx.runAsync(`INSERT INTO sync_download_checkpoints(project_url,account_id,business_id,cursor,schema_version,device_id,device_generation,updated_at) VALUES(?,?,?,?,1,?,?,?)
          ON CONFLICT(project_url,account_id,business_id) DO UPDATE SET cursor=excluded.cursor,schema_version=1,device_id=excluded.device_id,device_generation=excluded.device_generation,updated_at=excluded.updated_at`, ...params, page.nextCursor, scope.deviceId, scope.generation, now);
        manifest.download = { complete: !page.hasMore, deviceId: scope.deviceId, generation: scope.generation, cursor: page.nextCursor, ...(page.snapshotCursor === undefined ? {} : { snapshotCursor: page.snapshotCursor }) };
        // A shadow download cannot preserve or grant writable recovery status.
        delete manifest.projection;
        await tx.runAsync(`INSERT INTO sync_recovery_state(project_url,account_id,business_id,state,snapshot_id,snapshot_cursor,next_page,schema_version,manifest_json,updated_at) VALUES(?,?,?,'staging',?,?,?,1,?,?)
          ON CONFLICT(project_url,account_id,business_id) DO UPDATE SET state='staging',snapshot_id=excluded.snapshot_id,snapshot_cursor=excluded.snapshot_cursor,next_page=excluded.next_page,schema_version=1,manifest_json=excluded.manifest_json,updated_at=excluded.updated_at`, ...params, recovery?.snapshot_id ?? `feed:${scope.deviceId}:${scope.generation}`, page.snapshotCursor ?? page.nextCursor, (recovery?.next_page ?? 0) + 1, canonicalJson(manifest), now);
        return { cursor: page.nextCursor, hasMore: page.hasMore, staged: page.changes.length, projectionRequired: true as const };
      });
    },
  };
  const pinSnapshot = (input: unknown, requestId?: string) => {
    const envelope = nativeEnvelope(input, scope);
    if (typeof envelope.snapshotId !== 'string' || !UUID.test(envelope.snapshotId) || typeof envelope.expiresAt !== 'string' || !Number.isFinite(Date.parse(envelope.expiresAt)) || Date.parse(envelope.expiresAt) <= Date.now()) fail('invalid_snapshot');
    const frontier = decimalCursor(envelope.frontier), rowCount = decimalCursor(envelope.rowCount);
    if (!Array.isArray(envelope.tables) || envelope.tables.length !== DOWNLOAD_TABLES.length || new Set(envelope.tables).size !== DOWNLOAD_TABLES.length || envelope.tables.some(table => !(DOWNLOAD_TABLES as readonly unknown[]).includes(table))) fail('snapshot_table_manifest_mismatch');
    const snapshotId = envelope.snapshotId as string, expiresAt = envelope.expiresAt as string;
    return async (tx: DatabaseTransaction) => {
      await assertDownloadDevice(tx, scope);
      const existing = await tx.getFirstAsync<{ manifest_json: string }>('SELECT manifest_json FROM sync_recovery_state WHERE project_url=? AND account_id=? AND business_id=?', ...params);
      const previous: RecoveryManifest = existing ? JSON.parse(existing.manifest_json) : {};
      if (previous.snapshotRequest?.id !== requestId) fail('snapshot_request_changed');
      if (previous.snapshot?.id === snapshotId) {
        if (previous.snapshot.frontier !== frontier || previous.snapshot.rowCount !== rowCount || previous.snapshot.expiresAt !== expiresAt) fail('snapshot_manifest_changed');
        return { snapshotId, afterOrdinal: previous.snapshot.ordinal };
      }
      if (requestId && previous.snapshot) fail('snapshot_manifest_changed');
      if (previous.snapshot && previous.snapshot.ordinal !== previous.snapshot.rowCount && Date.parse(previous.snapshot.expiresAt) > Date.now()) fail('snapshot_in_progress');
      const checkpoint = await tx.getFirstAsync<DownloadCheckpoint>('SELECT cursor,schema_version,device_id,device_generation FROM sync_download_checkpoints WHERE project_url=? AND account_id=? AND business_id=?', ...params);
      if (checkpoint && (checkpoint.schema_version !== 1 || checkpoint.device_id !== scope.deviceId ||
        checkpoint.device_generation !== scope.generation || BigInt(frontier) < BigInt(decimalCursor(checkpoint.cursor)))) fail('snapshot_frontier_regression');
      // Replacing staging never touches production data or local command intent.
      await tx.runAsync('DELETE FROM sync_server_records WHERE project_url=? AND account_id=? AND business_id=?', ...params);
      const manifest: RecoveryManifest = { snapshotRequest: previous.snapshotRequest, snapshot: { id: snapshotId, frontier, rowCount, ordinal: '0', expiresAt }, download: { complete: false, deviceId: scope.deviceId, generation: scope.generation, cursor: '0', snapshotCursor: frontier } };
      await tx.runAsync(`INSERT INTO sync_recovery_state(project_url,account_id,business_id,state,snapshot_id,snapshot_cursor,next_page,schema_version,manifest_json,updated_at) VALUES(?,?,?,'staging',?,?,0,1,?,?)
        ON CONFLICT(project_url,account_id,business_id) DO UPDATE SET state='staging',snapshot_id=excluded.snapshot_id,snapshot_cursor=excluded.snapshot_cursor,next_page=0,schema_version=1,manifest_json=excluded.manifest_json,updated_at=excluded.updated_at`, ...params, snapshotId, frontier, canonicalJson(manifest), new Date().toISOString());
      return { snapshotId, afterOrdinal: '0' };
    };
  };
  const stageSnapshotPage = (input: unknown, requestId?: string) => {
    const envelope = nativeEnvelope(input, scope);
    const after = decimalCursor(envelope.afterOrdinal), next = decimalCursor(envelope.nextOrdinal), frontier = decimalCursor(envelope.frontier);
    if (!Array.isArray(envelope.records) || envelope.records.length > MAX_PAGE_ROWS || typeof envelope.hasMore !== 'boolean' || BigInt(next) < BigInt(after)) fail('invalid_snapshot_page');
    const records = (envelope.records as unknown[]).map(record => nativeRecord(record, scope, 'ordinal'));
    let prior = BigInt(after);
    for (const record of records) {
      if (record.row === null || BigInt(record.revision) !== prior + 1n) fail('invalid_snapshot_order');
      const row = record.row!;
      validateJson(row);
      if (record.table === 'businesses' ? row.id !== scope.businessId : row.business_id !== scope.businessId) fail('row_business_mismatch');
      prior = BigInt(record.revision);
    }
    if (prior !== BigInt(next) || (envelope.hasMore && !records.length) || utf8Bytes(canonicalJson(envelope)) > MAX_DOWNLOAD_PAGE_BYTES) fail('invalid_snapshot_page');
    return async (tx: DatabaseTransaction) => {
      await assertDownloadDevice(tx, scope);
      const recovery = await tx.getFirstAsync<{ manifest_json: string }>('SELECT manifest_json FROM sync_recovery_state WHERE project_url=? AND account_id=? AND business_id=?', ...params);
      const manifest: RecoveryManifest = recovery ? JSON.parse(recovery.manifest_json) : {};
      if (manifest.snapshotRequest?.id !== requestId) fail('snapshot_request_changed');
      const snapshot = manifest.snapshot;
      if (!snapshot || snapshot.id !== envelope.snapshotId || snapshot.frontier !== frontier || snapshot.ordinal !== after || manifest.download?.deviceId !== scope.deviceId || manifest.download.generation !== scope.generation || Date.parse(snapshot.expiresAt) <= Date.now()) fail('snapshot_scope_or_cursor_mismatch');
      const currentSnapshot = snapshot!;
      if (BigInt(next) > BigInt(currentSnapshot.rowCount) || envelope.hasMore !== (BigInt(next) < BigInt(currentSnapshot.rowCount))) fail('snapshot_row_count_mismatch');
      for (const record of records) {
        // Snapshot ordinal is not a business revision. All materialized rows
        // are known current at the pinned frontier, which is safe for feed merge.
        await tx.runAsync('INSERT INTO sync_server_records(project_url,account_id,business_id,table_name,record_key,revision,row_json) VALUES(?,?,?,?,?,?,?)', ...params, record.table, record.key, frontier, canonicalJson(record.row));
      }
      const now = new Date().toISOString();
      currentSnapshot.ordinal = next;
      manifest.download = { complete: !envelope.hasMore, deviceId: scope.deviceId, generation: scope.generation, cursor: frontier, snapshotCursor: frontier };
      await tx.runAsync("UPDATE sync_recovery_state SET state='staging',next_page=next_page+1,manifest_json=?,updated_at=? WHERE project_url=? AND account_id=? AND business_id=?", canonicalJson(manifest), now, ...params);
      if (!envelope.hasMore) await tx.runAsync(`INSERT INTO sync_download_checkpoints(project_url,account_id,business_id,cursor,schema_version,device_id,device_generation,updated_at) VALUES(?,?,?,?,1,?,?,?)
        ON CONFLICT(project_url,account_id,business_id) DO UPDATE SET cursor=excluded.cursor,schema_version=1,device_id=excluded.device_id,device_generation=excluded.device_generation,updated_at=excluded.updated_at`, ...params, frontier, scope.deviceId, scope.generation, now);
      return { afterOrdinal: next, hasMore: envelope.hasMore as boolean, staged: records.length, projectionRequired: true as const };
    };
  };
  return {
    ...store,
    applyFeedPage: (input: unknown) => store.applyPage(normalizeServerFeed(input, scope)),
    /** Persist the request identity before calling the materialization RPC. */
    prepareSnapshotRequest: (allocateId: () => string) => write(async tx => {
      if (!UUID.test(scope.deviceId)) fail('invalid_snapshot_request');
      await assertDownloadDevice(tx, scope);
      const row = await tx.getFirstAsync<{ manifest_json: string }>('SELECT manifest_json FROM sync_recovery_state WHERE project_url=? AND account_id=? AND business_id=?', ...params);
      const manifest: RecoveryManifest = row ? JSON.parse(row.manifest_json) : {};
      const request = manifest.snapshotRequest;
      const snapshot = manifest.snapshot;
      const now = Date.now();
      if (request && (request.deviceId !== scope.deviceId || request.generation !== scope.generation)) fail('snapshot_scope_changed');
      if (request && snapshot && manifest.download?.complete && snapshot.ordinal === snapshot.rowCount) return { complete: true as const };
      if (request && (snapshot ? Date.parse(snapshot.expiresAt) > now : request.startedAt + SNAPSHOT_LIFETIME_MS > now)) {
        return { complete: false as const, requestId: request.id, snapshotId: snapshot?.id ?? null, afterOrdinal: snapshot?.ordinal ?? '0' };
      }
      if (!staging && await tx.getFirstAsync('SELECT id FROM businesses WHERE id=?', scope.businessId)) fail('existing_local_business_requires_reconciliation');
      if (!request && snapshot && Date.parse(snapshot.expiresAt) > now) fail('snapshot_in_progress');
      const candidate = allocateId();
      if (!UUID.test(candidate)) fail('invalid_snapshot_request');
      // Keep prior staged rows until a replacement manifest has been accepted.
      // The persisted request itself carries no cursor or financial authority.
      delete manifest.snapshot;
      manifest.snapshotRequest = { id: candidate, deviceId: scope.deviceId, generation: scope.generation, startedAt: now };
      await tx.runAsync(`INSERT INTO sync_recovery_state(project_url,account_id,business_id,state,snapshot_id,snapshot_cursor,
        next_page,schema_version,manifest_json,updated_at) VALUES(?,?,?,'staging',?,'0',0,1,?,?)
        ON CONFLICT(project_url,account_id,business_id) DO UPDATE SET state='staging',
          manifest_json=excluded.manifest_json,updated_at=excluded.updated_at`, ...params, candidate, canonicalJson(manifest), new Date(now).toISOString());
      return { complete: false as const, requestId: candidate, snapshotId: null, afterOrdinal: '0' };
    }),
    /** Pin the materialized snapshot before reading separately transported pages. */
    beginSnapshot: (input: unknown) => write(pinSnapshot(input)),
    applySnapshotPage: (input: unknown) => write(stageSnapshotPage(input)),
    /** The facade sends the manifest and a page together. Commit both or neither. */
    applyMaterializedSnapshot: (input: unknown, requestId: string) => {
      const pin = pinSnapshot(input, requestId);
      const stage = stageSnapshotPage(input, requestId);
      return write(async tx => { await pin(tx); return stage(tx); });
    },
  };
}
