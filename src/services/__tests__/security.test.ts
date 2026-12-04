import { beforeEach, expect, jest, test } from '@jest/globals';
import * as SecureStore from 'expo-secure-store';
import * as LocalAuthentication from 'expo-local-authentication';
import { configureLocalLock, disableLocalLock, loadSecurityConfig, unlockWithBiometrics, unlockWithPin } from '../securityService';

jest.mock('expo-secure-store', () => {
  const values = new Map<string, string>();
  return { WHEN_UNLOCKED_THIS_DEVICE_ONLY: 1, getItemAsync: jest.fn(async (key: string) => values.get(key) ?? null), setItemAsync: jest.fn(async (key: string, value: string) => { values.set(key, value); }), deleteItemAsync: jest.fn(async (key: string) => { values.delete(key); }) };
});
jest.mock('expo-crypto', () => {
  const crypto = jest.requireActual<{ randomBytes: (length: number) => Uint8Array; createHash: (algorithm: string) => { update: (text: string) => { digest: (encoding: string) => string } } }>('node:crypto');
  return { CryptoDigestAlgorithm: { SHA256: 'sha256' }, getRandomBytesAsync: async (length: number) => crypto.randomBytes(length), digestStringAsync: async (_algorithm: string, text: string) => crypto.createHash('sha256').update(text).digest('hex') };
});
jest.mock('expo-local-authentication', () => ({ hasHardwareAsync: jest.fn(async () => true), isEnrolledAsync: jest.fn(async () => true), authenticateAsync: jest.fn(async () => ({ success: true })) }));

beforeEach(async () => { jest.restoreAllMocks(); await SecureStore.deleteItemAsync('tradebase.local-lock.v1'); });

test('PIN hash is stored securely, changes require current PIN and disabling verifies it', async () => {
  const settings = { currentPin: '', newPin: '846291', biometricEnabled: false, autoLockMinutes: 5 };
  await configureLocalLock(settings);
  const raw = (await SecureStore.getItemAsync('tradebase.local-lock.v1'))!;
  expect(raw).not.toContain('846291');
  expect(JSON.parse(raw).digest).toMatch(/^[a-f0-9]{64}$/);
  expect(await loadSecurityConfig()).toEqual({ biometricEnabled: false, autoLockMinutes: 5 });
  await expect(unlockWithPin('111111')).rejects.toThrow('Incorrect');
  await unlockWithPin('846291');
  await expect(configureLocalLock({ ...settings, currentPin: '111111', newPin: '123456' })).rejects.toThrow('Incorrect');
  await configureLocalLock({ ...settings, currentPin: '846291', newPin: '123456' });
  await expect(unlockWithPin('846291')).rejects.toThrow('Incorrect');
  await expect(disableLocalLock('111111')).rejects.toThrow('Incorrect');
  await disableLocalLock('123456');
  expect(await loadSecurityConfig()).toBeNull();
});

test('attempt throttling survives reading configuration and blocks even the correct PIN temporarily', async () => {
  let now = 1_800_000_000_000;
  jest.spyOn(Date, 'now').mockImplementation(() => now);
  await configureLocalLock({ currentPin: '', newPin: '123456', biometricEnabled: false, autoLockMinutes: 1 });
  for (let i = 0; i < 5; i++) await expect(unlockWithPin('000000')).rejects.toThrow('Incorrect');
  await loadSecurityConfig();
  await expect(unlockWithPin('123456')).rejects.toThrow('Try again');
  now += 30001;
  await unlockWithPin('123456');
  expect(JSON.parse((await SecureStore.getItemAsync('tradebase.local-lock.v1'))!).failures).toBe(0);
});

test('biometric unlock checks enrollment and success rather than a preference alone', async () => {
  await configureLocalLock({ currentPin: '', newPin: '123456', biometricEnabled: false, autoLockMinutes: 15 });
  await expect(unlockWithBiometrics()).rejects.toThrow('not enabled');
  jest.mocked(LocalAuthentication.isEnrolledAsync).mockResolvedValueOnce(false);
  await expect(configureLocalLock({ currentPin: '123456', biometricEnabled: true, autoLockMinutes: 15 })).rejects.toThrow('Enroll');
  await configureLocalLock({ currentPin: '123456', biometricEnabled: true, autoLockMinutes: 15 });
  await unlockWithBiometrics();
  expect(LocalAuthentication.authenticateAsync).toHaveBeenCalledWith(expect.objectContaining({ disableDeviceFallback: true, biometricsSecurityLevel: 'strong' }));
  jest.mocked(LocalAuthentication.authenticateAsync).mockResolvedValueOnce({ success: false, error: 'user_cancel' });
  await expect(unlockWithBiometrics()).rejects.toThrow('did not succeed');
});

test('unreadable credential records fail closed and never silently disable the lock', async () => {
  await SecureStore.setItemAsync('tradebase.local-lock.v1', '{"version":1}');
  await expect(loadSecurityConfig()).rejects.toThrow('could not be read');
});
