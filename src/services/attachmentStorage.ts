import { Directory, File, Paths } from 'expo-file-system';
import { assertStorageKey, MAX_ATTACHMENT_BYTES } from './attachmentValidation';
import { newUuid } from '@/database/ids';
import { assertAccountScope, requireAccountScope } from '@/database/client';

function location(key: string, scope: ReturnType<typeof requireAccountScope>): File {
  assertStorageKey(key);
  assertAccountScope(scope);
  const directory = new Directory(Paths.document, 'tradebase-accounts', scope.storageKey, 'attachments');
  directory.create({ intermediates: true, idempotent: true });
  return new File(directory, key);
}
export async function attachmentImageSource(key: string, _mimeType: string): Promise<{ uri: string; release: () => void }> {
  return { uri: location(key, requireAccountScope()).uri,release: () => undefined };
}
export async function readAttachmentBytes(key: string): Promise<Uint8Array> {
  const scope = requireAccountScope();
  const file = location(key, scope);
  if (!file.exists) throw new Error('An attachment file is missing.');
  if (file.size > MAX_ATTACHMENT_BYTES) throw new Error('Attachment exceeds the size limit.');
  const bytes = await file.bytes();
  assertAccountScope(scope);
  return bytes;
}
/** Immutable content keys: never overwrite bytes referenced by a live or recovery DB. */
export async function storeAttachmentBytes(key: string, bytes: Uint8Array): Promise<void> {
  const scope = requireAccountScope();
  const file = location(key, scope);
  if (!bytes.length || bytes.length > MAX_ATTACHMENT_BYTES) throw new Error('Invalid attachment size.');
  if (!file.exists) {
    const staging = new File(file.parentDirectory,`staging-${newUuid()}`);
    try {
      staging.create(); await staging.write(bytes);
      const saved = await staging.bytes();
      if (saved.length !== bytes.length || !saved.every((b,i) => b === bytes[i])) throw new Error('Attachment staging verification failed.');
      assertAccountScope(scope);
      await staging.move(file);
    } finally { if (staging.exists && staging.uri !== file.uri) staging.delete(); }
  }
  const saved = await file.bytes();
  assertAccountScope(scope);
  if (saved.length !== bytes.length || !saved.every((b,i) => b === bytes[i])) throw new Error('Attachment persistence verification failed.');
}
