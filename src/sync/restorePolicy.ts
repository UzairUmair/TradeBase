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
  for (const table of ['sync_operation_evidence', 'sync_prepared_commands', 'sync_entity_mappings', 'sync_reconciliation_issues', 'sync_device_authority', 'sync_download_checkpoints', 'sync_server_records', 'sync_recovery_state', 'sync_business_state', 'attachment_sync_intents']) {
    const currentRows = await current.getAllAsync<Record<string, unknown>>(`SELECT * FROM ${table}`);
    const sourceRows = new Set((await source.getAllAsync<Record<string, unknown>>(`SELECT * FROM ${table}`)).map(canonicalJson));
    if (currentRows.some(row => !sourceRows.has(canonicalJson(row)))) throw new Error('This backup would discard synchronization history. Keep the current workspace and export a recovery copy.');
  }
  if (await source.getFirstAsync(`
    SELECT 1 FROM sync_recovery_state r JOIN businesses b ON b.id=r.business_id
    WHERE json_extract(r.manifest_json,'$.projection.status')='projected'
      AND NOT EXISTS (
        SELECT 1 FROM sync_business_state g WHERE g.business_id=r.business_id
          AND g.account_id=r.account_id AND g.project_url=r.project_url
      ) LIMIT 1`)) throw new Error('This backup is missing the write restriction for a recovered business.');
  // A portable archive cannot transfer billing authority or rewind its
  // cursor. Compare both ways, including when restoring to an empty device.
  for (const table of ['sync_document_number_authority', 'sync_document_number_reservations', 'sync_document_number_claims']) {
    const currentRows = new Set((await current.getAllAsync<Record<string, unknown>>(`SELECT * FROM ${table}`)).map(canonicalJson));
    const sourceRows = new Set((await source.getAllAsync<Record<string, unknown>>(`SELECT * FROM ${table}`)).map(canonicalJson));
    if (currentRows.size !== sourceRows.size || [...currentRows].some(row => !sourceRows.has(row))) {
      throw new Error('This backup would change document numbering authority. Use verified device recovery to move billing to another device.');
    }
  }
  if (await source.getFirstAsync(`
    SELECT 1 FROM sync_document_number_claims c
    WHERE (c.document_type='invoice' AND NOT EXISTS (
      SELECT 1 FROM invoices d WHERE d.business_id=c.business_id AND d.operation_id=c.operation_id AND d.invoice_number=c.document_number
    )) OR (c.document_type='purchase' AND NOT EXISTS (
      SELECT 1 FROM purchases d WHERE d.business_id=c.business_id AND d.operation_id=c.operation_id AND d.purchase_number=c.document_number
    )) LIMIT 1`)) throw new Error('This backup does not preserve the number issued on an existing document.');
}
