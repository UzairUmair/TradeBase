import { create } from 'zustand';
import type { CloudUser, CloudBusiness } from '@/cloud/client';

export type AccountPhase = 'initializing' | 'checking_credentials' | 'auth_required' | 'email_confirmation' | 'oauth' | 'recovery' | 'authenticated_online' | 'offline_unlock' | 'authorized_offline' | 'legacy_recovery' | 'no_businesses' | 'business_selection' | 'opening_business' | 'ready' | 'access_denied' | 'error' | 'configuration_error';
export type AccountBusiness = CloudBusiness & { localAvailable: boolean };
export interface AccountSessionState {
  phase: AccountPhase;
  user: CloudUser | null;
  businesses: AccountBusiness[];
  error: string | null;
  pendingEmail: string;
  online: boolean;
  offlineSaveFailed: boolean;
  googleAuthorizationUrl: string | null;
}

// Credentials and bearer tokens belong exclusively to CloudAuthClient.
export const useAccountSessionStore = create<AccountSessionState>(() => ({
  phase: 'initializing', user: null, businesses: [], error: null, pendingEmail: '', online: false, offlineSaveFailed: false, googleAuthorizationUrl: null,
}));
