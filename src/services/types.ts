import type { Business, Dataset, ID } from '@/types';

/**
 * Service boundaries. Phase one provides in-memory mock implementations
 * (`src/services/mock`); phase two swaps in SQLite/PowerSync-backed data and
 * Supabase auth behind these same interfaces without touching screens.
 */

export interface DataRepository {
  listBusinesses(): Business[];
  getDataset(businessId: ID): Dataset | undefined;
  /** Restores seed data. */
  reset(): void;
}

export interface AuthUser {
  id: ID;
  name: string;
  email: string;
  provider: 'password' | 'google';
}

export type AuthResult = { ok: true; user: AuthUser } | { ok: false; error: 'invalid_credentials' | 'email_in_use' | 'network' | 'cancelled' };

export interface AuthService {
  signInWithPassword(email: string, password: string): Promise<AuthResult>;
  signUpWithPassword(input: { name: string; email: string; password: string }): Promise<AuthResult>;
  signInWithGoogle(): Promise<AuthResult>;
  requestPasswordReset(email: string): Promise<{ ok: boolean }>;
  verifyCode(email: string, code: string): Promise<{ ok: boolean }>;
  signOut(): Promise<void>;
}

export interface SyncService {
  /** Requests an automatic status check; financial delivery remains acceptance-gated. */
  syncNow(): Promise<{ ok: false; synced: 0; error: 'not_configured' }>;
}
