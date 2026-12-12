import { cancelGoogle, enforceAccountLifetime, login, openBusiness, refreshBusinesses, refreshLocalBusinessAvailability, register, revalidateAccount, setAccountBusinessArchived, signOut, startGoogle } from './accountCoordinator';
import { AuthFlowError } from '@/cloud/authDiagnostics';
import { useAccountSessionStore } from '@/stores/accountSessionStore';
import { useDataStore } from '@/stores/dataStore';
import { useAppStore } from '@/stores/appStore';
import { detachAccountDatabase, openAccountDatabase, setAuthorizedBusinesses } from '@/database/client';
import { listBusinesses } from './businessService';
import { loadDataset } from '@/repositories/localDatasetRepository';

const mockUser = { id: '11111111-1111-4111-8111-111111111111', email: 'synthetic@example.test' };
const mockBusiness = { id: '22222222-2222-4222-8222-222222222222', name: 'Fashion Store', currencyCode: 'PKR', ownerUserId: mockUser.id, role: 'owner', archivedAt: null as string | null, version: 1 };
const mockSql = { getFirstAsync: jest.fn(), runAsync: jest.fn() };
const mockAuth = {
  getStatus: jest.fn(() => ({ optedIn: true, user: mockUser })), optIn: jest.fn(), restore: jest.fn(),
  authenticate: jest.fn(), getUser: jest.fn(async () => mockUser), listBusinesses: jest.fn(async () => [mockBusiness]),
  captureAccount: jest.fn(() => ({ url: 'https://example.supabase.co', userId: mockUser.id, revision: 1 })),
  assertAccount: jest.fn(), signOut: jest.fn(async (): Promise<void> => undefined),
  completeGoogle: jest.fn(async (): Promise<void> => undefined), cancelGoogleSignIn: jest.fn(async () => undefined),
  prepareGoogleSignIn: jest.fn(),
  setBusinessArchived: jest.fn(),
};
const mockBeginGoogle = jest.fn();
const mockCancelGoogleReturn = jest.fn();
jest.mock('react-native', () => ({ Platform: { OS: 'web' } }));
jest.mock('expo-secure-store', () => ({}));
jest.mock('@/cloud/runtime', () => ({ get cloudAuth() { return mockAuth; }, cloudBusinessCreation: {}, beginGoogleBrowserSignIn: (...args: unknown[]) => mockBeginGoogle(...args), cancelGoogleBrowserReturn: () => mockCancelGoogleReturn() }));
jest.mock('@/cloud/config', () => ({ cloudConfig: { enabled: true, url: 'https://example.supabase.co' } }));
jest.mock('@/database/client', () => ({ detachAccountDatabase: jest.fn(), openAccountDatabase: jest.fn(), setAuthorizedBusinesses: jest.fn(),
  inWriteTransaction: async (work: (tx: typeof mockSql) => Promise<unknown>) => work(mockSql), }));
