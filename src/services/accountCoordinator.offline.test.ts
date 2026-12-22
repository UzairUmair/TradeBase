import { afterEach, beforeEach, describe, expect, jest, test } from '@jest/globals';

import { OFFLINE_ACCESS_MS, type OfflineAuthorization } from './offlineAccountPolicy';

// Only native transports are mocked. Receipt validation, coordinator epochs and
// Zustand state transitions are production code, reloaded together per test.
jest.mock('react-native', () => ({ Platform: { OS: 'ios' } }));
jest.mock('expo-secure-store', () => {
  const values = new Map<string, string>();
  return {
    WHEN_UNLOCKED_THIS_DEVICE_ONLY: 1,
    getItemAsync: jest.fn(async (key: string) => values.get(key) ?? null),
    setItemAsync: jest.fn(async (key: string, value: string) => { values.set(key, value); }),
    deleteItemAsync: jest.fn(async (key: string) => { values.delete(key); }),
  };
});
jest.mock('@/cloud/runtime', () => ({
  cloudAuth: {
    subscribe: jest.fn(), optIn: jest.fn(async () => undefined),
    restore: jest.fn(async () => { throw new TypeError('Network request failed'); }),
    getStatus: jest.fn(() => ({ optedIn: true, user: null })),
    getUser: jest.fn(), listBusinesses: jest.fn(), captureAccount: jest.fn(), assertAccount: jest.fn(),
    authenticate: jest.fn(async () => { throw new TypeError('Network request failed'); }),
    signOut: jest.fn(async () => undefined),
  },
  cloudBusinessCreation: {},
}));
jest.mock('@/cloud/config', () => ({ cloudConfig: { enabled: true, url: 'https://offline-tests.supabase.co' } }));
jest.mock('@/database/client', () => ({
  detachAccountDatabase: jest.fn(async () => undefined),
  openAccountDatabase: jest.fn(async (_project: string, _user: string) => undefined),
  setAuthorizedBusinesses: jest.fn(),
  inWriteTransaction: async (work: (tx: { runAsync: () => Promise<void> }) => Promise<unknown>) => work({ runAsync: async () => undefined }),
}));
jest.mock('./businessService', () => ({ getActiveBusinessId: jest.fn(async () => null), listBusinesses: jest.fn(async (): Promise<{ id: string }[]> => []), switchBusiness: jest.fn(), createBusiness: jest.fn() }));
jest.mock('./preferenceService', () => ({ loadPreferences: jest.fn() }));
jest.mock('./securityService', () => ({
  loadSecurityConfig: jest.fn(async () => ({ biometricEnabled: true, autoLockMinutes: 5 })),
  unlockWithPin: jest.fn(async (_pin: string, _identity: unknown): Promise<void> => undefined),
  unlockWithBiometrics: jest.fn(async (_identity: unknown): Promise<void> => undefined),
}));
jest.mock('@/repositories/localDatasetRepository', () => ({ loadDataset: jest.fn() }));
jest.mock('@/stores/experienceStore', () => {
  const { create } = jest.requireActual<typeof import('zustand')>('zustand');
  return { useExperienceStore: create(() => ({ experience: 'simple', dismissedHints: [], hydrate: jest.fn() })) };
});

const project = 'https://offline-tests.supabase.co';
const user = { id: '11111111-1111-4111-8111-111111111111', email: 'offline@example.test' };
const business = { id: '22222222-2222-4222-8222-222222222222', name: 'Offline fixture', currencyCode: 'PKR', ownerUserId: user.id, role: 'owner' as const, archivedAt: null, version: 1 };
const receiptKey = 'tradebase.account-offline.v1';
const initialNow = 1_800_000_000_000;
let now: number;

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>(complete => { resolve = complete; });
  return { promise, resolve };
}

