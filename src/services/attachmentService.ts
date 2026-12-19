import { inReadTransaction, inWriteTransaction, type Database } from '@/database/client';
import { newUuid } from '@/database/ids';
import { assertBusinessWritable } from '@/repositories/operationRepository';
import { assertAccountAccess, captureAccountAccess } from './accountAccessEpoch';
import { deliverFile } from './fileTransport';
import { readAttachmentBytes, storeAttachmentBytes } from './attachmentStorage';
import { ATTACHMENT_ENTITIES, attachmentHash, attachmentName, attachmentType, verifyAttachment, type AttachmentEntity, type AttachmentRecord } from './attachmentValidation';
import { captureAttachmentUpload, fitsAttachmentQuota } from '@/sync/attachments';
import { markCommandChanged } from '@/sync/events';
import { BUSINESS_LOGO_SETTING } from './businessLogoPolicy';

export async function assertAttachmentEntity(db: Database, businessId: string, entityType: AttachmentEntity, entityId: string): Promise<void> {
  if (!Object.hasOwn(ATTACHMENT_ENTITIES, entityType)) throw new Error('Unsupported attachment entity.');
  const business = await db.getFirstAsync('SELECT id FROM businesses WHERE id=?', businessId);
  const table = ATTACHMENT_ENTITIES[entityType];
  const entity = entityType === 'business' ? businessId === entityId && business : await db.getFirstAsync(`SELECT id FROM ${table} WHERE business_id=? AND id=?`, businessId, entityId);
  if (!business || !entity) throw new Error('Attachment entity does not belong to this business.');
}
export async function attachmentRows(db: Database): Promise<AttachmentRecord[]> {
  // Older schemas have no attachments; migration 5 is integrated by the lead.
  const table = await db.getFirstAsync("SELECT name FROM sqlite_master WHERE type='table' AND name='attachments'");
  return table ? db.getAllAsync<AttachmentRecord>('SELECT * FROM attachments ORDER BY id') : [];
}
export async function listAttachments(businessId: string, entityType: AttachmentEntity, entityId: string, includeArchived = false): Promise<AttachmentRecord[]> {
  return inReadTransaction(async db => {
    await assertAttachmentEntity(db, businessId, entityType, entityId);
    return db.getAllAsync<AttachmentRecord>(`SELECT * FROM attachments WHERE business_id=? AND entity_type=? AND entity_id=? ${includeArchived ? '' : 'AND archived_at IS NULL'} ORDER BY created_at,id`, businessId, entityType, entityId);
  });
}
export async function readAttachmentRecovery(businessId: string, entityType: AttachmentEntity, entityId: string) {
  return inReadTransaction(async db => {
    await assertAttachmentEntity(db, businessId, entityType, entityId);
    const files = await db.getAllAsync<AttachmentRecord>(`SELECT * FROM attachments WHERE business_id=? AND entity_type=?
      AND entity_id=? AND archived_at IS NULL ORDER BY created_at,id`, businessId, entityType, entityId);
    const counts = await db.getFirstAsync<{ pending: number; needsReview: number }>(`SELECT
      COUNT(*) FILTER (WHERE status IN ('pending','transferring','retry_scheduled')) AS pending,
      COUNT(*) FILTER (WHERE status IN ('authorization_required','requires_review')) AS needsReview
      FROM attachment_sync_intents WHERE business_id=? AND direction='download'
        AND json_extract(local_metadata_json,'$.entity_type')=? AND json_extract(local_metadata_json,'$.entity_id')=?`,
    businessId, entityType, entityId);
    return { files, pending: counts?.pending ?? 0, needsReview: counts?.needsReview ?? 0 };
  });
}
export async function addAttachment(businessId: string, entityType: AttachmentEntity, entityId: string, file: { name: string; bytes: Uint8Array }): Promise<string> {
  const type = attachmentType(file.bytes); const name = attachmentName(file.name, type.extension);
  const sha256 = await attachmentHash(file.bytes); const id = newUuid();
  return inWriteTransaction(async db => {
    await assertBusinessWritable(db, businessId);
    await assertAttachmentEntity(db, businessId, entityType, entityId);
    if (!await fitsAttachmentQuota(db, id, sha256, file.bytes.length)) throw new Error('Workspace attachment limit reached (1000 records / 64 MiB).');
    await storeAttachmentBytes(sha256, file.bytes);
    const createdAt = new Date().toISOString();
    await db.runAsync('INSERT INTO attachments(id,business_id,entity_type,entity_id,name,mime_type,size_bytes,sha256,storage_key,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)', id,businessId,entityType,entityId,name,type.mime,file.bytes.length,sha256,sha256,createdAt);
    await captureAttachmentUpload(db, { id, business_id: businessId, entity_type: entityType, entity_id: entityId, name, mime_type: type.mime,
      size_bytes: file.bytes.length, sha256, storage_key: sha256, created_at: createdAt, archived_at: null });
    return id;
  });
}
/** Archive metadata only: immutable bytes remain available to historical/recovery backups. */
export async function archiveAttachment(businessId: string, id: string): Promise<void> {
  await inWriteTransaction(async db => {
    await assertBusinessWritable(db, businessId);
    const row = await db.getFirstAsync<AttachmentRecord>('SELECT * FROM attachments WHERE business_id=? AND id=?', businessId,id);
    if (!row) throw new Error('Attachment does not belong to this business.');
    if (await db.getFirstAsync(
      "SELECT 1 FROM business_settings WHERE business_id=? AND key=? AND json_extract(value_json, '$')=?",
      businessId, BUSINESS_LOGO_SETTING, id,
    )) throw new Error('Remove the current logo in Business settings.');
    await db.runAsync('UPDATE attachments SET archived_at=? WHERE business_id=? AND id=?',new Date().toISOString(),businessId,id);
    markCommandChanged(db);
  });
}
export async function openAttachment(businessId: string, id: string): Promise<void> {
  const epoch = captureAccountAccess();
  const row = await inReadTransaction(db => db.getFirstAsync<AttachmentRecord>('SELECT * FROM attachments WHERE business_id=? AND id=? AND archived_at IS NULL',businessId,id));
  assertAccountAccess(epoch);
  if (!row) throw new Error('Attachment is unavailable.');
  const bytes = await readAttachmentBytes(row.storage_key); await verifyAttachment(row,bytes);
  assertAccountAccess(epoch);
  await deliverFile(row.name,bytes,row.mime_type);
}
