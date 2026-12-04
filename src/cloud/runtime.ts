import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { cloudConfig } from './config';
import { CloudAuthClient } from './client';
import { memoryStorage, nativeCredentialStorage } from './storage';

export const cloudAuth = new CloudAuthClient(cloudConfig, Platform.OS === 'web' ? memoryStorage() : nativeCredentialStorage({
  getItemAsync: (key) => SecureStore.getItemAsync(key),
  setItemAsync: (key, value) => SecureStore.setItemAsync(key, value, { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY }),
  deleteItemAsync: (key) => SecureStore.deleteItemAsync(key),
}));
