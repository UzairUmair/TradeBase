import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import * as WebBrowser from 'expo-web-browser';
import { fetch as streamingFetch } from 'expo/fetch';
import { oauthCallback, validateGoogleAuthorizeUrl } from './oauth';
import { cloudApiOrigin, cloudConfig } from './config';
import { CloudAuthClient, recoveryCallback } from './client';
import { memoryStorage, nativeCredentialStorage, type SecureStoreAdapter } from './storage';
import { CryptoDigestAlgorithm, CryptoEncoding, digestStringAsync, getRandomBytesAsync, randomUUID } from 'expo-crypto';
import { BusinessCreationService } from './businessCreation';
import { createBusinessCreationStorage } from './businessCreationStorage';
import { createFirebaseProvider } from './firebaseProvider';
import { forwardGoogleReturn, listenForGoogleReturn } from './googleBrowserReturn';

// Firebase is the only user-facing provider. Missing configuration fails closed
// instead of silently falling back to the historical Supabase login flow.
export const firebaseEnabled = true;
const firebaseReady = process.env.EXPO_PUBLIC_FIREBASE_PROJECT_ID === 'tradebase-5a52c' && !!process.env.EXPO_PUBLIC_FIREBASE_API_KEY;

// Enable only after the project's signup AND recovery templates deliver .Token.
// Default Supabase link-only emails cannot supply the code these forms require.
export const cloudEmailCodesEnabled = !firebaseEnabled && process.env.EXPO_PUBLIC_CLOUD_EMAIL_CODES_ENABLED === 'true';
export const cloudRecoveryCallback = recoveryCallback(
  process.env.EXPO_PUBLIC_CLOUD_RECOVERY_CALLBACK_URL,
  process.env.EXPO_PUBLIC_CLOUD_RECOVERY_CALLBACK_ALLOWLIST,
  typeof __DEV__ !== 'undefined' && __DEV__,
);
export const cloudOAuthCallback = oauthCallback(
  process.env.EXPO_PUBLIC_CLOUD_OAUTH_CALLBACK_URL,
  process.env.EXPO_PUBLIC_CLOUD_OAUTH_CALLBACK_ALLOWLIST,
  typeof __DEV__ !== 'undefined' && __DEV__,
);
const createProof = async () => {
  const verifier = Array.from(await getRandomBytesAsync(32), (byte) => byte.toString(16).padStart(2, '0')).join('');
  const digest = await digestStringAsync(CryptoDigestAlgorithm.SHA256, verifier, { encoding: CryptoEncoding.BASE64 });
  return { verifier, challenge: digest.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') };
};
// Same-origin messages work even when COOP severs the popup's window.opener.
export const completeGoogleBrowserSession = (completed?: (success: boolean) => void) => {
  if (Platform.OS === 'web') return forwardGoogleReturn(window.location.href, success => {
    completed?.(success);
    if (success) window.close();
  });
};

let pendingGoogleReturn: ReturnType<typeof listenForGoogleReturn> | undefined;
let googleWindow: Window | null = null;
export function prepareGoogleBrowser() {
  // The Firebase web SDK owns its popup; only the legacy provider needs one prepared.
  if (Platform.OS === 'web' && !firebaseAuth) googleWindow = window.open('about:blank', 'TradeBaseGoogle', 'popup,width=500,height=700');
}
export function cancelGoogleBrowserReturn() {
  pendingGoogleReturn?.cancel(); pendingGoogleReturn = undefined;
  try { googleWindow?.close(); } catch { /* COOP may have severed the handle. */ }
  googleWindow = null;
}

const secureCredentials: SecureStoreAdapter = {
  getItemAsync: (key) => SecureStore.getItemAsync(key),
  setItemAsync: (key, value) => SecureStore.setItemAsync(key, value, { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY }),
  deleteItemAsync: (key) => SecureStore.deleteItemAsync(key),
};
export const firebaseAuth = firebaseEnabled && firebaseReady && cloudConfig.enabled ? createFirebaseProvider({
  apiKey: process.env.EXPO_PUBLIC_FIREBASE_API_KEY!, projectId: 'tradebase-5a52c',
  authDomain: process.env.EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN ?? 'tradebase-5a52c.firebaseapp.com', appId: process.env.EXPO_PUBLIC_FIREBASE_APP_ID ?? '',
  supabaseUrl: cloudApiOrigin(cloudConfig), supabaseKey: cloudConfig.key,
  workerBackend: !!cloudConfig.workerUrl,
}, Platform.OS === 'web' ? memoryStorage() : nativeCredentialStorage(secureCredentials, 'tradebase.firebase.refresh.v1')) : undefined;
const selectedConfig = firebaseEnabled && !firebaseAuth ? { enabled: false as const, reason: 'Firebase authentication is not configured.' } : cloudConfig;
const selectedCallback = firebaseEnabled ? null : cloudOAuthCallback;
export const cloudAuth = new CloudAuthClient(selectedConfig, Platform.OS === 'web' ? memoryStorage() : nativeCredentialStorage(secureCredentials), (input, init) => fetch(input, init), !firebaseEnabled && cloudRecoveryCallback ? {
  callback: cloudRecoveryCallback,
  createProof,
} : undefined, selectedCallback ? {
  callback: selectedCallback,
  createProof,
  open: (url, callback) => WebBrowser.openAuthSessionAsync(url, callback),
} : undefined, firebaseAuth, (input, init) => streamingFetch(input, init));

// Validate every destination before using the synchronously prepared popup.
export async function openGoogleBrowser(url: string): Promise<boolean> {
  if (firebaseAuth) firebaseAuth.validateGoogleUrl(url);
  else {
    if (!cloudConfig.enabled || !cloudOAuthCallback) throw new Error('Google browser sign-in is not configured.');
    validateGoogleAuthorizeUrl(url, cloudConfig.url, cloudOAuthCallback);
  }
  if (Platform.OS === 'web' && firebaseAuth) {
    // A same-tab OAuth redirect preserves tab-scoped proof and avoids popup,
    // COOP, localhost/127.0.0.1 and cross-window return races entirely.
    window.location.assign(url);
    return true;
  }
  if (Platform.OS === 'web') {
    try { googleWindow = window.open(url, 'TradeBaseGoogle', 'popup,width=500,height=700'); return !!googleWindow; }
    catch { googleWindow = null; return false; }
  }
  try { await WebBrowser.openBrowserAsync(url); return true; } catch { return false; }
}

export async function beginGoogleBrowserSignIn() {
  if (Platform.OS !== 'web' && !firebaseAuth) throw new Error('Use native Google sign-in on this device.');
  if (Platform.OS === 'web') {
    if (!selectedCallback || new URL(selectedCallback).origin !== window.location.origin) throw new Error('Google must return to this app address.');
  }
  const url = await cloudAuth.beginGoogleSignIn();
  if (Platform.OS === 'web' && firebaseAuth) {
    window.location.assign(url);
    return { url, opened: true };
  }
  if (Platform.OS === 'web' && selectedCallback) {
    pendingGoogleReturn?.cancel();
    pendingGoogleReturn = listenForGoogleReturn(selectedCallback, new URL(url).searchParams.get('state'));
  }
  const opened = await openGoogleBrowser(url);
  return { url, opened, automaticReturn: pendingGoogleReturn };
}

// An unresolved request sent to the old backend must not be replayed as a
// fresh creation on the Worker. Keep both durable keys for reconciliation.
export const cloudBusinessCreation = new BusinessCreationService(cloudAuth,
  createBusinessCreationStorage(cloudConfig.enabled ? cloudConfig.workerUrl : undefined), randomUUID);
