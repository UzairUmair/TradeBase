import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import type { PilotDevice } from './pilotEligibility';
import { SyncFailure, type SyncScope } from './types';

export type PilotProofRpc = 'sync_pilot_enroll_device_proof_v1' | 'sync_pilot_begin_rebind_v1' | 'sync_pilot_finish_rebind_v1';
type Device = Pick<PilotDevice, 'businessId' | 'deviceId' | 'generation'>;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const hex32 = /^[0-9a-f]{64}$/;
const domain = 'tradebase-pilot-device-rebind-v1';
const options = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
const hex = (bytes: Uint8Array) => Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
let tail: Promise<unknown> = Promise.resolve();

async function sign(key: string, message: string) {
  // HMAC-SHA256 over the fixed protocol message using Expo's native digest.
  const inner = new Uint8Array(64 + message.length).fill(0x36, 0, 64);
  const outer = new Uint8Array(96).fill(0x5c, 0, 64);
  for (let i = 0; i < 32; i++) {
    const byte = Number.parseInt(key.slice(i * 2, i * 2 + 2), 16);
    inner[i] ^= byte;
    outer[i] ^= byte;
  }
  // The challenge parser permits ASCII only.
  for (let i = 0; i < message.length; i++) inner[i + 64] = message.charCodeAt(i);
  try {
    outer.set(new Uint8Array(await Crypto.digest(Crypto.CryptoDigestAlgorithm.SHA256, inner)), 64);
    return hex(new Uint8Array(await Crypto.digest(Crypto.CryptoDigestAlgorithm.SHA256, outer)));
  } finally { inner.fill(0); outer.fill(0); }
}

async function loadDeviceKey(scope: SyncScope, device: Device, enroll: boolean, check: () => void) {
  const { accountId, projectUrl } = scope;
  const { businessId, deviceId, generation } = device;
  if (Platform.OS === 'web' || !Number.isSafeInteger(generation) || generation < 1 || ![accountId, businessId, deviceId].every(id => uuid.test(id))) {
    throw new SyncFailure('authorization');
  }
  const storageId = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256,
    JSON.stringify([projectUrl, accountId, businessId, deviceId, generation]));
  check();
  const storageKey = `tradebase.pilot-proof.v1.${storageId}`;
  let key = await SecureStore.getItemAsync(storageKey, options);
  check();
  if (enroll && key === null) {
    key = hex(await Crypto.getRandomBytesAsync(32));
    check();
    // Keep the same key if the server accepts enrollment and its response is lost.
    await SecureStore.setItemAsync(storageKey, key, options);
    check();
  }
  if (!key || !hex32.test(key)) throw new SyncFailure('authorization');
  return key;
}

/** Store possession before any request that can commit a billing transfer. */
export function prepareBillingDeviceKey(scope: SyncScope, device: Device, check: () => void) {
  const result = tail.then(() => {
    check();
    return loadDeviceKey(scope, device, true, check);
  });
  tail = result.catch(() => undefined);
  return result;
}

export function createPilotDeviceProof(
  scope: SyncScope,
  request: (rpc: PilotProofRpc, args: Record<string, unknown>, signal: AbortSignal) => Promise<unknown>,
  assertCurrent: () => void,
) {
  return (device: Device, enroll: boolean, signal: AbortSignal) => {
    const check = () => {
      assertCurrent();
      if (signal.aborted) throw new SyncFailure('network');
    };
    const result = tail.then(async () => {
      check();
      const { accountId } = scope;
      const { businessId, deviceId, generation } = device;
      const key = await loadDeviceKey(scope, device, enroll, check);
      const args = { p_business_id: businessId, p_device_id: deviceId, p_device_generation: generation };
      const reply = (value: unknown) => {
        check();
        const row = value as Record<string, unknown> | null;
        if (!row || row.schemaVersion !== 1 || row.accountId !== accountId || row.businessId !== businessId ||
          row.deviceId !== deviceId || row.generation !== String(generation) || typeof row.bound !== 'boolean') {
          throw new SyncFailure('integrity');
        }
        return row;
      };
      const begin = reply(enroll
        ? await request('sync_pilot_enroll_device_proof_v1', { ...args, p_key_hex: key }, signal)
        : await request('sync_pilot_begin_rebind_v1', args, signal));
      if (begin.bound) return;
      const { challengeId, message, expiresAtMs } = begin;
      const now = Date.now();
      if (enroll || typeof challengeId !== 'string' || !uuid.test(challengeId) || typeof message !== 'string' ||
        message.length > 450 || typeof expiresAtMs !== 'number' || !Number.isSafeInteger(expiresAtMs) ||
        expiresAtMs <= now || expiresAtMs > now + 95_000) throw new SyncFailure('integrity');
      const parts = message.split(':');
      const [tag, owner, subjectHash, business, installation, deviceGeneration, previous, next, challenge, nonce, expiry] = parts;
      if (parts.length !== 11 || tag !== domain || owner !== accountId || !hex32.test(subjectHash) || business !== businessId ||
        installation !== deviceId || deviceGeneration !== String(generation) || !uuid.test(previous) || !uuid.test(next) ||
        previous === next || challenge !== challengeId || !hex32.test(nonce) || expiry !== String(expiresAtMs)) {
        throw new SyncFailure('integrity');
      }
      const proof = await sign(key, message);
      check();
      if (!reply(await request('sync_pilot_finish_rebind_v1', { ...args, p_challenge_id: challengeId, p_proof_hex: proof }, signal)).bound) {
        throw new SyncFailure('authorization');
      }
    });
    tail = result.catch(() => undefined);
    return result;
  };
}
