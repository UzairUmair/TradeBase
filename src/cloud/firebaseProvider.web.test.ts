import { createFirebaseProvider } from './firebaseProvider.web';
import { CloudAuthClient } from './client';
import { AuthFlowError } from './authDiagnostics';
import { memoryStorage } from './storage';
import type { User } from 'firebase/auth';

const mockUser = { uid: 'firebase-one', email: 'synthetic@example.test', emailVerified: true, displayName: 'Test', providerData: [{ providerId: 'google.com' }], getIdToken: jest.fn(async () => 'synthetic-firebase-token') };
const mockAuth: { currentUser: typeof mockUser | null; authStateReady: () => Promise<void> } = { currentUser: mockUser, authStateReady: async () => undefined };
let mockObserver: (user: User | null) => void;
const mockPopup = jest.fn();
const mockPassword = jest.fn();
const mockSignup = jest.fn();
const mockVerification = jest.fn();
const mockUpdateProfile = jest.fn();
const mockSignOut = jest.fn(async () => { mockAuth.currentUser = null; mockObserver(null); });
jest.mock('firebase/app', () => ({ getApps: () => [], initializeApp: () => ({}) }));
jest.mock('firebase/auth', () => ({
  getAuth: () => mockAuth, setPersistence: async () => undefined, browserLocalPersistence: {},
  onAuthStateChanged: (_auth: unknown, listener: typeof mockObserver) => { mockObserver = listener; listener(mockAuth.currentUser as unknown as User); },
  reload: async () => undefined, signInWithPopup: (...args: unknown[]) => mockPopup(...args),
  signInWithEmailAndPassword: (...args: unknown[]) => mockPassword(...args),
  createUserWithEmailAndPassword: (...args: unknown[]) => mockSignup(...args),
  sendEmailVerification: (...args: unknown[]) => mockVerification(...args),
  updateProfile: (...args: unknown[]) => mockUpdateProfile(...args),
  GoogleAuthProvider: class { setCustomParameters() {} }, signOut: () => mockSignOut(),
}));

const canonical = { id: '11111111-1111-4111-8111-111111111111' };
const session = { user: canonical, access_token: 'synthetic-access', refresh_token: 'synthetic-refresh', expires_in: 3600 };
const config = { apiKey: 'synthetic', projectId: 'synthetic', authDomain: 'synthetic.firebaseapp.com', appId: 'synthetic', supabaseUrl: 'https://example.supabase.co', supabaseKey: 'synthetic-public' };
const response = (body: unknown, status = 200) => ({ ok: status === 200, status, json: async () => body, body: { cancel: async () => undefined } }) as Response;
const originalFetch = globalThis.fetch;
const mockFetch = jest.fn();
beforeEach(() => {
  jest.clearAllMocks();
  mockAuth.currentUser = mockUser;
  globalThis.fetch = mockFetch;
  mockFetch.mockResolvedValue(response(session));
  mockPopup.mockResolvedValue({ user: mockUser });
  mockPassword.mockResolvedValue({ user: mockUser });
  mockSignup.mockResolvedValue({ user: mockUser });
});
afterEach(() => { globalThis.fetch = originalFetch; });

test('official Google popup exchanges a verified token and retains canonical UUID ownership', async () => {
  const provider = createFirebaseProvider(config, memoryStorage());
  expect(await provider.signInWithGoogle()).toEqual(session);
  expect(mockPopup).toHaveBeenCalledTimes(1);
  expect(mockFetch.mock.calls[0][1].headers.Authorization).toBe('Bearer synthetic-firebase-token');
  expect(provider.profile(canonical)).toMatchObject({ id: canonical.id, email: mockUser.email });
});

test('selecting a different Google account is an expected SDK identity change, not cancellation', async () => {
  const selected = { ...mockUser, uid: 'selected-google-account' };
  mockPopup.mockImplementationOnce(async () => {
    mockAuth.currentUser = selected;
    mockObserver(selected as unknown as User);
    return { user: selected };
  });
  const provider = createFirebaseProvider(config, memoryStorage());
  await expect(provider.signInWithGoogle()).resolves.toEqual(session);
  expect(mockSignOut).not.toHaveBeenCalled();
  expect(provider.profile(canonical).id).toBe(canonical.id);
});

test('password sign-in also accepts its own SDK account transition', async () => {
  mockPassword.mockImplementationOnce(async () => {
    const selected = { ...mockUser, uid: 'selected-password-account' };
    mockAuth.currentUser = selected;
    mockObserver(selected as unknown as User);
    return { user: selected };
  });
  const provider = createFirebaseProvider(config, memoryStorage());
  await expect(provider.authenticate(mockUser.email, 'synthetic-password', false)).resolves.toEqual(session);
});

test('prepares one SDK popup synchronously before asynchronous cleanup and consumes that same request', async () => {
  const provider = createFirebaseProvider(config, memoryStorage());
  await provider.restore();
  provider.prepareGoogleSignIn!();
  expect(mockPopup).toHaveBeenCalledTimes(1);
  provider.prepareGoogleSignIn!();
  await provider.signInWithGoogle();
  expect(mockPopup).toHaveBeenCalledTimes(1);
});