function harness(platform: 'ios' | 'android' | 'web' = 'ios') {
  // Reset before reading ANY store or coordinator so module initialization,
  // subscription state, queues and epoch counters all belong to this lifecycle.
  jest.resetModules();
  const native = jest.requireMock<{ Platform: { OS: string } }>('react-native');
  native.Platform.OS = platform;
  const coordinator = jest.requireActual<typeof import('./accountCoordinator')>('./accountCoordinator');
  const secure = jest.mocked(jest.requireMock<typeof import('expo-secure-store')>('expo-secure-store'));
  const security = jest.mocked(jest.requireMock<typeof import('./securityService')>('./securityService'));
  const db = jest.mocked(jest.requireMock<typeof import('@/database/client')>('@/database/client'));
  const businesses = jest.mocked(jest.requireMock<typeof import('./businessService')>('./businessService'));
  const auth = jest.mocked(jest.requireMock<typeof import('@/cloud/runtime')>('@/cloud/runtime').cloudAuth);
  // Use the real client's transport-error conversion (AuthError is private),
  // rather than pretending that every arbitrary TypeError is a network grant.
  const { CloudAuthClient } = jest.requireActual<typeof import('@/cloud/client')>('@/cloud/client');
  const failTransport = async (): Promise<never> => {
    const transportClient = new CloudAuthClient({ enabled: true, url: project, key: 'test-publishable-key' }, {
      read: async () => null, write: async () => undefined, clear: async () => undefined,
    }, async () => { throw new TypeError('Network request failed'); });
    await transportClient.optIn();
    await transportClient.authenticate('offline@example.test', 'test-only-password');
    throw new Error('Expected the failing transport to reject.');
  };
  auth.restore.mockImplementation(failTransport);
  auth.authenticate.mockImplementation(failTransport);
  const { nativeCredentialStorage } = jest.requireActual<typeof import('@/cloud/storage')>('@/cloud/storage');
  auth.signOut.mockImplementation(async () => { await nativeCredentialStorage(secure).clear(); });
  const session = jest.requireActual<typeof import('@/stores/accountSessionStore')>('@/stores/accountSessionStore').useAccountSessionStore;
  const app = jest.requireActual<typeof import('@/stores/appStore')>('@/stores/appStore').useAppStore;
  const data = jest.requireActual<typeof import('@/stores/dataStore')>('@/stores/dataStore').useDataStore;
  const receipt = (patch: Partial<OfflineAuthorization> = {}): OfflineAuthorization => ({
    version: 1, project, user, verifiedAt: now - 60_000, lastUsedAt: now - 30_000, businesses: [business], ...patch,
  });
  return { ...coordinator, secure, security, db, businesses, auth, session, app, data, receipt };
}

beforeEach(() => { now = initialNow; jest.spyOn(Date, 'now').mockImplementation(() => now); });
afterEach(() => { jest.restoreAllMocks(); });

