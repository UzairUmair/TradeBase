import { attachmentHash, attachmentName, attachmentType, MAX_ATTACHMENT_BYTES } from '@/services/attachmentValidation';
import { BUCKET, metadata, objectPath, TransferError, type AttachmentMetadata, type AuthorizedRequest, type Transfer, type TransferFiles, type TransferStore } from './types';

// Serializes instances in this runtime, including restart/retry and archive races.
let tail: Promise<unknown> = Promise.resolve();
function exclusive<T>(work: () => Promise<T>): Promise<T> {
  const next = tail.then(work); tail = next.catch(() => undefined); return next;
}
export class AttachmentTransfers {
  constructor(private project: string, private actor: string, private store: TransferStore, private files: TransferFiles, private request: AuthorizedRequest) {}
  private check(row: Transfer) {
    this.request.assertCurrent();
    if (row.transfer_actor_id !== this.actor || (row.direction === 'upload' && row.actor_user_id !== this.actor) || row.project !== this.project || row.object_path !== objectPath(row)) throw new TransferError('permission');
  }
  private async save(row: Transfer) { this.check(row); row.updated_at = new Date().toISOString(); await this.store.put(row); return row; }
  private async bytes(row: AttachmentMetadata, bytes: Uint8Array) {
    try {
      const type = attachmentType(bytes); attachmentName(row.name, type.extension);
      if (bytes.length !== row.size_bytes || type.mime !== row.mime_type || await attachmentHash(bytes) !== row.expected_sha256) throw new Error();
    } catch { throw new TransferError('integrity'); }
  }
  /** Explicit enqueue only. No scanning or uploading of existing local attachments. */
  enqueue(input: AttachmentMetadata, sourceKey: string | null): Promise<Transfer> {
    return exclusive(async () => {
      const row: Transfer = { ...metadata(input), project: this.project, transfer_actor_id: this.actor, version: 1, object_path: objectPath(input), source_key: sourceKey,
        direction: sourceKey === null ? 'download' : 'upload', status: sourceKey === null ? 'download_pending' : 'upload_pending', attempts: 0, failure: null, updated_at: '' };
      this.check(row);
      const existing = await this.store.get(row.id);
      if (existing) {
        this.check(existing);
        if (JSON.stringify(metadata(existing)) !== JSON.stringify(metadata(row)) || existing.source_key !== sourceKey) throw new TransferError('integrity');
        return existing;
      }
      if (sourceKey !== null) await this.bytes(row, await this.files.readSource(sourceKey));
      return this.save(row);
    });
  }
  private async call(path: string, init: RequestInit): Promise<Response> {
    const response = await this.request(path, init, this.actor);
    if ([401,403].includes(response.status)) throw new TransferError('permission');
    return response;
  }
  private async download(row: Transfer): Promise<Uint8Array | null> {
    const response = await this.call('/functions/v1/download-private-attachment', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ business_id: row.business_id, attachment_id: row.id }),
    });
    if (response.status === 404) return null;
    if (!response.ok) throw new TransferError('transfer');
    const length = response.headers.get('content-length');
    if (length !== null && (!/^\d+$/.test(length) || Number(length) !== row.size_bytes || Number(length) > MAX_ATTACHMENT_BYTES)) throw new TransferError('integrity');
    if (response.headers.get('content-type')?.split(';')[0].trim() !== row.mime_type) throw new TransferError('integrity');
    // The gateway bounds bytes; independently verify actual length and hash here.
    const bytes = new Uint8Array(await response.arrayBuffer());
    await this.bytes(row, bytes); return bytes;
  }
  private async reserve(row: Transfer) {
    const response = await this.call('/rest/v1/attachment_metadata?on_conflict=business_id,id', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Prefer: 'resolution=ignore-duplicates,return=minimal' }, body: JSON.stringify(metadata(row)),
    });
    if (!response.ok) throw new TransferError('transfer');
    await this.checkRemote(row);
    const location = await this.call('/rest/v1/rpc/reserve_gateway_attachment', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ p_business_id: row.business_id, p_attachment_id: row.id }),
    });
    if (!location.ok) throw new TransferError('transfer');
    const result: unknown = await location.json();
    const uuid = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
    if (!Array.isArray(result) || result.length !== 1 || result[0]?.bucket_id !== BUCKET ||
        typeof result[0]?.object_path !== 'string' || !new RegExp(`^v1/${uuid}/${uuid}$`).test(result[0].object_path)) throw new TransferError('integrity');
    return result[0].object_path as string;
  }
  private async checkRemote(row: Transfer) {
    const read = await this.call(`/rest/v1/attachment_metadata?business_id=eq.${row.business_id}&id=eq.${row.id}&select=*`, { method: 'GET' });
    if (!read.ok) throw new TransferError('transfer');
    const saved: unknown = await read.json();
    if (!Array.isArray(saved) || saved.length !== 1 || !saved[0] || saved[0].status === 'archived' ||
        (row.direction === 'download' && saved[0].status !== 'client_verified') || JSON.stringify(metadata(saved[0])) !== JSON.stringify(metadata(row))) throw new TransferError('integrity');
  }
  run(id: string): Promise<Transfer> {
    return exclusive(async () => {
      const row = await this.store.get(id);
      if (!row) throw new TransferError('transfer');
      this.check(row);
      if (row.status === 'archived') return row;
      row.status = row.direction === 'upload' ? 'uploading' : 'downloading'; row.failure = null; row.attempts++;
      await this.save(row);
      try {
        const uploadPath = row.direction === 'upload' ? await this.reserve(row) : null;
        if (row.direction === 'download') await this.checkRemote(row);
        // Gateway reads reconcile uploads whose response was lost. Never overwrite collisions.
        let bytes = await this.download(row);
        if (!bytes && row.direction === 'upload' && row.source_key !== null) {
          const source = await this.files.readSource(row.source_key); await this.bytes(row, source);
          const response = await this.call(`/storage/v1/object/${BUCKET}/${uploadPath}`, {
            method: 'POST', headers: { 'Content-Type': row.mime_type, 'x-upsert': 'false' }, body: source.slice().buffer,
          });
          // Storage versions use 400 or 409 for duplicate objects. GET + hash is the authority.
          if (!response.ok && ![400,409].includes(response.status)) throw new TransferError('transfer');
          bytes = await this.download(row);
        }
        if (!bytes) throw new TransferError('transfer');
        const key = await this.localKey(row);
        await this.files.stage(key, bytes);
        await this.bytes(row, await this.files.readStage(key));
        if (row.direction === 'upload') {
          const final = await this.call('/rest/v1/rpc/finalize_attachment', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ p_business_id: row.business_id, p_attachment_id: row.id }) });
          if (!final.ok) throw new TransferError('transfer');
        }
        this.check(row);
        await this.files.activate(key);
        await this.bytes(row, await this.files.readActive(key));
        this.check(row);
        row.status = 'client_verified'; return await this.save(row);
      } catch (error) {
        row.status = 'failed'; row.failure = error instanceof TransferError ? error.code : 'transfer';
        await this.save(row);
        throw new TransferError(row.failure);
      } finally { await this.files.discardStage(await this.localKey(row)).catch(() => undefined); }
    });
  }
  /** Marks interrupted transfers pending without starting any network work. */
  recover(): Promise<Transfer[]> {
    return exclusive(async () => {
      const rows = await this.store.list();
      for (const row of rows) {
        this.check(row);
        if (row.status === 'uploading' || row.status === 'downloading') {
          await this.files.discardStage(await this.localKey(row));
          row.status = row.direction === 'upload' ? 'upload_pending' : 'download_pending'; await this.save(row);
        }
      }
      return rows;
    });
  }
  private async localKey(row: Transfer) {
    const encoded = encodeURIComponent(`${this.project}/${this.actor}/${row.object_path}/${row.expected_sha256}`);
    return attachmentHash(Uint8Array.from(encoded, character => character.charCodeAt(0)));
  }
  /** Only this method exposes available bytes; rechecks local integrity on every read. */
  read(id: string): Promise<Uint8Array> {
    return exclusive(async () => {
      const row = await this.store.get(id);
      if (!row) throw new TransferError('transfer'); this.check(row);
      if (row.status !== 'client_verified') throw new TransferError('transfer');
      const bytes = await this.files.readActive(await this.localKey(row)); await this.bytes(row, bytes); this.check(row); return bytes;
    });
  }
  archive(id: string): Promise<Transfer> {
    return exclusive(async () => {
      const row = await this.store.get(id); if (!row) throw new TransferError('transfer'); this.check(row);
      const response = await this.call('/rest/v1/rpc/archive_attachment', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ p_business_id: row.business_id, p_attachment_id: row.id }) });
      if (!response.ok) throw new TransferError('transfer');
      row.status = 'archived'; return this.save(row);
    });
  }
}
