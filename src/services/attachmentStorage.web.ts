import { assertStorageKey, MAX_ATTACHMENT_BYTES } from './attachmentValidation';
import { assertAccountScope, requireAccountScope } from '@/database/client';

export async function attachmentImageSource(key: string, mimeType: string): Promise<{ uri: string; release: () => void }> {
  const scope = requireAccountScope();
  const bytes = await readAttachmentBytes(key);
  assertAccountScope(scope);
  const uri = URL.createObjectURL(new Blob([bytes.slice().buffer],{ type: mimeType }));
  return { uri,release: () => URL.revokeObjectURL(uri) };
}

async function open(scope: ReturnType<typeof requireAccountScope>): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(`tradebase-attachments-${scope.storageKey}`, 1);
    request.onupgradeneeded = () => request.result.createObjectStore('files');
    request.onsuccess = () => resolve(request.result);
    request.onerror = request.onblocked = () => reject(new Error('Persistent attachment storage is unavailable.'));
  });
}
export async function readAttachmentBytes(key: string): Promise<Uint8Array> {
  const scope = requireAccountScope();
  assertStorageKey(key); const db = await open(scope);
  try {
    assertAccountScope(scope);
    const bytes = await new Promise<Uint8Array>((resolve, reject) => {
      const tx = db.transaction('files', 'readonly');
      const request = tx.objectStore('files').get(key);
      tx.oncomplete = () => {
        const bytes = request.result;
        if (!(bytes instanceof Uint8Array) || !bytes.length || bytes.length > MAX_ATTACHMENT_BYTES) reject(new Error('An attachment file is missing or invalid.'));
        else resolve(bytes);
      };
      tx.onerror = tx.onabort = () => reject(new Error('Attachment could not be read.'));
    });
    assertAccountScope(scope);
    return bytes;
  } finally { db.close(); }
}
export async function storeAttachmentBytes(key: string, bytes: Uint8Array): Promise<void> {
  const scope = requireAccountScope();
  assertStorageKey(key);
  if (!bytes.length || bytes.length > MAX_ATTACHMENT_BYTES) throw new Error('Invalid attachment size.');
  const db = await open(scope);
  try {
    assertAccountScope(scope);
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('files', 'readwrite'); const store = tx.objectStore('files');
      const request = store.get(key);
      request.onsuccess = () => {
        const previous = request.result as Uint8Array | undefined;
        if (previous && (previous.length !== bytes.length || !previous.every((b,i) => b === bytes[i]))) { tx.abort(); return; }
        if (!previous) store.add(bytes.slice(), key);
      };
      tx.oncomplete = () => resolve();
      tx.onerror = tx.onabort = () => reject(new Error('Attachment could not be persisted.'));
    });
    assertAccountScope(scope);
  } finally { db.close(); }
}