describe.each(['ios', 'android'] as const)('native offline coordinator (%s)', platform => {
  test('retains an archived membership for the workspace guard while preventing offline open', async () => {
    const h = harness(platform);
    const archived = { ...business, archivedAt: '2026-12-11T12:00:00.000Z' };
    await h.secure.setItemAsync(receiptKey, JSON.stringify(h.receipt({ businesses: [archived] })));
    await h.initializeAccount();
    h.businesses.listBusinesses.mockResolvedValueOnce([{ id: archived.id } as Awaited<ReturnType<typeof h.businesses.listBusinesses>>[number]]);
    await h.unlockOfflineAccount('123456');
    expect(h.db.setAuthorizedBusinesses).toHaveBeenCalledWith([archived.id]);
    expect(h.session.getState().businesses).toEqual([{ ...archived, localAvailable: false }]);
    await expect(h.openBusiness(archived.id)).rejects.toThrow('unavailable');
  });

  test('transport failure admits a valid secure receipt but requires its account PIN before database attachment', async () => {
    const h = harness(platform);
    const original = h.receipt();
    await h.secure.setItemAsync(receiptKey, JSON.stringify(original));
    expect(h.initializeAccount()).toBe(h.initializeAccount());
    await h.initializeAccount();
    expect(h.session.getState()).toMatchObject({ phase: 'offline_unlock', user, online: false });
    expect(h.security.loadSecurityConfig).toHaveBeenCalledWith({ projectUrl: project, userId: user.id });
    expect(h.db.openAccountDatabase).not.toHaveBeenCalled();
    expect(h.businesses.listBusinesses).not.toHaveBeenCalled();
    const entered = deferred(); const unlock = deferred();
    h.security.unlockWithPin.mockImplementationOnce(async () => { entered.resolve(); await unlock.promise; });
    const opening = h.unlockOfflineAccount('123456');
    await entered.promise;
    expect(h.security.unlockWithPin).toHaveBeenCalledWith('123456', { projectUrl: project, userId: user.id });
    expect(h.db.openAccountDatabase).not.toHaveBeenCalled();
    expect(h.session.getState().phase).toBe('offline_unlock');
    unlock.resolve(); await opening;
    expect(h.db.openAccountDatabase).toHaveBeenCalledWith(project, user.id);
    expect(h.db.setAuthorizedBusinesses).toHaveBeenCalledWith([business.id]);
    expect(h.db.setAuthorizedBusinesses.mock.invocationCallOrder[0]).toBeLessThan(h.businesses.listBusinesses.mock.invocationCallOrder[0]);
    expect(h.session.getState()).toMatchObject({ phase: 'authorized_offline', online: false, businesses: [{ id: business.id, localAvailable: false }] });
    const saved = JSON.parse((await h.secure.getItemAsync(receiptKey))!);
    expect(saved.verifiedAt).toBe(original.verifiedAt);
    expect(saved.lastUsedAt).toBe(now);
    expect(h.data.getState().datasets).toEqual({});
    expect(h.app.getState().activeBusinessId).toBe('');
  });

  test('expiry while a biometric prompt is pending rejects before database attachment', async () => {
    const h = harness(platform);
    await h.secure.setItemAsync(receiptKey, JSON.stringify(h.receipt({ verifiedAt: now - OFFLINE_ACCESS_MS + 1000, lastUsedAt: now - 500 })));
    await h.initializeAccount();
    expect(h.session.getState().phase).toBe('offline_unlock');
    const entered = deferred(); const unlock = deferred();
    h.security.unlockWithBiometrics.mockImplementationOnce(async () => { entered.resolve(); await unlock.promise; });
    const opening = h.unlockOfflineAccount();
    await entered.promise;
    expect(h.security.unlockWithBiometrics).toHaveBeenCalledWith({ projectUrl: project, userId: user.id });
    now += 1001; unlock.resolve();
    await expect(opening).rejects.toThrow('Online account verification');
    expect(h.db.openAccountDatabase).not.toHaveBeenCalled();
    expect(h.db.setAuthorizedBusinesses).not.toHaveBeenCalled();
    expect(h.businesses.listBusinesses).not.toHaveBeenCalled();
    expect(h.session.getState().phase).not.toBe('authorized_offline');
  });

  test('logout while PIN unlock is pending rejects stale completion and never attaches a workspace', async () => {
    const h = harness(platform);
    await h.secure.setItemAsync(receiptKey, JSON.stringify(h.receipt()));
    await h.secure.setItemAsync('tradebase.cloud.refresh.v1', 'test-refresh-credential');
    await h.initializeAccount();
    expect(h.session.getState().phase).toBe('offline_unlock');
    const entered = deferred(); const unlock = deferred();
    h.security.unlockWithPin.mockImplementationOnce(async () => { entered.resolve(); await unlock.promise; });
    const opening = h.unlockOfflineAccount('123456');
    await entered.promise;
    await h.signOut();
    unlock.resolve();
    await expect(opening).rejects.toThrow('Account access changed');
    expect(h.db.openAccountDatabase).not.toHaveBeenCalled();
    expect(h.session.getState()).toMatchObject({ phase: 'auth_required', user: null, businesses: [], online: false });
    expect(await h.secure.getItemAsync(receiptKey)).toBeNull();
    expect(await h.secure.getItemAsync('tradebase.cloud.refresh.v1')).toBeNull();
  });

  test('sign-out immediately locks visible state, clears the secure receipt and invokes credential cleanup despite delayed remote logout', async () => {
    const h = harness(platform);
    await h.secure.setItemAsync(receiptKey, JSON.stringify(h.receipt()));
    await h.initializeAccount();
    const remote = deferred(); const cleared = deferred();
    h.auth.signOut.mockImplementationOnce(async () => { await remote.promise; });
    const deleteStoredReceipt = h.secure.deleteItemAsync.getMockImplementation()!;
    h.secure.deleteItemAsync.mockImplementationOnce(async key => {
      await deleteStoredReceipt(key);
      cleared.resolve();
    });
    const logout = h.signOut();
    expect(h.session.getState()).toMatchObject({ phase: 'auth_required', user: null, businesses: [], online: false });
    expect(h.auth.signOut).toHaveBeenCalledTimes(1);
    expect(h.db.detachAccountDatabase).toHaveBeenCalledTimes(1);
    expect(h.data.getState().datasets).toEqual({});
    await cleared.promise;
    expect(h.secure.deleteItemAsync).toHaveBeenCalledWith(receiptKey, { keychainAccessible: h.secure.WHEN_UNLOCKED_THIS_DEVICE_ONLY });
    expect(await h.secure.getItemAsync(receiptKey)).toBeNull();
    remote.resolve(); await logout;
    await expect(h.unlockOfflineAccount('123456')).rejects.toThrow('Online verification');
  });

  test('first login and cold startup cannot gain offline access without a receipt', async () => {
    const h = harness(platform);
    await h.initializeAccount();
    expect(h.session.getState()).toMatchObject({ phase: 'auth_required', user: null });
    await expect(h.login('offline@example.test', 'test-only-password')).rejects.toThrow('Could not reach cloud authentication');
    await expect(h.unlockOfflineAccount('123456')).rejects.toThrow('Online verification');
    expect(h.security.loadSecurityConfig).not.toHaveBeenCalled();
    expect(h.security.unlockWithPin).not.toHaveBeenCalled();
    expect(h.db.openAccountDatabase).not.toHaveBeenCalled();
    expect(h.secure.setItemAsync).not.toHaveBeenCalled();
  });

  test('a valid receipt without an account-specific local lock remains inaccessible', async () => {
    const h = harness(platform);
    await h.secure.setItemAsync(receiptKey, JSON.stringify(h.receipt()));
    h.security.loadSecurityConfig.mockResolvedValueOnce(null);
    await h.initializeAccount();
    expect(h.session.getState()).toMatchObject({ phase: 'auth_required', user: null });
    await expect(h.unlockOfflineAccount('123456')).rejects.toThrow('Online verification');
    expect(h.db.openAccountDatabase).not.toHaveBeenCalled();
  });

  test.each(['expired', 'wrong-project', 'clock-rollback', 'malformed'] as const)('rejects a %s receipt before native unlock', async kind => {
    const h = harness(platform);
    const record = h.receipt();
    if (kind === 'expired') { record.verifiedAt = now - OFFLINE_ACCESS_MS; record.lastUsedAt = now - 1000; }
    if (kind === 'wrong-project') record.project = 'https://other-project.supabase.co';
    if (kind === 'clock-rollback') record.lastUsedAt = now + 1000;
    await h.secure.setItemAsync(receiptKey, kind === 'malformed' ? '{invalid-json' : JSON.stringify(record));
    await h.initializeAccount();
    expect(h.session.getState()).toMatchObject({ phase: 'auth_required', user: null });
    expect(h.security.loadSecurityConfig).not.toHaveBeenCalled();
    expect(h.db.openAccountDatabase).not.toHaveBeenCalled();
  });

  test('incorrect account PIN never attaches SQLite or refreshes the offline receipt', async () => {
    const h = harness(platform);
    const original = JSON.stringify(h.receipt());
    await h.secure.setItemAsync(receiptKey, original);
    await h.initializeAccount();
    h.secure.setItemAsync.mockClear();
    h.security.unlockWithPin.mockRejectedValueOnce(new Error('Incorrect PIN.'));
    await expect(h.unlockOfflineAccount('000000')).rejects.toThrow('Incorrect PIN');
    expect(h.db.openAccountDatabase).not.toHaveBeenCalled();
    expect(h.secure.setItemAsync).not.toHaveBeenCalled();
    expect(await h.secure.getItemAsync(receiptKey)).toBe(original);
  });
});