jest.mock('./businessService', () => ({ listBusinesses: jest.fn(async () => []), switchBusiness: jest.fn(), createBusiness: jest.fn() }));
jest.mock('./preferenceService', () => ({ loadPreferences: jest.fn(async () => ({})) }));
jest.mock('./securityService', () => ({ loadSecurityConfig: jest.fn(), unlockWithPin: jest.fn(), unlockWithBiometrics: jest.fn() }));
jest.mock('@/repositories/localDatasetRepository', () => ({ loadDataset: jest.fn() }));
jest.mock('@/stores/experienceStore', () => {
  const { create } = jest.requireActual('zustand');
  return { useExperienceStore: create(() => ({ experience: 'simple', dismissedHints: [], hydrate: jest.fn() })) };
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(complete => { resolve = complete; });
  return { promise, resolve };
}

describe('account coordinator access boundary', () => {
  beforeEach(async () => {
    Object.defineProperty(window, 'crossOriginIsolated', { configurable: true, value: true });
    Object.defineProperty(window, 'location', { configurable: true, value: { pathname: '/businesses', replace: jest.fn() } });
    await signOut();
    jest.clearAllMocks();
    mockAuth.authenticate.mockResolvedValue('signed-in');
    mockAuth.getUser.mockResolvedValue(mockUser);
    mockAuth.listBusinesses.mockResolvedValue([mockBusiness]);
    mockSql.getFirstAsync.mockResolvedValue(null);
    (listBusinesses as jest.Mock).mockResolvedValue([]);
  });
  it('keeps a new-device cloud business unavailable without initializing empty financial history', async () => {
    await login('synthetic@example.test', 'synthetic-password');
    expect(openAccountDatabase).toHaveBeenCalledWith('https://example.supabase.co', mockUser.id);
    expect(useAccountSessionStore.getState().businesses[0].localAvailable).toBe(false);
    await expect(openBusiness(mockBusiness.id)).rejects.toThrow('unavailable');
    expect(loadDataset).not.toHaveBeenCalled();
  });
  it('makes the restored workspace available using existing verified memberships', async () => {
    await login('synthetic@example.test', 'synthetic-password');
    (listBusinesses as jest.Mock).mockResolvedValueOnce([{ id: mockBusiness.id }, { id: 'unlisted' }]);
    await refreshLocalBusinessAvailability();
    expect(useAccountSessionStore.getState()).toMatchObject({
      phase: 'business_selection', user: mockUser, businesses: [{ ...mockBusiness, localAvailable: true }],
    });
    expect(mockAuth.listBusinesses).toHaveBeenCalledTimes(1);
  });
  it('archives an inactive local business only after its queue is confirmed and retains verified memberships', async () => {
    const archived = { ...mockBusiness, archivedAt: '2026-12-11T12:00:00.000Z', version: 2 };
    const other = { ...mockBusiness, id: '33333333-3333-4333-8333-333333333333', name: 'Other workspace' };
    mockAuth.listBusinesses.mockResolvedValueOnce([mockBusiness, other]);
    (listBusinesses as jest.Mock).mockResolvedValueOnce([{ id: mockBusiness.id }, { id: other.id }]);
    await login('synthetic@example.test', 'synthetic-password');
    mockSql.getFirstAsync.mockResolvedValueOnce({ pending: 1 });
    await expect(setAccountBusinessArchived(mockBusiness.id, true, 'Closed')).rejects.toThrow('Finish syncing');
    expect(mockAuth.setBusinessArchived).not.toHaveBeenCalled();
    mockAuth.listBusinesses.mockResolvedValueOnce([archived, other]);
    (listBusinesses as jest.Mock).mockResolvedValueOnce([{ id: other.id }]);
    await setAccountBusinessArchived(mockBusiness.id, true, 'Closed');
    expect(mockAuth.setBusinessArchived).toHaveBeenCalledWith(mockBusiness.id, true, 1, 'Closed');
    expect(setAuthorizedBusinesses).toHaveBeenLastCalledWith([mockBusiness.id, other.id]);
    expect(mockSql.runAsync).toHaveBeenCalledWith(expect.stringMatching(/UPDATE businesses SET archived_at/), archived.archivedAt, archived.id, archived.archivedAt);
    expect(useAccountSessionStore.getState().businesses).toEqual([{ ...archived, localAvailable: false }, { ...other, localAvailable: true }]);
  });
  it('ends access to a remotely archived open business without signing out of the account', async () => {
    const archived = { ...mockBusiness, archivedAt: '2026-12-11T12:00:00.000Z', version: 2 };
    await login('synthetic@example.test', 'synthetic-password');
    useAppStore.setState({ activeBusinessId: mockBusiness.id, startupState: 'ready' });
    useAccountSessionStore.setState({ phase: 'ready', businesses: [{ ...mockBusiness, role: 'owner', localAvailable: true }] });
    mockAuth.listBusinesses.mockResolvedValueOnce([archived]);
    await enforceAccountLifetime();
    expect(mockAuth.signOut).not.toHaveBeenCalled();
    expect(useAppStore.getState().activeBusinessId).toBe('');
    expect(useAccountSessionStore.getState()).toMatchObject({ user: mockUser, phase: 'business_selection', businesses: [{ ...archived, localAvailable: false }] });
  });
  it('registration opens businesses without requiring email confirmation', async () => {
    mockAuth.listBusinesses.mockResolvedValueOnce([]);
    await register('Synthetic', 'synthetic@example.test', 'synthetic-password');
    expect(mockAuth.authenticate).toHaveBeenCalledWith('synthetic@example.test', 'synthetic-password', true, 'Synthetic');
    expect(useAccountSessionStore.getState().phase).toBe('no_businesses');
  });
  it('provisioning retry restores the existing identity without repeating signup', async () => {
    mockAuth.authenticate.mockRejectedValueOnce(new AuthFlowError('accountSetupFailed', 'canonical_identity', 'bridge_rejected', 502));
    await expect(register('Synthetic', 'synthetic@example.test', 'synthetic-password')).rejects.toThrow('accountSetupFailed');
    expect(useAccountSessionStore.getState().phase).toBe('error');
    mockAuth.getStatus.mockReturnValueOnce({ optedIn: true, user: null as unknown as typeof mockUser });
    await revalidateAccount();
    expect(mockAuth.restore).toHaveBeenCalledTimes(1);
    expect(mockAuth.authenticate).toHaveBeenCalledTimes(1);
    expect(useAccountSessionStore.getState().phase).toBe('business_selection');
  });
  it('rejects a foreign business ID even when financial data is locally available', async () => {
    useAccountSessionStore.setState({ phase: 'business_selection', user: mockUser, businesses: [{ ...mockBusiness, role: 'owner', localAvailable: true }] });
    await expect(openBusiness('33333333-3333-4333-8333-333333333333')).rejects.toThrow('unavailable');
    expect(listBusinesses).not.toHaveBeenCalled();
  });
  it('locks and clears visible data synchronously before remote logout completes', async () => {
    const pending = deferred<void>();
    mockAuth.signOut.mockReturnValueOnce(pending.promise);
    useAppStore.setState({ activeBusinessId: mockBusiness.id, startupState: 'ready' });
    useAccountSessionStore.setState({ phase: 'ready', user: mockUser });
    const logout = signOut();
    expect(useAccountSessionStore.getState().phase).toBe('auth_required');
    expect(useAccountSessionStore.getState().user).toBeNull();
    expect(useAppStore.getState().activeBusinessId).toBe('');
    expect(useDataStore.getState().datasets).toEqual({});
    expect(detachAccountDatabase).toHaveBeenCalled();
    pending.resolve();
    await logout;
  });
  it('rejects a login that resolves after logout instead of attaching its database', async () => {
    const pending = deferred<string>();
    mockAuth.authenticate.mockReturnValueOnce(pending.promise);
    const attempt = login('synthetic@example.test', 'synthetic-password');
    await signOut();
    pending.resolve('signed-in');
    await expect(attempt).rejects.toThrow('Account access changed');
    expect(openAccountDatabase).not.toHaveBeenCalled();
    expect(useAccountSessionStore.getState().phase).toBe('auth_required');
  });
  it('does not replace logout state when opening a detached workspace fails late', async () => {
    let rejectOpen!: (error: Error) => void;
    (openAccountDatabase as jest.Mock).mockReturnValueOnce(new Promise<void>((_, reject) => { rejectOpen = reject; }));
    const attempt = login('synthetic@example.test', 'synthetic-password');
    await new Promise<void>(resolve => setTimeout(resolve, 0));
    await signOut();
    rejectOpen(new Error('workspace closed'));
    await expect(attempt).rejects.toThrow('Account access changed');
    expect(useAccountSessionStore.getState().phase).toBe('auth_required');
    expect(useAccountSessionStore.getState().error).toBeNull();
  });
  it('retains a retryable error when workspace initialization fails', async () => {
    (openAccountDatabase as jest.Mock).mockRejectedValueOnce(new Error('unavailable'));
    await expect(login('synthetic@example.test', 'synthetic-password')).rejects.toThrow('workspaceFailed');
    expect(useAccountSessionStore.getState().phase).toBe('error');
    expect(useAccountSessionStore.getState().error).toBe('workspaceFailed');
  });
  it('navigates to an isolated document before opening SQLite after sign-in', async () => {
    Object.defineProperty(window, 'crossOriginIsolated', { configurable: true, value: false });
    Object.defineProperty(window, 'location', { configurable: true, value: { pathname: '/sign-in', replace: jest.fn() } });
    await login('synthetic@example.test', 'synthetic-password');
    expect(window.location.replace).toHaveBeenCalledWith('/businesses');
    expect(openAccountDatabase).not.toHaveBeenCalled();
  });
  it('shows a retryable error instead of reloading forever when workspace headers are absent', async () => {
    Object.defineProperty(window, 'crossOriginIsolated', { configurable: true, value: false });
    await expect(login('synthetic@example.test', 'synthetic-password')).rejects.toThrow('workspaceFailed');
    expect(window.location.replace).not.toHaveBeenCalled();
    expect(openAccountDatabase).not.toHaveBeenCalled();
    expect(useAccountSessionStore.getState().phase).toBe('error');
  });
  it('does not publish a delayed membership list after logout', async () => {
    const pending = deferred<typeof mockBusiness[]>();
    mockAuth.listBusinesses.mockReturnValueOnce(pending.promise);
    const attempt = refreshBusinesses();
    await signOut();
    pending.resolve([mockBusiness]);
    await expect(attempt).rejects.toThrow('Account access changed');
    expect(useAccountSessionStore.getState().businesses).toEqual([]);
  });
  it('automatically accepts Google return and acknowledges after businesses load', async () => {
    const pending = deferred<string>();
    const finish = jest.fn();
    mockBeginGoogle.mockResolvedValueOnce({ url: 'https://accounts.google.com/synthetic', opened: true, automaticReturn: { completion: pending.promise, finish } });
    const attempt = startGoogle();
    await new Promise<void>(resolve => setTimeout(resolve, 0));
    expect(useAccountSessionStore.getState().phase).toBe('oauth');
    expect(openAccountDatabase).not.toHaveBeenCalled();
    pending.resolve('https://app.example.test/auth-callback?code=synthetic');
    await attempt;
    expect(mockAuth.completeGoogle).toHaveBeenCalledWith('https://app.example.test/auth-callback?code=synthetic', undefined);
    expect(useAccountSessionStore.getState().phase).toBe('business_selection');
    expect(finish).toHaveBeenCalledWith(true);
  });
  it('starts provider popup preparation before waiting for database detach', async () => {
    const pendingDetach = deferred<void>();
    (detachAccountDatabase as jest.Mock).mockReturnValueOnce(pendingDetach.promise);
    mockBeginGoogle.mockResolvedValueOnce({ url: 'https://accounts.google.com/synthetic', opened: true });
    const attempt = startGoogle();
    expect(mockAuth.prepareGoogleSignIn).toHaveBeenCalledTimes(1);
    expect(mockBeginGoogle).not.toHaveBeenCalled();
    pendingDetach.resolve();
    await attempt;
  });
  it('cancelling during an automatic exchange cannot reopen the account', async () => {
    const pending = deferred<void>();
    const finish = jest.fn();
    mockBeginGoogle.mockResolvedValueOnce({ url: 'https://accounts.google.com/synthetic', opened: true, automaticReturn: { completion: Promise.resolve('https://app.example.test/auth-callback?code=synthetic'), finish } });
    mockAuth.completeGoogle.mockReturnValueOnce(pending.promise);
    const attempt = startGoogle();
    await new Promise<void>(resolve => setTimeout(resolve, 0));
    await cancelGoogle();
    pending.resolve(); await attempt;
    expect(openAccountDatabase).not.toHaveBeenCalled();
    expect(finish).not.toHaveBeenCalledWith(true);
    expect(useAccountSessionStore.getState().phase).toBe('auth_required');
    expect(useAccountSessionStore.getState().error).toBeNull();
  });
});
