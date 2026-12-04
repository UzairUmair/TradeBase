import { AESEncryptionKey, AESKeySize, AESSealedData, aesDecryptAsync, aesEncryptAsync } from 'expo-crypto';
import { MAX_WORKSPACE_BACKUP_BYTES } from './workspaceArchive';

// Exact ASCII header is authenticated as AAD. Payload: 12-byte IV, ciphertext,
// 16-byte GCM tag. Changing any version/algorithm/scope field rejects the file.
const LEGACY_HEADER = 'TradeBase backup\n{"version":1,"algorithm":"AES-256-GCM","scope":"entire-workspace","externalAttachments":"excluded"}\n';
const HEADER = 'TradeBase backup\n{"version":2,"algorithm":"AES-256-GCM","scope":"entire-workspace","externalAttachments":"included"}\n';
const headerBytes = Uint8Array.from(HEADER, c => c.charCodeAt(0));
export const MAX_PORTABLE_BACKUP_BYTES = MAX_WORKSPACE_BACKUP_BYTES + headerBytes.length + 28;
export const BACKUP_CONTENTS = 'All businesses, transactions, preferences and managed attachments (including archived attachments). Files added through attachment management are included. Existing external logo/image URI references are not imported automatically.';

export function validateBackupFilename(name: string): 'encrypted' | 'unencrypted' {
  if (/\.tbbackup$/i.test(name)) return 'encrypted';
  if (/\.(tbworkspace|db|sqlite|sqlite3)$/i.test(name)) return 'unencrypted';
  throw new Error('Choose a .tbbackup encrypted backup, .tbworkspace archive, or a .db, .sqlite or .sqlite3 legacy database.');
}

/** Returned only to the caller for display; never persisted or included in exports. */
export async function generateRecoveryKey(): Promise<string> {
  const key = await AESEncryptionKey.generate(AESKeySize.AES256);
  return (await key.encoded('hex')).toUpperCase().match(/.{8}/g)!.join('-');
}

function normalizedKey(value: string): string {
  const key = value.replace(/[\s-]/g, '');
  if (!/^[a-fA-F0-9]{64}$/.test(key)) throw new Error('Enter the complete 64-digit recovery key.');
  return key;
}

export async function encryptBackup(bytes: Uint8Array, recoveryKey: string): Promise<Uint8Array> {
  if (bytes.length < 100 || bytes.length > MAX_WORKSPACE_BACKUP_BYTES) throw new Error('Backup exceeds the supported size.');
  const key = await AESEncryptionKey.import(normalizedKey(recoveryKey), 'hex');
  const sealed = await aesEncryptAsync(bytes, key, { additionalData: headerBytes, nonce: { length: 12 }, tagLength: 16 });
  const combined = await sealed.combined('bytes');
  const result = new Uint8Array(headerBytes.length + combined.length);
  result.set(headerBytes); result.set(combined, headerBytes.length);
  return result;
}

export async function decryptBackup(bytes: Uint8Array, recoveryKey: string): Promise<Uint8Array> {
  const legacy = Uint8Array.from(LEGACY_HEADER,c => c.charCodeAt(0));
  const aad = [headerBytes,legacy].find(header => header.every((byte,index) => bytes[index] === byte));
  if (!aad || bytes.length < aad.length + 128 || bytes.length > MAX_PORTABLE_BACKUP_BYTES) throw new Error('Unsupported or damaged encrypted backup envelope.');
  const key = await AESEncryptionKey.import(normalizedKey(recoveryKey), 'hex');
  try {
    return await aesDecryptAsync(AESSealedData.fromCombined(bytes.slice(aad.length), { ivLength: 12, tagLength: 16 }), key, { additionalData: aad, output: 'bytes' });
  } catch {
    throw new Error('Backup authentication failed. The recovery key is incorrect or the file has been changed.');
  }
}
