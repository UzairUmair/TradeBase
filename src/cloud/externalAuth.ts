import type { CloudUser } from './client';

export interface ExternalAuthProvider {
  subscribeSignedOut?(listener: () => void): () => void;
  prepareGoogleSignIn?(): void;
  authenticate(email: string, password: string, signup: boolean, fullName?: string, legacy?: { email: string; password: string }): Promise<Record<string, unknown> | null>;
  restore(): Promise<Record<string, unknown> | null>;
  refresh(): Promise<Record<string, unknown>>;
  profile(canonical: CloudUser): CloudUser;
  signOut(): Promise<void>;
  updateProfile(name: string): Promise<void>;
  changePassword(current: string, next: string): Promise<void>;
  requestPasswordRecovery(email: string): Promise<void>;
  requestSignupConfirmation(email: string): Promise<void>;
  signInWithGoogle(): Promise<Record<string, unknown>>;
  beginGoogleSignIn(): Promise<string>;
  resumeGoogleSignIn?(): Promise<boolean>;
  completeGoogleSignIn(callback: string, legacy?: { email: string; password: string }): Promise<Record<string, unknown>>;
  validateGoogleUrl(url: string): void;
  checkEmailConfirmation(): Promise<Record<string, unknown>>;
  completeEmailVerification(proof: string): Promise<Record<string, unknown>>;
  completePasswordRecovery(email: string, proof: string, password: string): Promise<void>;
  linkExistingAccount(email: string, password: string): Promise<Record<string, unknown>>;
}