test('web never reads a native offline receipt, invokes native unlock, or attaches through offline access', async () => {
  const h = harness('web');
  await h.secure.setItemAsync(receiptKey, JSON.stringify(h.receipt()));
  await h.initializeAccount();
  expect(h.session.getState()).toMatchObject({ phase: 'auth_required', user: null });
  await expect(h.unlockOfflineAccount('123456')).rejects.toThrow('Online verification');
  expect(h.secure.getItemAsync).not.toHaveBeenCalled();
  expect(h.security.loadSecurityConfig).not.toHaveBeenCalled();
  expect(h.security.unlockWithPin).not.toHaveBeenCalled();
  expect(h.security.unlockWithBiometrics).not.toHaveBeenCalled();
  expect(h.db.openAccountDatabase).not.toHaveBeenCalled();
});

test('startup and interactive authentication cannot restore and sign in concurrently', async () => {
  const h = harness('android');
  const restoration = deferred();
  h.auth.restore.mockImplementationOnce(() => restoration.promise);
  const startup = h.initializeAccount();
  await expect(h.login('fixture@example.test', 'fixture-password')).rejects.toMatchObject({
    diagnosticCode: 'auth_transition_in_progress',
  });
  expect(h.auth.authenticate).not.toHaveBeenCalled();
  restoration.resolve();
  await startup;
  expect(h.session.getState().phase).toBe('auth_required');
});

