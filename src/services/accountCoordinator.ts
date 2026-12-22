import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { beginGoogleBrowserSignIn, cancelGoogleBrowserReturn, cloudAuth, cloudBusinessCreation, firebaseAuth, firebaseEnabled, openGoogleBrowser } from '@/cloud/runtime';
import { cloudConfig } from '@/cloud/config';
import { originalBusinessLogo, type BusinessCreation } from '@/cloud/businessCreation';
import { AuthError, cloudErrorCategory, type CloudBusiness, type CloudUser } from '@/cloud/client';
import { AuthFlowError, authDiagnostic, authIssue } from '@/cloud/authDiagnostics';
import { detachAccountDatabase, inWriteTransaction, openAccountDatabase, setAuthorizedBusinesses } from '@/database/client';
import { useAccountSessionStore as session } from '@/stores/accountSessionStore';
import { useAppStore } from '@/stores/appStore';
import { useDataStore } from '@/stores/dataStore';
import { useExperienceStore } from '@/stores/experienceStore';
import { useUIStore } from '@/stores/uiStore';
import { useSecurityStore } from '@/stores/securityStore';
import { loadDataset } from '@/repositories/localDatasetRepository';
import { createBusiness, getActiveBusinessId, listBusinesses, switchBusiness } from './businessService';
import { loadPreferences } from './preferenceService';
import { assertAccountAccess, captureAccountAccess, invalidateAccountAccess } from './accountAccessEpoch';
import { validateOfflineAuthorization, type OfflineAuthorization } from './offlineAccountPolicy';
import { loadSecurityConfig, unlockWithBiometrics, unlockWithPin } from './securityService';
import { SyncFailure, type SyncScope } from '@/sync/types';

const OFFLINE_KEY = 'tradebase.account-offline.v1';
const secureOptions = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
let initialization: Promise<void> | null = null;
let watchingAuth = false;
let starting = false;
let authentication: symbol | null = null;
let logoutCleanup: Promise<void> | null = null;
let offline: OfflineAuthorization | null = null;
let lifetimeCheck: Promise<void> | null = null;
let secureWrites: Promise<unknown> = Promise.resolve();
function transientAuthFailure(error: unknown) {
  const kind = cloudErrorCategory(error);
  return kind === 'network' || kind === 'rate-limited' || (error instanceof AuthError && error.status >= 500) ||
    (error instanceof AuthFlowError && (error.issue === 'networkFailure' || error.issue === 'rateLimited' ||
      error.status === 0 || error.status === 429 || (error.status ?? 0) >= 500));
}
function serializeSecure<T>(work: () => Promise<T>): Promise<T> {
  const result = secureWrites.then(work);
  secureWrites = result.catch(() => undefined);
  return result;
}

function clearVisibleData() {
  invalidateAccountAccess();
  useDataStore.getState().replaceAll({}, []);
  useAppStore.setState({ activeBusinessId: '', startupState: 'loading', hideAmounts: false });
  useUIStore.setState({ drawerOpen: false, createSheetOpen: false, toasts: [] });
  useExperienceStore.setState({ experience: 'simple', dismissedHints: [] });
  useSecurityStore.setState({ config: null, status: 'loading' });
}
function fail(error: unknown) {
  session.setState({ error: error instanceof AuthFlowError ? authIssue(error) : cloudErrorCategory(error) });
}

async function runAuthentication(work: () => Promise<void>): Promise<void> {
  if (starting || authentication || logoutCleanup) {
    throw new AuthFlowError('operationFailed', 'firebase_init', 'auth_transition_in_progress');
  }
  const attempt = Symbol();
  authentication = attempt;
  try { await work(); }
  finally { if (authentication === attempt) authentication = null; }
}
function verifiedIdentity(user: CloudUser | null): asserts user is CloudUser {
  if (!user || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(user.id)) throw new Error('Verified account UUID required.');
}
async function persistOffline(epoch: number, businesses = session.getState().businesses) {
  if (Platform.OS === 'web' || !cloudConfig.enabled) return;
  const { user } = session.getState();
  verifiedIdentity(user);
  const now = Date.now();
  const record: OfflineAuthorization = { version: 1, project: cloudConfig.url, user, verifiedAt: now, lastUsedAt: now, businesses };
  try {
    await serializeSecure(async () => {
      assertAccountAccess(epoch);
      await SecureStore.setItemAsync(OFFLINE_KEY, JSON.stringify(record), secureOptions);
    });
  } catch {
    assertAccountAccess(epoch);
    session.setState({ offlineSaveFailed: true });
    authDiagnostic({ stage: 'local_workspace', state: 'failed', code: 'offline_authorization_write_failed' });
    return;
  }
  assertAccountAccess(epoch);
  offline = record;
  session.setState({ offlineSaveFailed: false });
}