test('explicit cancellation removes a late SDK sign-in instead of restoring it on reload', async () => {
  let finish!: (result: { user: typeof mockUser }) => void;
  mockPopup.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  const provider = createFirebaseProvider(config, memoryStorage());
  const attempt = provider.signInWithGoogle();
  const rejected = expect(attempt).rejects.toMatchObject({ diagnosticCode: 'operation_cancelled' });
  await new Promise<void>(resolve => setTimeout(resolve, 0));
  await provider.signOut();
  mockAuth.currentUser = mockUser;
  mockObserver(mockUser as unknown as User);
  finish({ user: mockUser });
  await rejected;
  expect(mockAuth.currentUser).toBeNull();
  expect(mockFetch).not.toHaveBeenCalled();
});

test.each([
  ['auth/popup-blocked', 'popupBlocked'],
  ['auth/popup-closed-by-user', 'googleCancelled'],
  ['auth/unauthorized-domain', 'providerUnavailable'],
])('maps %s to a safe actionable error', async (code, issue) => {
  mockPopup.mockRejectedValueOnce({ code, message: 'private provider detail' });
  const provider = createFirebaseProvider(config, memoryStorage());
  await expect(provider.signInWithGoogle()).rejects.toMatchObject({ issue, stage: 'google_provider' });
  expect(mockFetch).not.toHaveBeenCalled();
});

test('an unverified Firebase identity restores its canonical session without changing verification metadata', async () => {
  mockAuth.currentUser = { ...mockUser, emailVerified: false };
  const provider = createFirebaseProvider(config, memoryStorage());
  expect(await provider.restore()).toEqual(session);
  expect(provider.profile(canonical).emailConfirmedAt).toBeUndefined();
  expect(mockAuth.currentUser?.emailVerified).toBe(false);
  expect(mockVerification).not.toHaveBeenCalled();
});

test.each([true, false])('unverified email account signup=%s exchanges without a verification email', async signup => {
  mockAuth.currentUser = { ...mockUser, emailVerified: false };
  mockSignup.mockResolvedValueOnce({ user: mockAuth.currentUser });
  mockPassword.mockResolvedValueOnce({ user: mockAuth.currentUser });
  const provider = createFirebaseProvider(config, memoryStorage());
  await expect(provider.authenticate(mockUser.email, 'synthetic-password', signup, 'Synthetic')).resolves.toEqual(session);
  expect(mockVerification).not.toHaveBeenCalled();
  expect(mockAuth.currentUser?.emailVerified).toBe(false);
});

test('failed signup provisioning retries the existing Firebase identity without a second account creation', async () => {
  const provider = createFirebaseProvider(config, memoryStorage());
  mockFetch.mockResolvedValueOnce(response({}, 502));
  await expect(provider.authenticate(mockUser.email, 'synthetic-password', true)).rejects.toMatchObject({ issue: 'accountSetupFailed' });
  await expect(provider.restore()).resolves.toEqual(session);
  expect(mockSignup).toHaveBeenCalledTimes(1);
  expect(mockSignOut).not.toHaveBeenCalled();
});

test('unverified identities cannot use protected legacy linking', async () => {
  mockAuth.currentUser = { ...mockUser, emailVerified: false };
  const provider = createFirebaseProvider(config, memoryStorage());
  await expect(provider.linkExistingAccount!('legacy@example.test', 'synthetic-password')).rejects.toMatchObject({ diagnosticCode: 'verified_email_required_for_link' });
  expect(mockFetch).not.toHaveBeenCalled();
});

test('an SDK account change invalidates the previous profile and notifies the account boundary', async () => {
  const provider = createFirebaseProvider(config, memoryStorage());
  const invalidated = jest.fn();
  provider.subscribeSignedOut!(invalidated);
  await provider.restore();
  mockAuth.currentUser = { ...mockUser, uid: 'firebase-two' };
  mockObserver(mockAuth.currentUser as unknown as User);
  expect(invalidated).toHaveBeenCalledTimes(1);
  expect(() => provider.profile(canonical)).toThrow('invalidCredentials');
});

test('logout prevents a late bridge response from accepting a session', async () => {
  let finish!: (result: Response) => void;
  mockFetch.mockReturnValueOnce(new Promise<Response>(resolve => { finish = resolve; }));
  const provider = createFirebaseProvider(config, memoryStorage());
  const attempt = provider.restore();
  const rejected = expect(attempt).rejects.toMatchObject({ diagnosticCode: 'operation_cancelled' });
  await new Promise<void>(resolve => setTimeout(resolve, 0));
  await provider.signOut();
  finish(response(session));
  await rejected;
  expect(() => provider.profile(canonical)).toThrow();
});

test.each(['networkFailure', 'rateLimited'] as const)('a transient Firebase %s during refresh preserves the verified session for retry', async issue => {
  const provider = createFirebaseProvider(config, memoryStorage());
  const transport = jest.fn(async () => response(canonical));
  const client = new CloudAuthClient({ enabled: true, url: config.supabaseUrl, key: config.supabaseKey }, memoryStorage(), transport, undefined, undefined, provider);
  await client.optIn();
  await client.restore();
  jest.spyOn(provider, 'refresh').mockRejectedValueOnce(new AuthFlowError(issue, 'firebase_token', 'synthetic_transient'));
  await expect(client.refresh()).rejects.toMatchObject({ issue });
  expect(client.getStatus().user?.id).toBe(canonical.id);
  expect(mockSignOut).not.toHaveBeenCalled();
  await expect(client.refresh()).resolves.toBeUndefined();
});
