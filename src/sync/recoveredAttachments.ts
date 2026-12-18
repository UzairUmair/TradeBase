import type { DatabaseTransaction } from '@/database/client';
import { metadata, objectPath, type AttachmentMetadata } from '@/cloud/attachments/types';
import { ATTACHMENT_ENTITIES, type AttachmentEntity, type AttachmentRecord } from '@/services/attachmentValidation';
import { localAttachmentJson } from './attachments';
import type { DownloadScope } from './download';
import type { StagedRow } from './recovery';
import { SyncFailure } from './types';

function verified(ok: unknown): asserts ok {
  if (!ok) throw new SyncFailure('integrity');
}

const standardEntities = {
  businesses: 'business', customers: 'customer', suppliers: 'supplier', catalog_items: 'catalog_item', payments: 'payment',
} as const;

export async function assertRecoveredAttachments(tx: DatabaseTransaction, scope: DownloadScope, staged: StagedRow[], queue: boolean) {
  const documents = new Map(staged.filter(row => row.table_name === 'financial_documents').map(row => {
    const document = JSON.parse(row.row_json!);
    return [document.id, document.kind];
  }));
  const expected = new Map<string, { local: string; remote: string }>();
  for (const record of staged) {
    if (record.table_name !== 'attachment_metadata') continue;
    const row = JSON.parse(record.row_json!) as AttachmentMetadata & { status: string; created_at: string; archived_at: string | null };
    verified(['pending', 'archived', 'client_verified'].includes(row.status));
    if (row.status !== 'client_verified') continue;
    verified(row.business_id === scope.businessId && row.archived_at === null && typeof row.created_at === 'string' && Number.isFinite(Date.parse(row.created_at)));
    const remote = metadata(row);
    try { objectPath(remote); } catch { throw new SyncFailure('integrity'); }
    const kind = row.entity_type === 'financial_documents' ? documents.get(row.entity_id)
      : standardEntities[row.entity_type as keyof typeof standardEntities];
    verified(kind && Object.hasOwn(ATTACHMENT_ENTITIES, kind));
    const entity = kind as AttachmentEntity;
    const business = entity === 'business';
    verified(await tx.getFirstAsync(`SELECT 1 FROM ${ATTACHMENT_ENTITIES[entity]} WHERE id=? AND ${business ? 'id' : 'business_id'}=?`,
      row.entity_id, scope.businessId));
    const target: AttachmentRecord = {
      id: row.id, business_id: row.business_id, entity_type: entity, entity_id: row.entity_id,
      name: row.name, mime_type: row.mime_type, size_bytes: row.size_bytes, sha256: row.expected_sha256,
      storage_key: row.expected_sha256, created_at: row.created_at, archived_at: null,
    };
    const local = localAttachmentJson(target);
    const remoteJson = JSON.stringify(remote);
    expected.set(row.id, { local, remote: remoteJson });
    if (queue) {
      const now = new Date().toISOString();
      await tx.runAsync(`INSERT INTO attachment_sync_intents(project_url,account_id,business_id,attachment_id,direction,
        expected_sha256,size_bytes,local_metadata_json,remote_metadata_json,created_at,updated_at)
        VALUES(?,?,?,?,'download',?,?,?,?,?,?) ON CONFLICT DO NOTHING`,
      scope.projectUrl, scope.accountId, scope.businessId, row.id, row.expected_sha256, row.size_bytes, local, remoteJson, now, now);
    }
  }
  const intents = await tx.getAllAsync<{
    project_url: string; account_id: string; attachment_id: string; direction: string; local_metadata_json: string; remote_metadata_json: string;
  }>('SELECT * FROM attachment_sync_intents WHERE business_id=?', scope.businessId);
  for (const intent of intents) {
    const entry = expected.get(intent.attachment_id);
    verified(entry && intent.project_url === scope.projectUrl && intent.account_id === scope.accountId && intent.direction === 'download'
      && intent.local_metadata_json === entry.local && intent.remote_metadata_json === entry.remote);
  }
  verified(intents.length === expected.size);
  const files = await tx.getAllAsync<AttachmentRecord>('SELECT * FROM attachments WHERE business_id=?', scope.businessId);
  for (const file of files) verified(file.archived_at === null && expected.get(file.id)?.local === localAttachmentJson(file));
}
