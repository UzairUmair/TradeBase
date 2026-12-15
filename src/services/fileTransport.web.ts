import { assertAccountScope, requireAccountScope } from '@/database/client';

/** IndexedDB transaction completion precedes any workspace replacement. */
export async function retainRecoverySnapshot(bytes: Uint8Array): Promise<string> {
  const scope = requireAccountScope();
  const databaseName = `tradebase-recovery-${scope.storageKey}`;
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(databaseName, 1);
    request.onupgradeneeded = () => request.result.createObjectStore('snapshots', { autoIncrement: true });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(new Error('Recovery storage unavailable; restore stopped.'));
    request.onblocked = () => reject(new Error('Recovery storage blocked; close other app tabs.'));
  });
  try {
    assertAccountScope(scope);
    const location = await new Promise<string>((resolve, reject) => {
      const tx = db.transaction('snapshots', 'readwrite');
      const request = tx.objectStore('snapshots').add({ at: new Date().toISOString(), bytes: bytes.slice() });
      tx.oncomplete = () => resolve(`indexeddb:${databaseName}/snapshots/${request.result}`);
      tx.onerror = tx.onabort = () => reject(new Error('Recovery snapshot could not be saved; restore stopped.'));
    });
    assertAccountScope(scope);
    return location;
  } finally { db.close(); }
}

export async function loadLatestRecoverySnapshot(): Promise<{ name: string; bytes: Uint8Array } | null> {
  const scope = requireAccountScope();
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(`tradebase-recovery-${scope.storageKey}`, 1);
    request.onupgradeneeded = () => request.result.createObjectStore('snapshots', { autoIncrement: true });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(new Error('Recovery storage unavailable.'));
    request.onblocked = () => reject(new Error('Recovery storage blocked; close other app tabs.'));
  });
  try {
    assertAccountScope(scope);
    const result = await new Promise<{ name: string; bytes: Uint8Array } | null>((resolve, reject) => {
      const tx = db.transaction('snapshots', 'readonly');
      const request = tx.objectStore('snapshots').openCursor(null, 'prev');
      let result: { name: string; bytes: Uint8Array } | null = null;
      request.onsuccess = () => {
        const cursor = request.result;
        if (cursor) result = { name: `tradebase-recovery-${cursor.key}.tbworkspace`, bytes: cursor.value.bytes };
      };
      tx.oncomplete = () => resolve(result);
      tx.onerror = tx.onabort = () => reject(new Error('Recovery snapshot could not be loaded.'));
    });
    assertAccountScope(scope);
    return result;
  } finally { db.close(); }
}

export async function deliverFile(name: string, content: string | Uint8Array, mimeType: string): Promise<void> {
  const blob = new Blob([typeof content === 'string' ? content : content.slice().buffer as ArrayBuffer], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url; anchor.download = name; document.body.appendChild(anchor);
  anchor.click(); anchor.remove();
  // Keep the URL alive until the browser has consumed the download request.
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

export async function pickLocalFile(maxBytes: number, mimeTypes?: string[]): Promise<{ name: string; bytes: Uint8Array } | null> {
  return new Promise((resolve, reject) => {
    const input = document.createElement('input'); input.type = 'file';
    if (mimeTypes) input.accept = mimeTypes.join(',');
    input.oncancel = () => { input.remove(); resolve(null); };
    input.onchange = async () => {
      try {
        const file = input.files?.[0];
        if (!file) { resolve(null); return; }
        if (file.size > maxBytes) throw new Error('Selected file is too large.');
        resolve({ name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) });
      } catch (error) { reject(error); }
      finally { input.remove(); }
    };
    input.click();
  });
}
