import { Directory, File, Paths } from 'expo-file-system';
import * as DocumentPicker from 'expo-document-picker';
import * as Sharing from 'expo-sharing';
import { newUuid } from '@/database/ids';
import { assertAccountScope, requireAccountScope } from '@/database/client';

function recoveryDirectory(scope: ReturnType<typeof requireAccountScope>): Directory {
  const directory = new Directory(Paths.document, 'tradebase-accounts', scope.storageKey, 'recovery');
  directory.create({ intermediates: true, idempotent: true });
  return directory;
}

/** Separate app-private file, never overwritten by workspace replacement. */
export async function retainRecoverySnapshot(bytes: Uint8Array): Promise<string> {
  const scope = requireAccountScope();
  const file = new File(recoveryDirectory(scope), `tradebase-recovery-${newUuid()}.tbworkspace`);
  file.create();
  await file.write(bytes);
  const saved = await file.bytes();
  assertAccountScope(scope);
  if (saved.length !== bytes.length || !saved.every((byte, index) => byte === bytes[index])) throw new Error('Recovery snapshot could not be verified; restore stopped.');
  return file.uri;
}

export async function loadLatestRecoverySnapshot(): Promise<{ name: string; bytes: Uint8Array } | null> {
  const scope = requireAccountScope();
  const files = recoveryDirectory(scope).list().filter((entry): entry is File => entry instanceof File && /^tradebase-recovery-.*\.(db|tbworkspace)$/.test(entry.name));
  files.sort((a, b) => (b.creationTime ?? 0) - (a.creationTime ?? 0));
  const file = files[0];
  const result = file ? { name: file.name, bytes: await file.bytes() } : null;
  assertAccountScope(scope);
  return result;
}

export async function deliverFile(name: string, content: string | Uint8Array, mimeType: string): Promise<void> {
  if (!await Sharing.isAvailableAsync()) throw new Error('File sharing is unavailable on this device.');
  const file = new File(Paths.cache, `${newUuid()}-${name.replace(/[^a-zA-Z0-9._-]/g, '_')}`);
  try {
    await file.write(content);
    await Sharing.shareAsync(file.uri, { mimeType, dialogTitle: 'Save or share TradeBase file' });
  } finally { if (file.exists) file.delete(); }
}

export async function pickLocalFile(maxBytes: number, mimeTypes?: string[]): Promise<{ name: string; bytes: Uint8Array } | null> {
  const result = await DocumentPicker.getDocumentAsync({ copyToCacheDirectory: true, multiple: false, ...(mimeTypes ? { type: mimeTypes } : {}) });
  if (result.canceled) return null;
  const asset = result.assets[0];
  const file = new File(asset.uri);
  try {
    if (file.size > maxBytes) throw new Error('Selected file is too large.');
    const bytes = await file.bytes();
    if (bytes.length > maxBytes) throw new Error('Selected file is too large.');
    return { name: asset.name, bytes };
  } finally { if (file.exists) file.delete(); }
}