test('duplicate login cannot start a second workspace transition and logout owns a late response', async () => {
  const h = harness('android');
  const entered = deferred();
  const response = deferred();
  h.auth.authenticate.mockImplementationOnce(async () => { entered.resolve(); await response.promise; return 'signed-in'; });
  const first = h.login('fixture@example.test', 'fixture-password');
  await entered.promise;
  await h.initializeAccount();
  await expect(h.register('Fixture', 'duplicate@example.test', 'fixture-password')).rejects.toMatchObject({
    diagnosticCode: 'auth_transition_in_progress',
  });
  expect(h.auth.restore).not.toHaveBeenCalled();
  await h.signOut();
  response.resolve();
  await expect(first).rejects.toThrow('Account access changed');
  expect(h.auth.authenticate).toHaveBeenCalledTimes(1);
  expect(h.db.openAccountDatabase).not.toHaveBeenCalled();
  expect(h.session.getState()).toMatchObject({ phase: 'auth_required', user: null, online: false });
});

test('a membership failure offers retry and does not repeat authentication', async () => {
  const h = harness('android');
  h.auth.authenticate.mockResolvedValueOnce('signed-in');
  h.auth.getStatus.mockReturnValue({ optedIn: true, user });
  h.auth.getUser.mockResolvedValue(user);
  h.auth.listBusinesses.mockRejectedValueOnce(new Error('Temporary membership failure')).mockResolvedValueOnce([business]);
  await expect(h.login('fixture@example.test', 'fixture-password')).rejects.toMatchObject({ stage: 'memberships' });
  expect(h.session.getState()).toMatchObject({ phase: 'error', error: 'businessLoadFailed', businesses: [] });
  await h.revalidateAccount();
  expect(h.auth.authenticate).toHaveBeenCalledTimes(1);
  expect(h.session.getState()).toMatchObject({ phase: 'business_selection', online: true, businesses: [{ id: business.id }] });
});

test('an Android cold start can unlock offline when verified credentials restore but memberships time out', async () => {
  const h = harness('android');
  const { AuthError } = jest.requireActual<typeof import('@/cloud/client')>('@/cloud/client');
  await h.secure.setItemAsync(receiptKey, JSON.stringify(h.receipt()));
  h.auth.restore.mockResolvedValueOnce(undefined);
  h.auth.getStatus.mockReturnValue({ optedIn: true, user });
  h.auth.getUser.mockResolvedValue(user);
  h.auth.captureAccount.mockReturnValue({ url: project, userId: user.id, revision: 1 });
  h.auth.listBusinesses.mockRejectedValueOnce(new AuthError(0));
  await h.initializeAccount();
  expect(h.session.getState()).toMatchObject({ phase: 'offline_unlock', user, online: false, businesses: [], error: null });
  expect(h.db.openAccountDatabase).not.toHaveBeenCalled();
  await h.unlockOfflineAccount('123456');
  expect(h.db.openAccountDatabase).toHaveBeenCalledWith(project, user.id);
  expect(h.session.getState().phase).toBe('authorized_offline');
});