export function initializeAccount(): Promise<void> {
  if (initialization) return initialization;
  if (!watchingAuth) {
    watchingAuth = true;
    cloudAuth.subscribe(() => {
      const current = session.getState();
      if (current.online && current.user && !cloudAuth.getStatus().user) {
        clearVisibleData();
        offline = null;
        session.setState({ phase: 'auth_required', user: null, businesses: [], online: false, offlineSaveFailed: false });
        void detachAccountDatabase().catch(() => undefined);
        if (Platform.OS !== 'web') {
          void serializeSecure(() => SecureStore.deleteItemAsync(OFFLINE_KEY, secureOptions)).catch(() => {
            authDiagnostic({ stage: 'local_workspace', state: 'failed', code: 'offline_authorization_clear_failed' });
          });
        }
      }
    });
  }
  // An explicit action can start before the root effect has run.
  if (authentication || logoutCleanup) return Promise.resolve();
  starting = true;
  initialization = (async () => {
    clearVisibleData();
    const epoch = captureAccountAccess();
    if (!cloudConfig.enabled || (firebaseEnabled && !firebaseAuth)) { session.setState({ phase: 'configuration_error', user: null }); return; }
    session.setState({ phase: 'checking_credentials', error: null, offlineSaveFailed: false });
    try {
      await cloudAuth.optIn();
      assertAccountAccess(epoch);
      try {
        await cloudAuth.restore();
      } catch (error) {
        assertAccountAccess(epoch);
        // A cold launch may race network registration. Retry a transport or
        // service failure once, never a denied credential or rate limit.
        if (Platform.OS === 'web' || !cloudConfig.workerUrl || !(error instanceof AuthError) ||
          (error.status !== 0 && error.status < 500)) throw error;
        await new Promise(resolve => setTimeout(resolve, 750));
        assertAccountAccess(epoch);
        await cloudAuth.restore();
      }
      if (epoch !== captureAccountAccess()) return;
      const user = cloudAuth.getStatus().user;
      if (!user) { session.setState({ phase: 'auth_required' }); return; }
      await acceptOnlineAccount(epoch, true);
    } catch (error) {
      if (epoch !== captureAccountAccess()) return;
      if (Platform.OS !== 'web' && transientAuthFailure(error)) {
        try {
          const saved = await serializeSecure(() => SecureStore.getItemAsync(OFFLINE_KEY, secureOptions));
          assertAccountAccess(epoch);
          offline = validateOfflineAuthorization(saved ? JSON.parse(saved) : null, cloudConfig.url, Date.now());
          const restoredUser = cloudAuth.getStatus().user;
          if (restoredUser && restoredUser.id !== offline.user.id) throw new Error('Offline account changed.');
          const lock = await loadSecurityConfig({ projectUrl: cloudConfig.url, userId: offline.user.id });
          assertAccountAccess(epoch);
          if (!lock) throw new Error('Offline access requires a configured device unlock.');
          session.setState({ phase: 'offline_unlock', user: offline.user, online: false, businesses: [], error: null });
          return;
        } catch {
          if (epoch !== captureAccountAccess()) return;
          offline = null;
          if (cloudConfig.workerUrl) {
            session.setState({ phase: 'error', online: false, error: 'networkFailure' });
            return;
          }
        }
      }
      if (error instanceof AuthFlowError && ['canonical_identity', 'local_workspace', 'memberships'].includes(error.stage)) {
        session.setState({ phase: 'error', error: error.issue }); return;
      }
      session.setState({ phase: 'auth_required', user: null });
      fail(error);
    }
  })().finally(() => { starting = false; });
  return initialization;
}

