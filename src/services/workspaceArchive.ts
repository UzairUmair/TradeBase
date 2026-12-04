import { attachmentHash, assertStorageKey, MAX_ATTACHMENT_COUNT, MAX_ATTACHMENT_TOTAL_BYTES } from './attachmentValidation';

export const MAX_WORKSPACE_BACKUP_BYTES = 97 * 1024 * 1024;
const MAX_MANIFEST_BYTES = 256 * 1024;
const magic = [84,66,87,50]; // TBW2; no compression, paths or executable extraction instructions.
export interface ArchiveFile { key: string; bytes: Uint8Array }
interface Manifest { version: 2; database: { size: number; sha256: string }; files: { key: string; size: number; sha256: string }[] }
export function isWorkspaceArchive(bytes: Uint8Array): boolean { return magic.every((b,i) => bytes[i] === b); }
export async function encodeWorkspaceArchive(database: Uint8Array, files: ArchiveFile[]): Promise<Uint8Array> {
  const manifest: Manifest = { version: 2, database: { size: database.length, sha256: await attachmentHash(database) }, files: [] };
  for (const file of files) manifest.files.push({ key: file.key, size: file.bytes.length, sha256: await attachmentHash(file.bytes) });
  const json = new TextEncoder().encode(JSON.stringify(manifest));
  const total = 8 + json.length + database.length + files.reduce((sum,f) => sum + f.bytes.length,0);
  if (json.length > MAX_MANIFEST_BYTES || total > MAX_WORKSPACE_BACKUP_BYTES) throw new Error('Workspace exceeds the portable backup limit.');
  const result = new Uint8Array(total); result.set(magic);
  new DataView(result.buffer).setUint32(4,json.length,false); result.set(json,8);
  let offset = 8 + json.length; result.set(database,offset); offset += database.length;
  for (const file of files) { result.set(file.bytes,offset); offset += file.bytes.length; }
  return result;
}
export async function decodeWorkspaceArchive(bytes: Uint8Array): Promise<{ database: Uint8Array; files: ArchiveFile[] }> {
  if (!isWorkspaceArchive(bytes) || bytes.length < 8 || bytes.length > MAX_WORKSPACE_BACKUP_BYTES) throw new Error('Unsupported workspace archive.');
  const length = new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength).getUint32(4,false);
  if (!length || length > MAX_MANIFEST_BYTES || length > bytes.length - 8) throw new Error('Invalid backup manifest size.');
  let manifest: Manifest;
  try { manifest = JSON.parse(new TextDecoder('utf-8',{ fatal: true }).decode(bytes.slice(8,8+length))); }
  catch { throw new Error('Invalid backup manifest JSON.'); }
  const validSize = (n: number, max: number) => Number.isSafeInteger(n) && n > 0 && n <= max;
  if (manifest?.version !== 2 || !manifest.database || !validSize(manifest.database.size,32*1024*1024) || !Array.isArray(manifest.files) || manifest.files.length > MAX_ATTACHMENT_COUNT) throw new Error('Invalid backup manifest.');
  let offset = 8 + length;
  const take = async (size: number, hash: string) => {
    assertStorageKey(hash);
    if (size > bytes.length-offset) throw new Error('Backup file bytes are missing.');
    const content = bytes.slice(offset,offset+size); offset += size;
    if (await attachmentHash(content) !== hash) throw new Error('Backup hash verification failed.');
    return content;
  };
  const database = await take(manifest.database.size,manifest.database.sha256);
  const files: ArchiveFile[] = []; const keys = new Set<string>(); let total = 0;
  for (const file of manifest.files) {
    if (!file || !validSize(file.size,10*1024*1024)) throw new Error('Invalid attachment manifest.');
    assertStorageKey(file.key);
    total += file.size;
    if (keys.has(file.key) || file.sha256 !== file.key || total > MAX_ATTACHMENT_TOTAL_BYTES) throw new Error('Duplicate or invalid attachment manifest.');
    keys.add(file.key); files.push({ key: file.key, bytes: await take(file.size,file.sha256) });
  }
  if (offset !== bytes.length) throw new Error('Unexpected trailing backup bytes.');
  return { database,files };
}
