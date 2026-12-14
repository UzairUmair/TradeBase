import type { Database } from '@/database/client';
import { canonicalJson } from './canonical';

type RestoreScope = { userId: string; projectUrl: string };

/** An archive carries history. Authority for this installation is local state. */
export async function portableRestoreReviewIds(current: Database, source: Database): Promise<string[]> {
  const existing = new Set((await current.getAllAsync<{ id: string }>('SELECT id FROM businesses')).map(row => row.id));
  return (await source.getAllAsync<{ id: string }>('SELECT id FROM businesses ORDER BY id'))
    .map(row => row.id).filter(id => !existing.has(id));
}

export async function guardPortableRestore(current: Database, source: Database, scope: RestoreScope, reviewIds: readonly string[]) {
  const installation = await current.getFirstAsync<{ installation_id: string; created_at: string }>(
    'SELECT installation_id,created_at FROM sync_installation WHERE singleton=1',
  );
  if (!installation?.installation_id) throw new Error('This device is missing its synchronization installation identity.');
  const now = new Date().toISOString();
  await source.withTransactionAsync(async () => {
    const result = await source.runAsync('UPDATE sync_installation SET installation_id=?,created_at=? WHERE singleton=1',
      installation.installation_id, installation.created_at);
    if (result.changes !== 1) throw new Error('This backup is missing its synchronization installation record.');
    for (const id of reviewIds) {
      await source.runAsync(`INSERT INTO sync_business_state(business_id,account_id,project_url,state,reason,download_cursor,updated_at)
        VALUES(?,?,?,'review_required',?,NULL,?) ON CONFLICT(business_id) DO NOTHING`,
      id, scope.userId, scope.projectUrl, 'Verify billing authority before using a business imported from a portable backup.', now);
    }
  });
}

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
  for (const table of ['sync_operation_evidence', 'sync_prepared_commands', 'sync_entity_mappings', 'sync_reconciliation_issues', 'sync_download_checkpoints', 'sync_server_records', 'sync_recovery_state', 'sync_business_state', 'attachment_sync_intents']) {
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
      ) AND NOT EXISTS (
        SELECT 1 FROM sync_billing_activation a WHERE a.business_id=r.business_id
          AND a.account_id=r.account_id AND a.project_url=r.project_url AND r.state='ready'
          AND a.receipt_json IS NOT NULL AND json_extract(a.receipt_json,'$.snapshotId')=r.snapshot_id
      ) LIMIT 1`)) throw new Error('This backup is missing the write restriction for a recovered business.');
  // A portable archive cannot transfer billing authority or rewind its
  // cursor. Compare both ways, including when restoring to an empty device.
  for (const table of ['sync_billing_activation', 'sync_recovered_identities', 'sync_device_authority', 'sync_document_number_authority', 'sync_document_number_reservations', 'sync_document_number_claims']) {
    const currentRows = new Set((await current.getAllAsync<Record<string, unknown>>(`SELECT * FROM ${table}`)).map(canonicalJson));
    const sourceRows = new Set((await source.getAllAsync<Record<string, unknown>>(`SELECT * FROM ${table}`)).map(canonicalJson));
    if (currentRows.size !== sourceRows.size || [...currentRows].some(row => !sourceRows.has(row))) {
      throw new Error('This backup would change document numbering authority. Use verified device recovery to move billing to another device.');
    }
  }
  const issuedDocuments = `
    SELECT business_id,id,operation_id,invoice_number AS number,'invoice' AS kind FROM invoices WHERE invoice_number IS NOT NULL
    UNION ALL SELECT business_id,id,operation_id,purchase_number,'purchase' FROM purchases WHERE purchase_number IS NOT NULL`;
  const candidateDocuments = new Set((await source.getAllAsync<Record<string, unknown>>(issuedDocuments)).map(canonicalJson));
  const savedDocuments = await current.getAllAsync<Record<string, unknown>>(issuedDocuments);
  if (savedDocuments.some(row => !candidateDocuments.has(canonicalJson(row)))) {
    throw new Error('This backup does not preserve the number issued on an existing document.');
  }
  const sequenceQuery = `
    SELECT business_id,document_type,next_number FROM document_sequences
    WHERE document_type IN ('invoice','purchase')`;
  type Sequence = { business_id: string; document_type: string; next_number: number };
  const sequenceKey = (row: Sequence) => JSON.stringify([row.business_id, row.document_type]);
  const candidateSequences = new Map((await source.getAllAsync<Sequence>(sequenceQuery))
    .map(row => [sequenceKey(row), row.next_number] as const));
  if ((await current.getAllAsync<Sequence>(sequenceQuery)).some(row => (candidateSequences.get(sequenceKey(row)) ?? 0) < row.next_number)) {
    throw new Error('This backup would rewind a document number sequence.');
  }
  if (await source.getFirstAsync(`
    SELECT 1 FROM sync_document_number_claims c
    WHERE (c.document_type='invoice' AND NOT EXISTS (
      SELECT 1 FROM invoices d WHERE d.business_id=c.business_id AND d.operation_id=c.operation_id AND d.invoice_number=c.document_number
    )) OR (c.document_type='purchase' AND NOT EXISTS (
      SELECT 1 FROM purchases d WHERE d.business_id=c.business_id AND d.operation_id=c.operation_id AND d.purchase_number=c.document_number
    )) LIMIT 1`)) throw new Error('This backup does not preserve the number issued on an existing document.');
}
