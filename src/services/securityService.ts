import * as SecureStore from 'expo-secure-store';
import * as Crypto from 'expo-crypto';
import * as LocalAuthentication from 'expo-local-authentication';
import { getAccountScope } from '@/database/client';
import { createAccountScope } from '@/database/accountScope';

export const LOCAL_LOCK_SUPPORTED = true;
export interface SecurityConfig { biometricEnabled: boolean; autoLockMinutes: number }
interface StoredLock extends SecurityConfig { version: 1; salt: string; digest: string; failures: number; blockedUntil: number }
export interface SecurityAccountIdentity { projectUrl: string; userId: string }
/** Explicit identity supports verified offline receipts before SQLite attachment. */
export async function accountSecurityKey(identity: SecurityAccountIdentity): Promise<string> {
  const scope = await createAccountScope(identity.projectUrl, identity.userId, 0, text => Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, text));
  return `tradebase.local-lock.account.v1.${scope.storageKey}`;
}
const options = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
let tail: Promise<unknown> = Promise.resolve();
function serial<T>(identity: SecurityAccountIdentity | undefined, work: (key: string) => Promise<T>): Promise<T> {
  const attached = getAccountScope();
  const owner = identity ?? attached;
  if (!owner) return Promise.reject(new Error('A verified account is required for local lock access.'));
  const captured = { projectUrl: owner.projectUrl, userId: owner.userId };
  const assertCurrent = () => {
    if (!identity && getAccountScope()?.generation !== attached?.generation) throw new Error('Account changed during local lock access.');
  };
  const result = tail.then(async () => { assertCurrent(); const key = await accountSecurityKey(captured); assertCurrent(); const value = await work(key); assertCurrent(); return value; });
  tail = result.catch(() => undefined); return result;
}
async function read(key: string): Promise<StoredLock | null> {
  const raw = await SecureStore.getItemAsync(key, options);
  if (!raw) return null;
  const value = JSON.parse(raw) as StoredLock;
  if (value.version !== 1 || !/^[a-f0-9]{64}$/.test(value.salt) || !/^[a-f0-9]{64}$/.test(value.digest) || ![1, 5, 15].includes(value.autoLockMinutes) || typeof value.biometricEnabled !== 'boolean' || !Number.isSafeInteger(value.failures) || value.failures < 0 || !Number.isSafeInteger(value.blockedUntil) || value.blockedUntil < 0) throw new Error('Local lock settings could not be read.');
  return value;
}
const write = (key: string, value: StoredLock) => SecureStore.setItemAsync(key, JSON.stringify(value), options);
const digest = (salt: string, pin: string) => Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, `${salt}:${pin}`);
function equal(a: string, b: string): boolean { let difference = a.length ^ b.length; for (let i = 0; i < Math.max(a.length, b.length); i++) difference |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0); return difference === 0; }
async function verify(key: string, value: StoredLock, pin: string): Promise<void> {
  if (value.blockedUntil > Date.now()) throw new Error(`Try again in ${Math.ceil((value.blockedUntil - Date.now()) / 1000)} seconds.`);
  if (!/^\d{6}$/.test(pin) || !equal(value.digest, await digest(value.salt, pin))) {
    const failures = value.failures + 1;
    await write(key, { ...value, failures, blockedUntil: failures >= 5 ? Date.now() + Math.min(3600000, 30000 * 2 ** Math.min(7, failures - 5)) : 0 });
    throw new Error('Incorrect PIN. Repeated failures temporarily block PIN attempts.');
  }
  await write(key, { ...value, failures: 0, blockedUntil: 0 });
}
export function loadSecurityConfig(identity?: SecurityAccountIdentity): Promise<SecurityConfig | null> {
  return serial(identity, async key => { const value = await read(key); return value ? { biometricEnabled: value.biometricEnabled, autoLockMinutes: value.autoLockMinutes } : null; });
}
export function unlockWithPin(pin: string, identity?: SecurityAccountIdentity): Promise<void> {
  return serial(identity, async key => { const value = await read(key); if (!value) throw new Error('Local lock is not configured.'); await verify(key, value, pin); });
}
export function configureLocalLock(input: SecurityConfig & { currentPin: string; newPin?: string }, identity?: SecurityAccountIdentity): Promise<SecurityConfig> {
  return serial(identity, async key => {
    const previous = await read(key);
    if (previous) await verify(key, previous, input.currentPin);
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
    await write(key, { ...value, biometricEnabled: input.biometricEnabled, autoLockMinutes: input.autoLockMinutes });
    return { biometricEnabled: input.biometricEnabled, autoLockMinutes: input.autoLockMinutes };
  });
}
export function disableLocalLock(currentPin: string, identity?: SecurityAccountIdentity): Promise<void> {
  return serial(identity, async key => { const value = await read(key); if (!value) return; await verify(key, value, currentPin); await SecureStore.deleteItemAsync(key, options); });
}
export function unlockWithBiometrics(identity?: SecurityAccountIdentity): Promise<void> {
  return serial(identity, async key => {
    const value = await read(key);
    if (!value?.biometricEnabled) throw new Error('Biometric unlock is not enabled.');
    const result = await LocalAuthentication.authenticateAsync({ promptMessage: 'Unlock TradeBase', disableDeviceFallback: true, biometricsSecurityLevel: 'strong' });
    if (!result.success) throw new Error('Biometric unlock did not succeed. Use your PIN or try again.');
  });
}
