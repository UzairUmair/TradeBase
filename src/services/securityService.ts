import * as SecureStore from 'expo-secure-store';
import * as Crypto from 'expo-crypto';
import * as LocalAuthentication from 'expo-local-authentication';

export const LOCAL_LOCK_SUPPORTED = true;
export interface SecurityConfig { biometricEnabled: boolean; autoLockMinutes: number }
interface StoredLock extends SecurityConfig { version: 1; salt: string; digest: string; failures: number; blockedUntil: number }
const KEY = 'tradebase.local-lock.v1';
const options = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
let tail: Promise<unknown> = Promise.resolve();
function serial<T>(work: () => Promise<T>): Promise<T> { const result = tail.then(work); tail = result.catch(() => undefined); return result; }
async function read(): Promise<StoredLock | null> {
  const raw = await SecureStore.getItemAsync(KEY, options);
  if (!raw) return null;
  const value = JSON.parse(raw) as StoredLock;
  if (value.version !== 1 || !/^[a-f0-9]{64}$/.test(value.salt) || !/^[a-f0-9]{64}$/.test(value.digest) || ![1, 5, 15].includes(value.autoLockMinutes) || typeof value.biometricEnabled !== 'boolean' || !Number.isSafeInteger(value.failures) || value.failures < 0 || !Number.isSafeInteger(value.blockedUntil) || value.blockedUntil < 0) throw new Error('Local lock settings could not be read.');
  return value;
}
const write = (value: StoredLock) => SecureStore.setItemAsync(KEY, JSON.stringify(value), options);
const digest = (salt: string, pin: string) => Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, `${salt}:${pin}`);
function equal(a: string, b: string): boolean { let difference = a.length ^ b.length; for (let i = 0; i < Math.max(a.length, b.length); i++) difference |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0); return difference === 0; }
async function verify(value: StoredLock, pin: string): Promise<void> {
  if (value.blockedUntil > Date.now()) throw new Error(`Try again in ${Math.ceil((value.blockedUntil - Date.now()) / 1000)} seconds.`);
  if (!/^\d{6}$/.test(pin) || !equal(value.digest, await digest(value.salt, pin))) {
    const failures = value.failures + 1;
    await write({ ...value, failures, blockedUntil: failures >= 5 ? Date.now() + Math.min(3600000, 30000 * 2 ** Math.min(7, failures - 5)) : 0 });
    throw new Error('Incorrect PIN. Repeated failures temporarily block PIN attempts.');
  }
  await write({ ...value, failures: 0, blockedUntil: 0 });
}
export function loadSecurityConfig(): Promise<SecurityConfig | null> {
  return serial(async () => { const value = await read(); return value ? { biometricEnabled: value.biometricEnabled, autoLockMinutes: value.autoLockMinutes } : null; });
}
export function unlockWithPin(pin: string): Promise<void> {
  return serial(async () => { const value = await read(); if (!value) throw new Error('Local lock is not configured.'); await verify(value, pin); });
}
export function configureLocalLock(input: SecurityConfig & { currentPin: string; newPin?: string }): Promise<SecurityConfig> {
  return serial(async () => {
    const previous = await read();
    if (previous) await verify(previous, input.currentPin);
    if (![1, 5, 15].includes(input.autoLockMinutes)) throw new Error('Choose a supported auto-lock interval.');
    if (input.biometricEnabled) {
      if (!await LocalAuthentication.hasHardwareAsync() || !await LocalAuthentication.isEnrolledAsync()) throw new Error('Enroll biometrics in device settings before enabling biometric unlock.');
      if (await LocalAuthentication.getEnrolledLevelAsync() !== LocalAuthentication.SecurityLevel.BIOMETRIC_STRONG) throw new Error('Enroll strong biometrics, such as a fingerprint or supported 3D face scan, before enabling biometric unlock.');
    }
    if (!previous && !input.newPin) throw new Error('Choose a six-digit PIN.');
    let value = previous;
    if (input.newPin) {
      if (!/^\d{6}$/.test(input.newPin)) throw new Error('Choose exactly six PIN digits.');
      const salt = Array.from(await Crypto.getRandomBytesAsync(32), b => b.toString(16).padStart(2, '0')).join('');
      value = { version: 1, salt, digest: await digest(salt, input.newPin), failures: 0, blockedUntil: 0, biometricEnabled: false, autoLockMinutes: 5 };
    }
    if (!value) throw new Error('Local lock is unavailable.');
    await write({ ...value, biometricEnabled: input.biometricEnabled, autoLockMinutes: input.autoLockMinutes });
    return { biometricEnabled: input.biometricEnabled, autoLockMinutes: input.autoLockMinutes };
  });
}
export function disableLocalLock(currentPin: string): Promise<void> {
  return serial(async () => { const value = await read(); if (!value) return; await verify(value, currentPin); await SecureStore.deleteItemAsync(KEY, options); });
}
export function unlockWithBiometrics(): Promise<void> {
  return serial(async () => {
    const value = await read();
    if (!value?.biometricEnabled) throw new Error('Biometric unlock is not enabled.');
    const result = await LocalAuthentication.authenticateAsync({ promptMessage: 'Unlock TradeBase', disableDeviceFallback: true, biometricsSecurityLevel: 'strong' });
    if (!result.success) throw new Error('Biometric unlock did not succeed. Use your PIN or try again.');
  });
}
