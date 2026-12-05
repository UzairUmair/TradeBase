import { readAttachmentBytes } from '@/services/attachmentStorage';
import { assertStorageKey, MAX_ATTACHMENT_BYTES } from '@/services/attachmentValidation';
import type { TransferFiles } from './types';

async function transaction<T>(write: boolean, work: (store: IDBObjectStore, finish: (result: T) => void) => void): Promise<T> {
  const db = await new Promise<IDBDatabase>((resolve,reject) => {
    const request = indexedDB.open('tradebase-cloud-transfers',1);
    request.onupgradeneeded = () => request.result.createObjectStore('files');
    request.onsuccess = () => resolve(request.result);
    request.onerror = request.onblocked = () => reject(new Error('Transfer storage unavailable.'));
  });
  try {
    return await new Promise<T>((resolve,reject) => {
      const tx = db.transaction('files',write ? 'readwrite' : 'readonly'); let result: T;
      tx.oncomplete = () => resolve(result);
      tx.onerror = tx.onabort = () => reject(new Error('Transfer storage failed.'));
      work(tx.objectStore('files'), value => { result = value; });
    });
  } finally { db.close(); }
}
function validate(bytes: unknown): asserts bytes is Uint8Array {
  if (!(bytes instanceof Uint8Array) || bytes.length < 1 || bytes.length > MAX_ATTACHMENT_BYTES) throw new Error('Invalid transfer bytes.');
}
async function read(key: string, staged = false) {
  assertStorageKey(key);
  const bytes = await transaction<unknown>(false,(store,finish) => {
    const request = store.get(`${staged ? 'stage:' : 'active:'}${key}`); request.onsuccess = () => finish(request.result);
  });
  validate(bytes); return bytes;
}
export function createTransferFiles(readSource = readAttachmentBytes): TransferFiles {
  return {
    readSource,
    stage: async (key,bytes) => {
      assertStorageKey(key); validate(bytes);
      await transaction<void>(true,store => { store.put(bytes.slice(),`stage:${key}`); });
    },
    readStage: key => read(key,true),
    activate: async key => {
      assertStorageKey(key);
      await transaction<void>(true,store => {
        const staged = store.get(`stage:${key}`);
        staged.onsuccess = () => {
          const bytes: unknown = staged.result;
          try { validate(bytes); } catch { store.transaction.abort(); return; }
          const active = store.get(`active:${key}`);
          active.onsuccess = () => {
            const previous = active.result as Uint8Array | undefined;
            if (previous && (previous.length !== bytes.length || !previous.every((b,i) => b === bytes[i]))) { store.transaction.abort(); return; }
            if (!previous) store.add(bytes,`active:${key}`);
            store.delete(`stage:${key}`);
          };
        };
      });
    },
    discardStage: async key => { assertStorageKey(key); await transaction<void>(true,store => { store.delete(`stage:${key}`); }); },
    readActive: key => read(key),
  };
}
