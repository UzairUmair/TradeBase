import type { Database } from '@/database/client';
import { canonicalJson } from './canonical';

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
  for (const table of ['sync_operation_evidence', 'sync_prepared_commands', 'sync_entity_mappings', 'sync_reconciliation_issues', 'sync_device_authority', 'sync_download_checkpoints', 'sync_server_records', 'sync_recovery_state', 'attachment_sync_intents']) {
    const currentRows = await current.getAllAsync<Record<string, unknown>>(`SELECT * FROM ${table}`);
    const sourceRows = new Set((await source.getAllAsync<Record<string, unknown>>(`SELECT * FROM ${table}`)).map(canonicalJson));
    if (currentRows.some(row => !sourceRows.has(canonicalJson(row)))) throw new Error('This backup would discard synchronization history. Keep the current workspace and export a recovery copy.');
  }
}
