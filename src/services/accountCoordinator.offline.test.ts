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
    getUser: jest.fn(), authenticate: jest.fn(async () => { throw new TypeError('Network request failed'); }),
    signOut: jest.fn(async () => undefined),
  },
  cloudBusinessCreation: {},
}));
jest.mock('@/cloud/config', () => ({ cloudConfig: { enabled: true, url: 'https://offline-tests.supabase.co' } }));
jest.mock('@/database/client', () => ({
  detachAccountDatabase: jest.fn(async () => undefined),
  openAccountDatabase: jest.fn(async (_project: string, _user: string) => undefined),
  setAuthorizedBusinesses: jest.fn(),
}));
jest.mock('./businessService', () => ({ listBusinesses: jest.fn(async (): Promise<{ id: string }[]> => []), switchBusiness: jest.fn(), createBusiness: jest.fn() }));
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
