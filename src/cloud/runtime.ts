import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { cloudConfig } from './config';
import { CloudAuthClient } from './client';
import { memoryStorage, nativeCredentialStorage } from './storage';
import { randomUUID } from 'expo-crypto';
import { BusinessCreationService } from './businessCreation';
import { businessCreationStorage } from './businessCreationStorage';

// Enable only after the project's signup AND recovery templates deliver .Token.
// Default Supabase link-only emails cannot supply the code these forms require.
export const cloudEmailCodesEnabled = process.env.EXPO_PUBLIC_CLOUD_EMAIL_CODES_ENABLED === 'true';

export const cloudAuth = new CloudAuthClient(cloudConfig, Platform.OS === 'web' ? memoryStorage() : nativeCredentialStorage({
  getItemAsync: (key) => SecureStore.getItemAsync(key),
  setItemAsync: (key, value) => SecureStore.setItemAsync(key, value, { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY }),
  deleteItemAsync: (key) => SecureStore.deleteItemAsync(key),
}));

export const cloudBusinessCreation = new BusinessCreationService(cloudAuth, businessCreationStorage, randomUUID);
