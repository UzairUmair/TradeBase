import { MAX_ATTACHMENT_BYTES } from '@/services/attachmentValidation';

export const BUCKET = 'tradebase-attachments-gateway';
export const ENTITY_TYPES = ['businesses', 'customers', 'suppliers', 'warehouses', 'catalog_items', 'financial_documents', 'payments'] as const;
export type EntityType = typeof ENTITY_TYPES[number];
export type TransferStatus = 'upload_pending' | 'uploading' | 'download_pending' | 'downloading' | 'client_verified' | 'failed' | 'archived';
export interface AttachmentMetadata {
  id: string; business_id: string; entity_type: EntityType; entity_id: string;
  actor_user_id: string; name: string; mime_type: string; size_bytes: number; expected_sha256: string;
}
export interface Transfer extends AttachmentMetadata {
  version: 1; project: string; transfer_actor_id: string; object_path: string; source_key: string | null;
  status: TransferStatus; direction: 'upload' | 'download'; attempts: number;
  failure: 'permission' | 'integrity' | 'transfer' | null; updated_at: string;
}
export interface TransferStore {
  get(id: string): Promise<Transfer | null>;
  put(row: Transfer): Promise<void>;
  list(): Promise<Transfer[]>;
}
/** A stable key identifies bytes, never a temporary URI. Stage is not available to consumers. */
export interface TransferFiles {
  readSource(key: string): Promise<Uint8Array>;
  stage(key: string, bytes: Uint8Array): Promise<void>;
  readStage(key: string): Promise<Uint8Array>;
  activate(key: string): Promise<void>;
  discardStage(key: string): Promise<void>;
  readActive(key: string): Promise<Uint8Array>;
}
/** Relative paths only; supplied by the one existing auth client. Must reject actor changes/opt-out. */
export interface AuthorizedRequest {
  (path: string, init: RequestInit, expectedActor: string): Promise<Response>;
  /** Local account revision/opt-in check, including cached reads without HTTP. */
  assertCurrent(): void;
}
export class TransferError extends Error {
  constructor(public code: 'permission' | 'integrity' | 'transfer') { super(`Attachment ${code === 'integrity' ? 'bytes or metadata do not match' : code === 'permission' ? 'access denied' : 'transfer failed; retry with the same ID'}.`); }
}
export function assertUuid(value: string): void {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value)) throw new TransferError('integrity');
}
export function objectPath(row: AttachmentMetadata): string {
  [row.id, row.business_id, row.entity_id, row.actor_user_id].forEach(assertUuid);
  if (!ENTITY_TYPES.includes(row.entity_type) || !/^[0-9a-f]{64}$/.test(row.expected_sha256) ||
      !Number.isInteger(row.size_bytes) || row.size_bytes < 1 || row.size_bytes > MAX_ATTACHMENT_BYTES ||
      !['image/png', 'image/jpeg', 'image/webp', 'application/pdf'].includes(row.mime_type) ||
      !row.name || row.name.length > 180 || /[\x00-\x1f/\\]/.test(row.name)) throw new TransferError('integrity');
  return `${row.business_id}/${row.entity_type}/${row.entity_id}/${row.id}`;
}
export function metadata(row: AttachmentMetadata): AttachmentMetadata {
  return { id: row.id, business_id: row.business_id, entity_type: row.entity_type, entity_id: row.entity_id,
    actor_user_id: row.actor_user_id, name: row.name, mime_type: row.mime_type, size_bytes: row.size_bytes, expected_sha256: row.expected_sha256 };
}