test('a SecureStore write failure preserves verified online business opening', async () => {
  const h = harness('android');
  h.auth.authenticate.mockResolvedValueOnce('signed-in');
  h.auth.getStatus.mockReturnValue({ optedIn: true, user });
  h.auth.getUser.mockResolvedValue(user);
  h.auth.listBusinesses.mockResolvedValue([business]);
  h.secure.setItemAsync.mockRejectedValueOnce(new Error('Secure storage unavailable'));
  await h.login('fixture@example.test', 'fixture-password');
  expect(h.session.getState()).toMatchObject({ phase: 'business_selection', online: true, offlineSaveFailed: true,
    businesses: [{ id: business.id }] });
  expect(await h.secure.getItemAsync(receiptKey)).toBeNull();
  await h.enforceAccountLifetime();
  expect(h.session.getState()).toMatchObject({ phase: 'business_selection', online: true, offlineSaveFailed: false });
  expect(JSON.parse((await h.secure.getItemAsync(receiptKey))!).user).toEqual(user);
  expect(h.db.openAccountDatabase).toHaveBeenCalledTimes(1);
});

test('online credential loss detaches the workspace and clears its remembered offline authorization', async () => {
  const h = harness('android');
  h.auth.restore.mockResolvedValueOnce(undefined);
  h.auth.getStatus.mockReturnValue({ optedIn: true, user });
  h.auth.getUser.mockResolvedValue(user);
  h.auth.listBusinesses.mockResolvedValue([business]);
  await h.initializeAccount();
  expect(await h.secure.getItemAsync(receiptKey)).not.toBeNull();
  h.auth.getStatus.mockReturnValue({ optedIn: true, user: null });
  h.auth.subscribe.mock.calls[0][0]();
  await h.secure.deleteItemAsync.mock.results[0]?.value;
  expect(h.session.getState()).toMatchObject({ phase: 'auth_required', online: false, user: null });
  expect(h.db.detachAccountDatabase).toHaveBeenCalledTimes(1);
  expect(await h.secure.getItemAsync(receiptKey)).toBeNull();
});

test('an open Android workspace survives network loss and verifies the same account on reconnect', async () => {
  const h = harness('android');
  const local = { ...business, localAvailable: true };
  await h.secure.setItemAsync(receiptKey, JSON.stringify(h.receipt()));
  h.auth.getStatus.mockReturnValue({ optedIn: true, user });
  const { AuthError } = jest.requireActual<typeof import('@/cloud/client')>('@/cloud/client');
  h.auth.getUser.mockRejectedValueOnce(new AuthError(0)).mockResolvedValue(user);
  h.auth.listBusinesses.mockResolvedValue([business]);
  h.auth.captureAccount.mockReturnValue({ url: project, userId: user.id, revision: 1 });
  h.session.setState({ phase: 'ready', user, online: true, businesses: [local] });
  h.app.setState({ activeBusinessId: business.id, startupState: 'ready' });
  await h.enforceAccountLifetime();
  expect(h.session.getState()).toMatchObject({ phase: 'ready', user, online: false, businesses: [local] });
  expect(h.app.getState().activeBusinessId).toBe(business.id);
  expect(JSON.parse((await h.secure.getItemAsync(receiptKey))!).verifiedAt).toBe(h.receipt().verifiedAt);
  await h.resumeOnlineAccount({ accountId: user.id, projectUrl: project });
  expect(h.session.getState()).toMatchObject({ phase: 'ready', user, online: true, businesses: [local] });
  expect(h.app.getState().activeBusinessId).toBe(business.id);
  expect(JSON.parse((await h.secure.getItemAsync(receiptKey))!).verifiedAt).toBe(now);
  expect(h.db.detachAccountDatabase).not.toHaveBeenCalled();
  expect(h.db.openAccountDatabase).not.toHaveBeenCalled();
  expect(h.auth.authenticate).not.toHaveBeenCalled();
});