async function acceptOnlineAccount(epoch: number, resume = false) {
  const user = await cloudAuth.getUser();
  assertAccountAccess(epoch);
  verifiedIdentity(user);
  if (!cloudConfig.enabled) throw new Error('Account configuration required.');
  session.setState({ phase: 'authenticated_online', user, online: true, error: null });
  if (Platform.OS === 'web' && typeof window !== 'undefined' && !window.crossOriginIsolated) {
    if (window.location.pathname.replace(/\/$/, '') === '/businesses') {
      session.setState({ phase: 'error', error: 'workspaceFailed' });
      throw new AuthFlowError('workspaceFailed', 'local_workspace', 'workspace_isolation_required');
    }
    // Router navigation keeps the current document's headers. A new document is
    // required before opening SQLite's SharedArrayBuffer-backed worker.
    window.location.replace('/businesses');
    return;
  }
  let memberships: Awaited<ReturnType<typeof fetchBusinessMemberships>>;
  try { memberships = await fetchBusinessMemberships(epoch); }
  catch (error) {
    assertAccountAccess(epoch);
    session.setState({ phase: 'error', error: 'businessLoadFailed' });
    if (error instanceof AuthFlowError) throw error;
    throw new AuthFlowError('businessLoadFailed', 'memberships', 'membership_load_failed',
      error instanceof AuthError ? error.status : undefined);
  }
  authDiagnostic({ stage: 'local_workspace', state: 'started' });
  try { await openAccountDatabase(cloudConfig.url, user.id); authDiagnostic({ stage: 'local_workspace', state: 'succeeded' }); }
  catch { assertAccountAccess(epoch); authDiagnostic({ stage: 'local_workspace', state: 'failed', code: 'workspace_open_failed' }); session.setState({ phase: 'error', error: 'workspaceFailed' }); throw new AuthFlowError('workspaceFailed', 'local_workspace', 'workspace_open_failed'); }
  assertAccountAccess(epoch);
  if (cloudConfig.workerUrl) {
    // The Worker-specific journal cannot replay an old provider's creation.
    // A transient retry failure leaves the original intent available.
    try {
      const resumed = await resumeWorkerBusinessCreation(epoch);
      if (resumed) memberships = resumed;
    } catch {
      assertAccountAccess(epoch);
    }
  }
  try { await publishBusinessAvailability(epoch, memberships, resume); }
  catch {
    assertAccountAccess(epoch);
    session.setState({ phase: 'error', error: 'workspaceFailed' });
    throw new AuthFlowError('workspaceFailed', 'local_workspace', 'workspace_read_failed');
  }
}

async function authenticatePassword(email: string, password: string, signup: boolean, name?: string, legacy?: { email: string; password: string }) {
  clearVisibleData();
  const epoch = captureAccountAccess();
  const detach = detachAccountDatabase();
  session.setState({ phase: 'checking_credentials', user: null, businesses: [], online: false, error: null, offlineSaveFailed: false });
  try {
    await detach;
    assertAccountAccess(epoch);
    if (!cloudAuth.getStatus().optedIn) await cloudAuth.optIn();
    assertAccountAccess(epoch);
    if (signup) await cloudAuth.authenticate(email, password, true, name);
    else await cloudAuth.authenticate(email, password, false, undefined, legacy);
    assertAccountAccess(epoch);
    await acceptOnlineAccount(epoch);
  } catch (error) { assertAccountAccess(epoch); if (session.getState().phase !== 'error') { session.setState({ phase: error instanceof AuthFlowError && error.stage === 'canonical_identity' ? 'error' : 'auth_required' }); fail(error); } throw error; }
}

export function login(email: string, password: string, legacy?: { email: string; password: string }) {
  return runAuthentication(() => authenticatePassword(email, password, false, undefined, legacy));
}

export function register(name: string, email: string, password: string) {
  return runAuthentication(() => authenticatePassword(email, password, true, name));
}

export async function refreshBusinesses() {
  const epoch = captureAccountAccess();
  const memberships = await fetchBusinessMemberships(epoch);
  await publishBusinessAvailability(epoch, memberships);
}

