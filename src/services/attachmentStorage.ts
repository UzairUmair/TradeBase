import { Directory, File, Paths } from 'expo-file-system';
import { assertStorageKey, MAX_ATTACHMENT_BYTES } from './attachmentValidation';
import { newUuid } from '@/database/ids';

function location(key: string): File {
  assertStorageKey(key);
  const directory = new Directory(Paths.document, 'tradebase-attachments');
  directory.create({ intermediates: true, idempotent: true });
  return new File(directory, key);
}
export async function attachmentImageSource(key: string, _mimeType: string): Promise<{ uri: string; release: () => void }> {
  return { uri: location(key).uri,release: () => undefined };
}
export async function readAttachmentBytes(key: string): Promise<Uint8Array> {
  const file = location(key);
  if (!file.exists) throw new Error('An attachment file is missing.');
  if (file.size > MAX_ATTACHMENT_BYTES) throw new Error('Attachment exceeds the size limit.');
  return file.bytes();
}
/** Immutable content keys: never overwrite bytes referenced by a live or recovery DB. */
export async function storeAttachmentBytes(key: string, bytes: Uint8Array): Promise<void> {
  const file = location(key);
  if (!bytes.length || bytes.length > MAX_ATTACHMENT_BYTES) throw new Error('Invalid attachment size.');
  if (!file.exists) {
    const staging = new File(file.parentDirectory,`staging-${newUuid()}`);
    try {
      staging.create(); await staging.write(bytes);
      const saved = await staging.bytes();
      if (saved.length !== bytes.length || !saved.every((b,i) => b === bytes[i])) throw new Error('Attachment staging verification failed.');
      await staging.move(file);
    } finally { if (staging.exists && staging.uri !== file.uri) staging.delete(); }
  }
  const saved = await readAttachmentBytes(key);
  if (saved.length !== bytes.length || !saved.every((b,i) => b === bytes[i])) throw new Error('Attachment persistence verification failed.');
}
