import type { Database } from '@/database/client';

/** Backup rollback cannot erase intent, attempts, uncertainty or confirmation. */
export async function assertSyncHistoryPreserved(current: Database, source: Database): Promise<void> {
  const select = 'SELECT * FROM sync_outbox';
  const rows = await current.getAllAsync<Record<string, unknown> & { operation_id: string }>(select);
  for (const row of rows) {
    const saved = await source.getFirstAsync<typeof row>(`${select} WHERE operation_id=?`, row.operation_id);
    if (!saved || Object.keys(row).some(key => saved[key] !== row[key])) {
      throw new Error('This backup would discard synchronization history. Keep the current workspace and export a recovery copy.');
    }
  }
}