async function fetchBusinessMemberships(epoch: number) {
  authDiagnostic({ stage: 'memberships', state: 'started' });
  const scope = cloudAuth.captureAccount();
  const memberships = await cloudAuth.listBusinesses();
  cloudAuth.assertAccount(scope);
  assertAccountAccess(epoch);
  authDiagnostic({ stage: 'memberships', state: 'succeeded' });
  return memberships;
}

async function publishBusinessAvailability(epoch: number, cloudBusinesses: Awaited<ReturnType<typeof fetchBusinessMemberships>>, resume = false) {
  await reconcileCloudArchives(epoch, cloudBusinesses);
  const local = await listBusinesses();
  assertAccountAccess(epoch);
  const businesses = cloudBusinesses.map(business => ({ ...business, localAvailable: !business.archivedAt && local.some(row => row.id === business.id) }));
  await persistOffline(epoch, businesses);
  assertAccountAccess(epoch);
  if (resume && Platform.OS !== 'web' && businesses.some(b => b.localAvailable)) {
    const previous = await getActiveBusinessId();
    assertAccountAccess(epoch);
    const active = businesses.filter(b => !b.archivedAt);
    const target = previous ? active.find(b => b.id === previous) : active.length === 1 ? active[0] : undefined;
    if (target?.localAvailable) {
      session.setState({ businesses, online: true, phase: 'business_selection', error: null });
      // Normal opening rechecks the local workspace and advances the epoch.
      // On a blocked workspace it already returns to the business picker.
      await openBusiness(target.id).catch(() => undefined);
      return;
    }
  }
  session.setState({ businesses, online: true, phase: businesses.length ? 'business_selection' : 'no_businesses', error: null });
}

async function reconcileCloudArchives(epoch: number, memberships: readonly CloudBusiness[]) {
  assertAccountAccess(epoch);
  // Verified memberships include archived records retained in this account DB.
  // Removing those IDs from the database allowlist would lock unrelated businesses.
  setAuthorizedBusinesses(memberships.map(business => business.id));
  await inWriteTransaction(async tx => {
    assertAccountAccess(epoch);
    for (const { id, archivedAt } of memberships) {
      await tx.runAsync('UPDATE businesses SET archived_at=? WHERE id=? AND archived_at IS NOT ?', archivedAt, id, archivedAt);
    }
    assertAccountAccess(epoch);
  });
}

/** Update local availability after a verified backup import without changing memberships. */
export async function refreshLocalBusinessAvailability() {
  const epoch = captureAccountAccess();
  if (!session.getState().user) throw new Error('Verify the account before restoring a workspace.');
  const local = new Set((await listBusinesses()).map(business => business.id));
  assertAccountAccess(epoch);
  session.setState(state => ({
    businesses: state.businesses.map(business => ({
      ...business, localAvailable: !business.archivedAt && local.has(business.id),
    })),
  }));
}

export async function openBusiness(id: string) {
  const state = session.getState();
  const allowed = state.businesses.find(business => business.id === id && !business.archivedAt && business.localAvailable);
  if (!allowed || !state.user || !['business_selection', 'no_businesses', 'ready', 'authorized_offline'].includes(state.phase)) throw new Error('This business is unavailable on this device.');
  clearVisibleData();
  const epoch = captureAccountAccess();
  session.setState({ phase: 'opening_business', error: null });
  try {
    const local = (await listBusinesses()).find(business => business.id === id);
    if (!local) throw new Error('Financial history must be restored before opening this business.');
    const dataset = await loadDataset(local);
    const preferences = await loadPreferences();
    await useExperienceStore.getState().hydrate();
    assertAccountAccess(epoch);
    await switchBusiness(id);
    assertAccountAccess(epoch);
    useDataStore.getState().replaceAll({ [id]: dataset }, [id]);
    useAppStore.setState({ ...preferences, activeBusinessId: id, startupState: 'ready' });
    session.setState({ phase: 'ready' });
  } catch (error) { assertAccountAccess(epoch); session.setState({ phase: 'business_selection' }); fail(error); throw error; }
}

