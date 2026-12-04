import { CryptoDigestAlgorithm, digest } from 'expo-crypto';

export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
export const MAX_ATTACHMENT_COUNT = 1000;
export const MAX_ATTACHMENT_TOTAL_BYTES = 64 * 1024 * 1024;
export const ATTACHMENT_ENTITIES = { business: 'businesses', invoice: 'invoices', purchase: 'purchases', expense: 'expenses', payment: 'payments', catalog_item: 'catalog_items', customer: 'customers', supplier: 'suppliers' } as const;
export type AttachmentEntity = keyof typeof ATTACHMENT_ENTITIES;
export interface AttachmentRecord {
  id: string; business_id: string; entity_type: AttachmentEntity; entity_id: string;
  name: string; mime_type: string; size_bytes: number; sha256: string; storage_key: string;
  created_at: string; archived_at: string | null;
}
export function assertStorageKey(key: string): void {
  if (!/^[0-9a-f]{64}$/.test(key)) throw new Error('Invalid attachment storage key.');
}
export async function attachmentHash(bytes: Uint8Array): Promise<string> {
  const result = await digest(CryptoDigestAlgorithm.SHA256, bytes.slice().buffer);
  return Array.from(new Uint8Array(result), b => b.toString(16).padStart(2, '0')).join('');
}
export function attachmentType(bytes: Uint8Array): { mime: string; extension: string } {
  if (!bytes.length || bytes.length > MAX_ATTACHMENT_BYTES) throw new Error('Attachments must be between 1 byte and 10 MiB.');
  const starts = (...signature: number[]) => signature.every((b, i) => bytes[i] === b);
  if (starts(137,80,78,71,13,10,26,10)) return { mime: 'image/png', extension: 'png' };
  if (starts(255,216,255)) return { mime: 'image/jpeg', extension: 'jpg' };
  if (starts(82,73,70,70) && String.fromCharCode(...bytes.slice(8,12)) === 'WEBP') return { mime: 'image/webp', extension: 'webp' };
  if (starts(37,80,68,70,45)) return { mime: 'application/pdf', extension: 'pdf' };
  throw new Error('Only PNG, JPEG, WebP images and PDF files with matching signatures are supported.');
}
export function attachmentName(name: string, extension: string): string {
  if (!name || name.length > 180 || /[\x00-\x1f/\\]/.test(name) || name === '.' || name === '..') throw new Error('Invalid attachment filename.');
  const ext = name.split('.').at(-1)?.toLowerCase();
  if (!(extension === 'jpg' ? ['jpg','jpeg'] : [extension]).includes(ext ?? '')) throw new Error('Attachment extension does not match its file signature.');
  return name;
}
export async function verifyAttachment(row: AttachmentRecord, bytes: Uint8Array): Promise<void> {
  assertStorageKey(row.storage_key);
  const type = attachmentType(bytes);
  attachmentName(row.name, type.extension);
  if (!row.id || !row.business_id || !row.entity_id || !Object.hasOwn(ATTACHMENT_ENTITIES, row.entity_type) ||
      row.sha256 !== row.storage_key || row.size_bytes !== bytes.length || row.mime_type !== type.mime || await attachmentHash(bytes) !== row.sha256) throw new Error('Attachment metadata, size or hash does not match its bytes.');
}
