import { useAppStore } from '@/stores/appStore';
import { useDataStore } from '@/stores/dataStore';

import type { AuthResult, AuthService, AuthUser, DataRepository, SyncService } from './types';

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const demoUser = (email: string, provider: AuthUser['provider'], name?: string): AuthUser => ({
  id: 'user-demo',
  name: name ?? 'Demo Owner',
  email,
  provider,
});

/**
 * Demo authentication. No network calls, nothing is stored and passwords are
 * discarded. Any well-formed credentials succeed, except the documented
 * failure address which exercises the error state.
 */
export const DEMO_FAIL_EMAIL = 'wrong@example.pk';

export const mockAuthService: AuthService = {
  async signInWithPassword(email): Promise<AuthResult> {
    await wait(700);
    if (email.trim().toLowerCase() === DEMO_FAIL_EMAIL) return { ok: false, error: 'invalid_credentials' };
    return { ok: true, user: demoUser(email, 'password') };
  },
  async signUpWithPassword({ name, email }): Promise<AuthResult> {
    await wait(800);
    if (email.trim().toLowerCase() === DEMO_FAIL_EMAIL) return { ok: false, error: 'email_in_use' };
    return { ok: true, user: demoUser(email, 'password', name) };
  },
  async signInWithGoogle(): Promise<AuthResult> {
    await wait(900);
    return { ok: true, user: demoUser('demo.owner@example.pk', 'google') };
  },
  async requestPasswordReset() {
    await wait(700);
    return { ok: true };
  },
  async verifyCode(_email, code) {
    await wait(600);
    // Any 6-digit code other than 000000 passes in the demo.
    return { ok: /^\d{6}$/.test(code) && code !== '000000' };
  },
  async signOut() {
    await wait(200);
  },
};

export const mockDataRepository: DataRepository = {
  listBusinesses: () => {
    const { datasets, order } = useDataStore.getState();
    return order.map((id) => datasets[id].business);
  },
  getDataset: (businessId) => useDataStore.getState().datasets[businessId],
  reset: () => useDataStore.getState().reset(),
};

export const mockSyncService: SyncService = {
  async syncNow() {
    const app = useAppStore.getState();
    const { datasets } = useDataStore.getState();
    const pending = datasets[app.activeBusinessId]?.syncQueue.length ?? 0;
    app.setSyncState('syncing');
    await wait(1800);
    useAppStore.getState().setSyncState('synced');
    return { ok: true, synced: pending };
  },
};