export async function createAccountBusiness(input: { name: string; currencyCode: string; logoBytes?: Uint8Array }) {
  const epoch = captureAccountAccess();
  if (!session.getState().online) throw new Error('Verify your account online before creating a business.');
  const scope = cloudAuth.captureAccount();
  const saved = await cloudBusinessCreation.load();
  cloudAuth.assertAccount(scope);
  const local = await listBusinesses();
  assertAccountAccess(epoch);
  // A confirmed operation remains recoverable until its canonical local initialization exists.
  const startNew = Boolean(saved?.status === 'confirmed' && local.some(business => business.id === saved.businessId));
  const operation = await cloudBusinessCreation.create(input.name, input.currencyCode, startNew,
    cloudConfig.enabled && cloudConfig.workerUrl ? input.logoBytes : undefined);
  await initializeAccountBusiness(epoch, scope, operation, input.logoBytes);
  await refreshBusinesses();
  await openBusiness(operation.businessId!);
}

async function resumeWorkerBusinessCreation(epoch: number) {
  const scope = cloudAuth.captureAccount();
  const saved = await cloudBusinessCreation.load();
  if (!saved) return null;
  const local = await listBusinesses();
  cloudAuth.assertAccount(scope);
  assertAccountAccess(epoch);
  if (saved.status === 'confirmed' && local.some(business => business.id === saved.businessId)) return null;
  const operation = saved.status === 'pending'
    ? await cloudBusinessCreation.create(saved.name, saved.currency)
    : saved;
  return initializeAccountBusiness(epoch, scope, operation);
}

async function initializeAccountBusiness(epoch: number, scope: ReturnType<typeof cloudAuth.captureAccount>,
  operation: BusinessCreation, logoBytes?: Uint8Array) {
  cloudAuth.assertAccount(scope);
  assertAccountAccess(epoch);
  if (!operation.businessId) throw new Error('Business registration must finish before local initialization.');
  const memberships = await cloudAuth.listBusinesses();
  cloudAuth.assertAccount(scope);
  assertAccountAccess(epoch);
  if (!memberships.some(business => business.id === operation.businessId && business.role === 'owner' && !business.archivedAt)) throw new Error('Business ownership could not be verified.');
  await reconcileCloudArchives(epoch, memberships);
  await createBusiness({ id: operation.businessId, operationId: operation.operationId, name: operation.name,
    currencyCode: operation.currency, logoBytes: originalBusinessLogo(operation) ?? logoBytes });
  assertAccountAccess(epoch);
  return memberships;
}

export async function loadPendingBusinessCreation() {
  if (!session.getState().online) return null;
  const epoch = captureAccountAccess();
  const saved = await cloudBusinessCreation.load();
  assertAccountAccess(epoch);
  if (!saved) return null;
  const local = await listBusinesses();
  assertAccountAccess(epoch);
  return saved.status === 'pending' || !local.some(business => business.id === saved.businessId) ? saved : null;
}

export async function setAccountBusinessArchived(id: string, archived: boolean, reason: string) {
  const state = session.getState();
  const business = state.businesses.find(row => row.id === id);
  if (!state.online || !business || !['owner', 'admin'].includes(business.role)) throw new Error('Online business administration is required.');
  const epoch = captureAccountAccess();
  if (archived && (id === useAppStore.getState().activeBusinessId || state.phase === 'opening_business')) throw new Error('Open another business or return to the business list before archiving.');
  if (archived && business.localAvailable) {
    await inWriteTransaction(async tx => {
      assertAccountAccess(epoch);
      const pending = await tx.getFirstAsync(`SELECT 1 FROM sync_outbox WHERE business_id=? AND status<>'confirmed'
        UNION ALL SELECT 1 FROM attachment_sync_intents WHERE business_id=? AND status NOT IN ('confirmed','archived') LIMIT 1`, id, id);
      if (pending) throw new Error('Finish syncing this business on this device before archiving it.');
      if (id === useAppStore.getState().activeBusinessId || session.getState().phase === 'opening_business') throw new Error('The business is currently opening or in use.');
      await cloudAuth.setBusinessArchived(id, archived, business.version, reason);
      assertAccountAccess(epoch);
      // Close local postings immediately, including if the next membership fetch
      // fails. A subsequent verified membership supplies the exact timestamp.
      await tx.runAsync('UPDATE businesses SET archived_at=? WHERE id=? AND archived_at IS NULL', new Date().toISOString(), id);
    });
  } else await cloudAuth.setBusinessArchived(id, archived, business.version, reason);
  assertAccountAccess(epoch);
  clearVisibleData();
  session.setState({ phase: 'business_selection' });
  await refreshBusinesses();
}

