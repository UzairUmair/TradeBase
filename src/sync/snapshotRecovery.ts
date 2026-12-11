import { newUuid } from '@/database/ids';
import { createDownloadStore, decimalCursor, DownloadIntegrityError, type DownloadScope } from './download';
import { createBusinessRecovery } from './recovery';
import { SyncFailure } from './types';
import { bounded } from './worker';

const PAGE_ROWS = 100;
const BATCH_PAGES = 3;
const REQUEST_TIMEOUT_MS = 25_000;

/** Download only after a caller has accepted this account, business and reader
 * device. SQLite records the request ID before the server materializes it. */
export async function recoverSnapshot(
  scope: DownloadScope,
  request: (args: Record<string, unknown>, signal: AbortSignal) => Promise<unknown>,
  assertCurrent: () => void,
  signal: AbortSignal,
) {
  const guard = () => {
    assertCurrent();
    if (signal.aborted) throw new SyncFailure('network');
  };
  const store = createDownloadStore(scope, guard);
  const recovery = createBusinessRecovery(scope, guard);
  const finish = async () => ({ state: 'projection_checked' as const, recovery: await recovery.projectSupportedSnapshot() });
  for (let page = 0; page < BATCH_PAGES; page++) {
    const progress = await store.prepareSnapshotRequest(newUuid);
    if (progress.complete) return finish();
    const payload = await bounded(signal, REQUEST_TIMEOUT_MS, inner => request({
      p_business_id: scope.businessId,
      p_device_id: scope.deviceId,
      p_generation: scope.generation,
      p_request_id: progress.requestId,
      p_snapshot_id: progress.snapshotId,
      p_from_cursor: progress.afterOrdinal,
      p_limit: PAGE_ROWS,
    }, inner));
    guard();
    const result = await applyCloudSnapshotPage(store, scope, progress, payload);
    if (!result.hasMore) return finish();
  }
  return { state: 'downloading' as const };
}

export async function applyCloudSnapshotPage(
  store: ReturnType<typeof createDownloadStore>,
  scope: DownloadScope,
  progress: { requestId: string; snapshotId: string | null; afterOrdinal: string },
  payload: unknown,
) {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new DownloadIntegrityError('invalid_snapshot_page');
    const reply = payload as Record<string, unknown>;
    if (reply.accountId !== scope.accountId || reply.fromCursor !== progress.afterOrdinal ||
      (progress.snapshotId !== null && reply.snapshotId !== progress.snapshotId)) throw new DownloadIntegrityError('snapshot_scope_or_cursor_mismatch');
    if (!Array.isArray(reply.changes) || reply.changes.length > PAGE_ROWS) throw new DownloadIntegrityError('invalid_snapshot_page');
    const frontier = decimalCursor(reply.frontier);
    const records = reply.changes.map((record: unknown) => {
      if (!record || typeof record !== 'object' || Array.isArray(record)) {
        throw new DownloadIntegrityError('snapshot_record_frontier_mismatch');
      }
      const { revision, ordinal, table, key, row } = record as Record<string, unknown>;
      if (decimalCursor(revision) !== frontier) throw new DownloadIntegrityError('snapshot_record_frontier_mismatch');
      return { ordinal, table, key, row, deleted: false };
    });
    return store.applyMaterializedSnapshot({
      schemaVersion: reply.schemaVersion, cursorVersion: reply.cursorVersion, recordFormat: reply.recordFormat,
      businessId: reply.businessId, deviceId: reply.deviceId, generation: reply.deviceGeneration, revisionEncoding: 'decimal_string',
      snapshotId: reply.snapshotId, frontier, rowCount: reply.rowCount, tables: reply.tables, expiresAt: reply.expiresAt,
      afterOrdinal: reply.fromCursor, nextOrdinal: reply.nextCursor, hasMore: reply.hasMore, records,
    }, progress.requestId);
}