test('an expired saved authorization cannot keep the open workspace accessible during a network outage', async () => {
  const h = harness('android');
  await h.secure.setItemAsync(receiptKey, JSON.stringify(h.receipt({ verifiedAt: now - OFFLINE_ACCESS_MS })));
  const { AuthError } = jest.requireActual<typeof import('@/cloud/client')>('@/cloud/client');
  h.auth.getUser.mockRejectedValueOnce(new AuthError(0));
  h.session.setState({ phase: 'ready', user, online: true, businesses: [{ ...business, localAvailable: true }] });
  await h.enforceAccountLifetime();
  expect(h.session.getState()).toMatchObject({ phase: 'auth_required', user: null, online: false });
  expect(h.db.detachAccountDatabase).toHaveBeenCalled();
});

test.each(['active', 'archived', 'missing'] as const)('cold restore rechecks the %s previous business after a network retry', async state => {
  const h = harness('android');
  const { cloudConfig } = jest.requireMock<{ cloudConfig: { workerUrl?: string } }>('@/cloud/config');
  cloudConfig.workerUrl = project;
  const { AuthError } = jest.requireActual<typeof import('@/cloud/client')>('@/cloud/client');
  h.auth.restore.mockRejectedValueOnce(new AuthError(0)).mockResolvedValueOnce(undefined);
  h.auth.getStatus.mockReturnValue({ optedIn: true, user });
  h.auth.getUser.mockResolvedValue(user);
  const other = { ...business, id: '33333333-3333-4333-8333-333333333333' };
  h.auth.listBusinesses.mockResolvedValue(state === 'missing' ? [other] : [other, {
    ...business, archivedAt: state === 'archived' ? '2026-12-11T12:00:00.000Z' : null,
  }]);
  h.businesses.getActiveBusinessId.mockResolvedValue(business.id);
  h.businesses.listBusinesses.mockResolvedValue([other, business] as unknown as Awaited<ReturnType<typeof h.businesses.listBusinesses>>);
  await h.initializeAccount();
  expect(h.auth.restore).toHaveBeenCalledTimes(2);
  expect(h.session.getState().phase).toBe(state === 'active' ? 'ready' : 'business_selection');
  expect(h.app.getState().activeBusinessId).toBe(state === 'active' ? business.id : '');
  expect(h.businesses.switchBusiness).toHaveBeenCalledTimes(state === 'active' ? 1 : 0);
});

test('cold Worker outage offers retry without unlocking data or discarding credentials', async () => {
  const h = harness('android');
  const { cloudConfig } = jest.requireMock<{ cloudConfig: { workerUrl?: string } }>('@/cloud/config');
  cloudConfig.workerUrl = project;
  await h.initializeAccount();
  expect(h.auth.restore).toHaveBeenCalledTimes(2);
  expect(h.session.getState()).toMatchObject({ phase: 'error', error: 'networkFailure', online: false });
  expect(h.auth.signOut).not.toHaveBeenCalled();
  expect(h.db.openAccountDatabase).not.toHaveBeenCalled();
  h.auth.restore.mockResolvedValueOnce(undefined);
  h.auth.getStatus.mockReturnValue({ optedIn: true, user });
  h.auth.getUser.mockResolvedValue(user);
  h.auth.listBusinesses.mockResolvedValue([business]);
  h.businesses.listBusinesses.mockResolvedValue([business] as unknown as Awaited<ReturnType<typeof h.businesses.listBusinesses>>);
  await h.revalidateAccount();
  expect(h.app.getState().activeBusinessId).toBe(business.id);
  expect(h.session.getState().phase).toBe('ready');
});

test('revoked credentials cannot reopen the remembered business', async () => {
  const h = harness('android');
  const { cloudConfig } = jest.requireMock<{ cloudConfig: { workerUrl?: string } }>('@/cloud/config');
  cloudConfig.workerUrl = project;
  const { AuthError } = jest.requireActual<typeof import('@/cloud/client')>('@/cloud/client');
  h.auth.restore.mockRejectedValueOnce(new AuthError(401));
  await h.initializeAccount();
  expect(h.auth.restore).toHaveBeenCalledTimes(1);
  expect(h.session.getState().phase).toBe('auth_required');
  expect(h.db.openAccountDatabase).not.toHaveBeenCalled();
});