export function signOut(): Promise<void> {
  if (logoutCleanup) return logoutCleanup;
  cancelGoogleBrowserReturn?.();
  clearVisibleData();
  authentication = null;
  offline = null;
  session.setState({ phase: 'auth_required', user: null, businesses: [], online: false, offlineSaveFailed: false, pendingEmail: '', error: null, googleAuthorizationUrl: null });
  // Start invalidation synchronously before awaiting disk, network, or credential cleanup.
  const revocation = cloudAuth.signOut().catch(() => undefined);
  const detach = detachAccountDatabase();
  const receipt = Platform.OS === 'web' ? Promise.resolve() : serializeSecure(() => SecureStore.deleteItemAsync(OFFLINE_KEY, secureOptions));
  logoutCleanup = Promise.all([detach, receipt, revocation]).then(() => undefined).finally(() => { logoutCleanup = null; });
  return logoutCleanup;
}

export function revalidateAccount() {
  return runAuthentication(revalidateOnlineAccount);
}

async function revalidateOnlineAccount() {
  const epoch = captureAccountAccess();
  const resume = session.getState().phase === 'error' && !useAppStore.getState().activeBusinessId;
  try {
    if (!cloudAuth.getStatus().user) await cloudAuth.restore();
    assertAccountAccess(epoch);
    if (!cloudAuth.getStatus().user) { session.setState({ phase: 'auth_required' }); return; }
    await acceptOnlineAccount(epoch, resume);
  }
  catch (error) { assertAccountAccess(epoch); fail(error); throw error; }
}

/** Restore online credentials after a workspace has been opened
 * offline, preserving the current business and any unsaved form. */
export async function resumeOnlineAccount(scope: SyncScope): Promise<void> {
  const before = session.getState();
  if (before.user?.id !== scope.accountId || before.online || !cloudConfig.enabled || cloudConfig.url !== scope.projectUrl) {
    throw new SyncFailure('authorization');
  }
  const epoch = captureAccountAccess();
  try {
    validateOfflineAuthorization(offline, scope.projectUrl, Date.now());
    if (!cloudAuth.getStatus().user) await cloudAuth.restore();
    assertAccountAccess(epoch);
    const account = cloudAuth.captureAccount();
    const user = await cloudAuth.getUser();
    assertAccountAccess(epoch);
    if (account.url !== scope.projectUrl || account.userId !== scope.accountId || user.id !== scope.accountId) {
      throw new SyncFailure('authorization');
    }
    const memberships = await cloudAuth.listBusinesses();
    cloudAuth.assertAccount(account);
    assertAccountAccess(epoch);
    const current = session.getState();
    if (current.user?.id !== scope.accountId || current.online) return;
    const local = new Set(current.businesses.filter(business => business.localAvailable).map(business => business.id));
    const active = memberships.filter(business => !business.archivedAt);
    const authorized = new Set(active.map(business => business.id));
    if ([...local].some(businessId => !memberships.some(business => business.id === businessId))) {
      await signOut();
      return;
    }
    if (memberships.some(business => business.archivedAt && business.id === useAppStore.getState().activeBusinessId)) {
      clearVisibleData();
      await publishBusinessAvailability(captureAccountAccess(), memberships);
      return;
    }
    await reconcileCloudArchives(epoch, memberships);
    session.setState({ user, online: true, error: null,
      businesses: memberships.map(business => ({ ...business, localAvailable: authorized.has(business.id) && local.has(business.id) })) });
    await persistOffline(epoch);
  } catch (error) {
    assertAccountAccess(epoch);
    if (transientAuthFailure(error)) {
      throw new SyncFailure('network');
    }
    if (error instanceof SyncFailure || cloudErrorCategory(error) === 'credentials' || !cloudAuth.getStatus().user) await signOut();
    throw new SyncFailure('authorization');
  }
}

