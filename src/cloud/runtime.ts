import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { cloudConfig } from './config';
import { CloudAuthClient, recoveryCallback } from './client';
import { memoryStorage, nativeCredentialStorage } from './storage';
import { CryptoDigestAlgorithm, CryptoEncoding, digestStringAsync, getRandomBytesAsync, randomUUID } from 'expo-crypto';
import { BusinessCreationService } from './businessCreation';
import { businessCreationStorage } from './businessCreationStorage';

// Enable only after the project's signup AND recovery templates deliver .Token.
// Default Supabase link-only emails cannot supply the code these forms require.
export const cloudEmailCodesEnabled = process.env.EXPO_PUBLIC_CLOUD_EMAIL_CODES_ENABLED === 'true';
export const cloudRecoveryCallback = recoveryCallback(
  process.env.EXPO_PUBLIC_CLOUD_RECOVERY_CALLBACK_URL,
  process.env.EXPO_PUBLIC_CLOUD_RECOVERY_CALLBACK_ALLOWLIST,
  typeof __DEV__ !== 'undefined' && __DEV__,
);

export const cloudAuth = new CloudAuthClient(cloudConfig, Platform.OS === 'web' ? memoryStorage() : nativeCredentialStorage({
  getItemAsync: (key) => SecureStore.getItemAsync(key),
  setItemAsync: (key, value) => SecureStore.setItemAsync(key, value, { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY }),
  deleteItemAsync: (key) => SecureStore.deleteItemAsync(key),
}), fetch, cloudRecoveryCallback ? {
  callback: cloudRecoveryCallback,
  createProof: async () => {
    // The async API uses native secure randomness, without the synchronous API's
    // documented development debugger fallback to Math.random.
    const verifier = Array.from(await getRandomBytesAsync(32), (byte) => byte.toString(16).padStart(2, '0')).join('');
    const digest = await digestStringAsync(CryptoDigestAlgorithm.SHA256, verifier, { encoding: CryptoEncoding.BASE64 });
    return { verifier, challenge: digest.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') };
  },
} : undefined);

export const cloudBusinessCreation = new BusinessCreationService(cloudAuth, businessCreationStorage, randomUUID);
