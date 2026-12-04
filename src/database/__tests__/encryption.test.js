import { beforeAll, expect, jest, test } from '@jest/globals';
import { Buffer } from 'node:buffer';

// Exercise the installed Expo AES wrapper and its real WebCrypto implementation.
// Only replace platform module registration; no encryption algorithm is mocked.
jest.mock('expo', () => ({ NativeModule: class {}, registerWebModule: Module => new Module(), CodedError: Error }));
jest.mock('../../../node_modules/expo-crypto/src/aes/ExpoCryptoAES', () => jest.requireActual('../../../node_modules/expo-crypto/src/aes/ExpoCryptoAES.web'));
jest.mock('expo-crypto', () => jest.requireActual('../../../node_modules/expo-crypto/src/aes'));
jest.mock('@/services/backupService', () => ({ MAX_BACKUP_BYTES: 32 * 1024 * 1024 }));

const { generateRecoveryKey, encryptBackup, decryptBackup, validateBackupFilename, MAX_PORTABLE_BACKUP_BYTES } = require('@/services/encryptedBackupService');
beforeAll(() => { Object.defineProperty(globalThis, 'crypto', { value: require('node:crypto').webcrypto, configurable: true }); });

test('portable encrypted backup round trips binary bytes with a generated 256-bit recovery key', async () => {
  const key = await generateRecoveryKey();
  expect(key).toMatch(/^[A-F0-9]{8}(-[A-F0-9]{8}){7}$/);
  const bytes = new Uint8Array(1024).map((_, i) => i % 256);
  const encrypted = await encryptBackup(bytes, key);
  expect(await decryptBackup(encrypted, key.toLowerCase().replace(/-/g, ' '))).toEqual(bytes);
  expect(Buffer.from(encrypted).includes(Buffer.from(key))).toBe(false);
  expect(await encryptBackup(bytes, key)).not.toEqual(encrypted);
  // Verify the wire format independently of Expo's parser/decrypt implementation.
  const offset = encrypted.length - bytes.length - 28;
  const { createDecipheriv } = require('node:crypto');
  const decipher = createDecipheriv('aes-256-gcm', Buffer.from(key.replace(/-/g, ''), 'hex'), encrypted.slice(offset, offset + 12));
  decipher.setAAD(encrypted.slice(0, offset));
  decipher.setAuthTag(encrypted.slice(-16));
  expect(new Uint8Array(Buffer.concat([decipher.update(encrypted.slice(offset + 12, -16)), decipher.final()]))).toEqual(bytes);
});

test('wrong keys and tampering of IV, ciphertext, tag, version and metadata fail closed', async () => {
  const key = await generateRecoveryKey();
  const encrypted = await encryptBackup(new Uint8Array(256), key);
  await expect(decryptBackup(encrypted, await generateRecoveryKey())).rejects.toThrow('authentication failed');
  const payloadOffset = encrypted.length - 256 - 28;
  for (const index of [0, 30, 90, payloadOffset, payloadOffset + 12, encrypted.length - 1]) {
    const changed = encrypted.slice(); changed[index] ^= 1;
    await expect(decryptBackup(changed, key)).rejects.toThrow();
  }
  await expect(decryptBackup(encrypted.slice(0, -1), key)).rejects.toThrow();
  await expect(decryptBackup(new Uint8Array(MAX_PORTABLE_BACKUP_BYTES + 1), key)).rejects.toThrow('envelope');
  await expect(decryptBackup(encrypted, 'password')).rejects.toThrow('64-digit');
});

test('backup extensions are exact and case insensitive', () => {
  expect(validateBackupFilename('workspace.TBBACKUP')).toBe('encrypted');
  expect(validateBackupFilename('workspace.sqlite3')).toBe('unencrypted');
  for (const name of ['backup.db.exe', 'backup.json', 'tbbackup', 'backup.db ']) expect(() => validateBackupFilename(name)).toThrow();
});
