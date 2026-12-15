import { FirebaseAuthProvider } from './firebase';
import type { CredentialStorage } from './storage';
import type { ExternalAuthProvider } from './externalAuth';

export type FirebaseProviderConfig = { apiKey: string; projectId: string; authDomain: string; appId: string; supabaseUrl: string; supabaseKey: string; workerBackend?: boolean };

// Native credentials remain in SecureStore. The browser SDK is only imported by
// the .web module; browser popup methods can never enter an Android/iOS bundle.
export function createFirebaseProvider(config: FirebaseProviderConfig, storage: CredentialStorage): ExternalAuthProvider {
  return new FirebaseAuthProvider(config, storage);
}