/** Called on foreground and periodically; offline permission never extends itself. */
export function enforceAccountLifetime(): Promise<void> {
  if (lifetimeCheck) return lifetimeCheck;
  lifetimeCheck = checkAccountLifetime().finally(() => { lifetimeCheck = null; });
  return lifetimeCheck;
}

async function checkAccountLifetime() {
  const state = session.getState();
  if (!state.user || !['ready', 'authorized_offline', 'business_selection', 'no_businesses'].includes(state.phase)) return;
  if (!state.online) {
    try {
      if (!cloudConfig.enabled || !offline) throw new Error('Online verification required.');
      validateOfflineAuthorization(offline, cloudConfig.url, Date.now());
    } catch { await signOut(); }
    return;
  }
  const epoch = captureAccountAccess();
  try {
    const user = await cloudAuth.getUser();
    assertAccountAccess(epoch);
    if (user.id !== state.user.id) {
      await signOut();
      return;
    }
    const memberships = await cloudAuth.listBusinesses();
    assertAccountAccess(epoch);
    const verified = new Set(memberships.map(business => business.id));
    const current = session.getState();
    if (current.businesses.some(business => business.localAvailable && !verified.has(business.id))) {
      await signOut();
      return;
    }
    if (memberships.some(business => business.archivedAt && business.id === useAppStore.getState().activeBusinessId)) {
      clearVisibleData();
      await publishBusinessAvailability(captureAccountAccess(), memberships);
      return;
    }
    await reconcileCloudArchives(epoch, memberships);
    const local = new Set((await listBusinesses()).map(business => business.id));
    assertAccountAccess(epoch);
    session.setState({ businesses: memberships.map(business => ({ ...business, localAvailable: !business.archivedAt && local.has(business.id) })) });
    await persistOffline(epoch);
  } catch (error) {
    try { assertAccountAccess(epoch); } catch { return; }
    if (transientAuthFailure(error) &&
      Platform.OS !== 'web' && cloudConfig.enabled) {
      try {
        const saved = await serializeSecure(() => SecureStore.getItemAsync(OFFLINE_KEY, secureOptions));
        assertAccountAccess(epoch);
        const permission = validateOfflineAuthorization(saved ? JSON.parse(saved) : null, cloudConfig.url, Date.now());
        if (permission.user.id !== state.user.id) throw new Error('Offline account changed.');
        // This workspace was authenticated and opened before the outage.
        // Preserve its in-memory forms and SQLite connection. A cold start
        // requires the configured device unlock before opening the same data.
        offline = permission;
        session.setState({ online: false });
        return;
      } catch {
        // A concurrent login owns any newer state; never sign it out here.
        try { assertAccountAccess(epoch); } catch { return; }
      }
    }
    await signOut();
  }
}

export async function unlockOfflineAccount(pin?: string) {
  if (Platform.OS === 'web' || !cloudConfig.enabled || !offline || session.getState().phase !== 'offline_unlock') throw new Error('Online verification is required.');
  const epoch = captureAccountAccess();
  const verified = validateOfflineAuthorization(offline, cloudConfig.url, Date.now());
  const identity = { projectUrl: cloudConfig.url, userId: verified.user.id };
  if (pin !== undefined) await unlockWithPin(pin, identity); else await unlockWithBiometrics(identity);
  assertAccountAccess(epoch);
  validateOfflineAuthorization(verified, cloudConfig.url, Date.now());
  await openAccountDatabase(cloudConfig.url, verified.user.id);
  setAuthorizedBusinesses(verified.businesses.map(business => business.id));
  const local = await listBusinesses();
  assertAccountAccess(epoch);
  const used = { ...verified, lastUsedAt: Date.now() };
  await serializeSecure(async () => {
    assertAccountAccess(epoch);
    await SecureStore.setItemAsync(OFFLINE_KEY, JSON.stringify(used), secureOptions);
  });
  assertAccountAccess(epoch);
  offline = used;
  session.setState({ phase: 'authorized_offline', user: verified.user, online: false, businesses: verified.businesses.map(business => ({ ...business, localAvailable: !business.archivedAt && local.some(row => row.id === business.id) })) });
}

export function startGoogle(legacy?: { email: string; password: string }) {
  return runAuthentication(() => authenticateGoogle(legacy));
}

