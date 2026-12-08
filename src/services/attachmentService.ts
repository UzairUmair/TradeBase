import { inReadTransaction, inWriteTransaction, type Database } from '@/database/client';
import { newUuid } from '@/database/ids';
import { assertAccountAccess, captureAccountAccess } from './accountAccessEpoch';
import { deliverFile } from './fileTransport';
import { readAttachmentBytes, storeAttachmentBytes } from './attachmentStorage';
import { ATTACHMENT_ENTITIES, MAX_ATTACHMENT_COUNT, MAX_ATTACHMENT_TOTAL_BYTES, attachmentHash, attachmentName, attachmentType, verifyAttachment, type AttachmentEntity, type AttachmentRecord } from './attachmentValidation';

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
export async function addAttachment(businessId: string, entityType: AttachmentEntity, entityId: string, file: { name: string; bytes: Uint8Array }): Promise<string> {
  const type = attachmentType(file.bytes); const name = attachmentName(file.name, type.extension);
  const sha256 = await attachmentHash(file.bytes); const id = newUuid();
  return inWriteTransaction(async db => {
    await assertAttachmentEntity(db, businessId, entityType, entityId);
    const rows = await attachmentRows(db);
    const unique = new Map(rows.map(row => [row.storage_key,row.size_bytes]));
    const total = Array.from(unique.values()).reduce((sum,size) => sum+size,0) + (unique.has(sha256) ? 0 : file.bytes.length);
    if (rows.length >= MAX_ATTACHMENT_COUNT || total > MAX_ATTACHMENT_TOTAL_BYTES) throw new Error('Workspace attachment limit reached (1000 records / 64 MiB).');
    await storeAttachmentBytes(sha256, file.bytes);
    await db.runAsync('INSERT INTO attachments(id,business_id,entity_type,entity_id,name,mime_type,size_bytes,sha256,storage_key,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)', id,businessId,entityType,entityId,name,type.mime,file.bytes.length,sha256,sha256,new Date().toISOString());
    return id;
  });
}
/** Archive metadata only: immutable bytes remain available to historical/recovery backups. */
export async function archiveAttachment(businessId: string, id: string): Promise<void> {
  await inWriteTransaction(async db => {
    const row = await db.getFirstAsync<AttachmentRecord>('SELECT * FROM attachments WHERE business_id=? AND id=?', businessId,id);
    if (!row) throw new Error('Attachment does not belong to this business.');
    await db.runAsync('UPDATE attachments SET archived_at=? WHERE business_id=? AND id=?',new Date().toISOString(),businessId,id);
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
