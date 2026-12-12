import { requireOptionalNativeModule } from 'expo';
import { AuthFlowError, authDiagnostic } from './authDiagnostics';
import { FirebaseAuthProvider } from './firebase';
import type { FirebaseProviderConfig } from './firebaseProvider';
import type { CredentialStorage } from './storage';

type CredentialManager = {
  getIdToken(webClientId: string): Promise<string>;
  clearCredentialState(): Promise<void>;
};

const googleModule = () => requireOptionalNativeModule<CredentialManager>('TradeBaseGoogleCredential');

async function getGoogleIdToken(): Promise<string> {
  authDiagnostic({ stage: 'google_provider', state: 'started' });
  const fail = (code: string, cancelled = false) => {
    authDiagnostic({ stage: 'google_provider', state: 'failed', code });
    return new AuthFlowError(cancelled ? 'googleCancelled' : 'providerUnavailable', 'google_provider', code);
  };
  const clientId = process.env.EXPO_PUBLIC_FIREBASE_GOOGLE_WEB_CLIENT_ID?.trim();
  if (!clientId || !/^\d+-[a-z0-9]+\.apps\.googleusercontent\.com$/.test(clientId)) {
    throw fail('google_web_client_missing');
  }
  const native = googleModule();
  if (!native) throw fail('google_native_module_missing');
  let token: string;
  try { token = await native.getIdToken(clientId); }
  catch (error) {
    const code = error && typeof error === 'object' && 'code' in error ? error.code : undefined;
    if (code === 'ERR_GOOGLE_CANCELLED') throw fail('google_cancelled', true);
    if (code === 'ERR_GOOGLE_NO_CREDENTIAL') throw fail('google_no_credential');
    if (code === 'ERR_GOOGLE_IN_PROGRESS') throw fail('google_in_progress');
    if (code === 'ERR_GOOGLE_INVALID_CREDENTIAL') throw fail('google_invalid_credential');
    if (code === 'ERR_GOOGLE_ACTIVITY_UNAVAILABLE') throw fail('google_activity_unavailable');
    throw fail('google_credential_manager_unavailable');
  }
  if (typeof token !== 'string' || !token || token.length > 16384) throw fail('google_invalid_credential');
  authDiagnostic({ stage: 'google_provider', state: 'succeeded' });
  return token;
}

export function createFirebaseProvider(config: FirebaseProviderConfig, storage: CredentialStorage) {
  return new FirebaseAuthProvider(config, storage, {
    getIdToken: getGoogleIdToken,
    async clearCredentialState() { await googleModule()?.clearCredentialState(); },
  });
}