async function authenticateGoogle(legacy?: { email: string; password: string }) {
  clearVisibleData();
  const epoch = captureAccountAccess();
  const detach = detachAccountDatabase();
  session.setState({ phase: 'oauth', user: null, businesses: [], online: false, error: null, offlineSaveFailed: false });
  try {
    // Start the SDK popup inside the click gesture, before asynchronous database
    // cleanup can consume browser activation (particularly Safari).
    cloudAuth.prepareGoogleSignIn();
    await detach;
    assertAccountAccess(epoch);
    if (!cloudAuth.getStatus().optedIn) await cloudAuth.optIn();
    assertAccountAccess(epoch);
    if (!firebaseEnabled && Platform.OS === 'web') {
      const browser = await beginGoogleBrowserSignIn();
      assertAccountAccess(epoch);
      session.setState({ googleAuthorizationUrl: browser.url });
      if (browser.automaticReturn) {
        try {
          const callback = await browser.automaticReturn.completion;
          assertAccountAccess(epoch);
          await cloudAuth.completeGoogle(callback, legacy);
          assertAccountAccess(epoch);
          session.setState({ googleAuthorizationUrl: null });
          await acceptOnlineAccount(epoch);
          browser.automaticReturn.finish(true);
        } catch (error) { browser.automaticReturn.finish(false); throw error; }
      }
      return;
    }
    await cloudAuth.signInWithGoogle();
    assertAccountAccess(epoch);
    if (cloudAuth.getStatus().user) await acceptOnlineAccount(epoch);
  } catch (error) {
    // Logout/cancellation owns the newer state and should leave no error behind.
    try { assertAccountAccess(epoch); } catch { return; }
    if (firebaseEnabled && (cloudAuth.getStatus().user || (error instanceof AuthFlowError && error.stage === 'canonical_identity'))) {
      session.setState({ phase: 'error', error: error instanceof AuthFlowError ? error.issue : 'accountSetupFailed' });
      throw error;
    }
    cancelGoogleBrowserReturn?.();
    await cloudAuth.cancelGoogleSignIn();
    assertAccountAccess(epoch);
    session.setState({ phase: 'auth_required', googleAuthorizationUrl: null }); fail(error); throw error;
  }
}
export async function finishGoogleRedirect(callback: string) {
  // The Firebase transaction proof is kept only in this tab's sessionStorage,
  // so a full-page return can safely finish even though JS memory was recreated.
  await initializeAccount();
  clearVisibleData();
  const epoch = captureAccountAccess();
  session.setState({ phase: 'oauth', user: null, businesses: [], online: false, error: null, offlineSaveFailed: false });
  try {
    if (!firebaseEnabled || !await cloudAuth.resumeGoogleSignIn()) throw new Error('Google sign-in expired. Start again.');
    await cloudAuth.completeGoogle(callback);
    assertAccountAccess(epoch);
    session.setState({ googleAuthorizationUrl: null });
    await acceptOnlineAccount(epoch);
  } catch (error) {
    try { assertAccountAccess(epoch); } catch { return; }
    cancelGoogleBrowserReturn?.();
    await cloudAuth.signOut().catch(() => undefined);
    assertAccountAccess(epoch);
    session.setState({ phase: 'auth_required', googleAuthorizationUrl: null });
    fail(error);
    throw error;
  }
}
export async function completeGoogle(callback: string, legacy?: { email: string; password: string }) {
  const epoch = captureAccountAccess();
  await cloudAuth.completeGoogle(callback, legacy);
  assertAccountAccess(epoch);
  session.setState({ googleAuthorizationUrl: null });
  await acceptOnlineAccount(epoch);
}
export async function cancelGoogle() { await signOut(); }
export async function reopenGoogleBrowser() {
  const { phase, googleAuthorizationUrl } = session.getState();
  if (phase !== 'oauth' || !googleAuthorizationUrl) throw new Error('Start Google sign-in again.');
  if (!await openGoogleBrowser(googleAuthorizationUrl)) throw new Error('Allow the sign-in browser window and try again.');
}
export async function updateAccountProfile(name: string) {
  const epoch = captureAccountAccess();
  const user = await cloudAuth.updateProfile(name);
  assertAccountAccess(epoch);
  session.setState({ user });
}
