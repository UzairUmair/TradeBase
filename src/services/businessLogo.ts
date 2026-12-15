import { inReadTransaction, type Database } from '@/database/client';
import { newUuid } from '@/database/ids';
import { assertBusinessWritable } from '@/repositories/operationRepository';
import { fitsAttachmentQuota } from '@/sync/attachments';
import { assertAccountAccess, captureAccountAccess } from './accountAccessEpoch';
import { attachmentHash, attachmentType, verifyAttachment, type AttachmentRecord } from './attachmentValidation';
import { readAttachmentBytes, storeAttachmentBytes } from './attachmentStorage';
import { BUSINESS_LOGO_SETTING, MAX_BUSINESS_LOGO_BYTES, validateOptimizedBusinessLogo } from './businessLogoPolicy';
import { encodeBase64 } from './businessLogoBase64';

export async function writeBusinessLogo(tx: Database, businessId: string, bytes: Uint8Array | null): Promise<string | null> {
  await assertBusinessWritable(tx, businessId);
  const now = new Date().toISOString();
  const previous = await tx.getFirstAsync<{ value_json: string }>(
    'SELECT value_json FROM business_settings WHERE business_id=? AND key=?', businessId, BUSINESS_LOGO_SETTING,
  );
  let next: string | null = null;
  if (bytes) {
    validateOptimizedBusinessLogo(bytes);
    const { mime, extension } = attachmentType(bytes);
    const hash = await attachmentHash(bytes);
    if (previous) {
      const row = await tx.getFirstAsync<{ id: string; sha256: string }>(
        'SELECT id,sha256 FROM attachments WHERE business_id=? AND id=json_extract(?, \'$\') AND archived_at IS NULL',
        businessId, previous.value_json,
      );
      if (row?.sha256 === hash) {
        await storeAttachmentBytes(hash, bytes);
        return row.id;
      }
    }
    next = newUuid();
    if (!await fitsAttachmentQuota(tx, next, hash, bytes.length)) throw new Error('Workspace attachment limit reached.');
    await storeAttachmentBytes(hash, bytes);
    await tx.runAsync(`INSERT INTO attachments(id,business_id,entity_type,entity_id,name,mime_type,size_bytes,sha256,storage_key,created_at)
      VALUES(?,?,'business',?,?,?,?,?,?,?)`, next, businessId, businessId, `business-logo.${extension}`, mime, bytes.length, hash, hash, now);
  }
  if (previous) await tx.runAsync(
    'UPDATE attachments SET archived_at=? WHERE business_id=? AND id=json_extract(?, \'$\')',
    now, businessId, previous.value_json,
  );
  // A null setting explicitly hides a legacy URI without altering its historical value.
  await tx.runAsync(`INSERT INTO business_settings(business_id,key,value_json,updated_at) VALUES(?,?,?,?)
    ON CONFLICT(business_id,key) DO UPDATE SET value_json=excluded.value_json,updated_at=excluded.updated_at`,
    businessId, BUSINESS_LOGO_SETTING, JSON.stringify(next), now);
  return next;
}

export async function readBusinessLogoDataUri(businessId: string, attachmentId: string): Promise<string | null> {
  const epoch = captureAccountAccess();
  const row = await inReadTransaction(db => db.getFirstAsync<AttachmentRecord>(
    `SELECT a.* FROM attachments a JOIN business_settings s ON s.business_id=a.business_id AND s.key=?
      AND json_extract(s.value_json, '$')=a.id
      WHERE a.business_id=? AND a.id=? AND a.entity_type='business' AND a.entity_id=a.business_id AND a.archived_at IS NULL`,
    BUSINESS_LOGO_SETTING, businessId, attachmentId,
  ));
  assertAccountAccess(epoch);
  if (!row || row.size_bytes > MAX_BUSINESS_LOGO_BYTES) return null;
  const bytes = await readAttachmentBytes(row.storage_key);
  await verifyAttachment(row, bytes);
  validateOptimizedBusinessLogo(bytes);
  assertAccountAccess(epoch);
  return `data:${row.mime_type};base64,${encodeBase64(bytes)}`;
}
