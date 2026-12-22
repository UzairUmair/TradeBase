import { AuthError, CloudAuthClient, type CloudTransport } from './client';
import { cloudApiOrigin, parseAccountCloudConfig, parseWorkerCloudConfig } from './config';
import { FirebaseAuthProvider } from './firebase';
import { memoryStorage } from './storage';

const config = { apiKey: 'synthetic-key', projectId: 'tradebase-5a52c', supabaseUrl: 'https://rkwkthhdjbxkmypsvbic.supabase.co', supabaseKey: 'synthetic-public', googleCallback: 'https://app.example.invalid/auth-callback' };
const canonical = 'a1000000-0000-4000-8000-000000000001';
const data = { access_token: 'synthetic-access', refresh_token: 'synthetic-data-refresh', expires_in: 3600, user: { id: canonical } };
const identity = { idToken: 'synthetic-id', refreshToken: 'synthetic-firebase-refresh', localId: 'firebase-subject' };
const googleUrl = `https://accounts.google.com/o/oauth2/auth?client_id=synthetic.apps.googleusercontent.com&response_type=code&redirect_uri=${encodeURIComponent(config.googleCallback)}&state=synthetic-state`;
const reply = (body: unknown, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => body }) as Response;
const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
};
function fixture() {
  const storage = memoryStorage();
  let verified = true;
  const transport = jest.fn<ReturnType<CloudTransport>, Parameters<CloudTransport>>(async (url) => {
    if (url.includes('accounts:lookup')) return reply({ users: [{ localId: identity.localId, email: 'synthetic@example.invalid', emailVerified: verified, providerUserInfo: [{ providerId: 'password' }] }] });
    if (url.includes('accounts:createAuthUri')) return reply({ authUri: googleUrl, sessionId: 'synthetic-session-proof', providerId: 'google.com' });
    if (url.includes('accounts:signInWithIdp')) return reply({ ...identity, providerId: 'google.com' });
    if (url.includes('securetoken.googleapis.com')) return reply({ id_token: identity.idToken, refresh_token: 'rotated-refresh', user_id: identity.localId });
    if (url.endsWith('/firebase-session')) return reply(data);
    return reply(identity);
  });
  const google = { getIdToken: jest.fn(async () => 'synthetic-google-id'), clearCredentialState: jest.fn(async () => {}) };
  const provider = new FirebaseAuthProvider(config, storage, google, transport);
  return { storage, transport, provider, google, setVerified: (next: boolean) => { verified = next; } };
}

test('verified Firebase sign-in exchanges a canonical UUID and persists only Firebase refresh credentials', async () => {
  const h = fixture();
  expect(await h.provider.authenticate('synthetic@example.invalid', 'password', false)).toEqual(data);
  const saved = JSON.parse((await h.storage.read())!);
  expect(saved).toEqual({ project: config.projectId, uid: identity.localId, refresh: identity.refreshToken });
  expect(h.provider.profile({ id: canonical }).id).toBe(canonical);
  expect(h.transport.mock.calls.find(([url]) => url.endsWith('/firebase-session'))?.[1]?.headers).toMatchObject({ Authorization: `Bearer ${identity.idToken}` });
});

test('the Worker receives the Firebase exchange and opaque authenticated requests while SQLite keeps its existing scope', async () => {
  const workerUrl = 'https://tradebase-worker.example.invalid';
  const cloud = parseWorkerCloudConfig({ workerUrl });
  if (!cloud.enabled) throw new Error(cloud.reason);
  const firebaseTransport = jest.fn<ReturnType<CloudTransport>, Parameters<CloudTransport>>(async (url) => {
    if (url.includes('accounts:lookup')) return reply({ users: [{ localId: identity.localId, email: 'synthetic@example.invalid' }] });
    return reply(url.endsWith('/firebase-session') ? data : identity);
  });
  const provider = new FirebaseAuthProvider({ ...config, supabaseUrl: cloudApiOrigin(cloud), supabaseKey: cloud.key, workerBackend: true },
    memoryStorage(), undefined, firebaseTransport);
  const transport = jest.fn<ReturnType<CloudTransport>, Parameters<CloudTransport>>()
    .mockResolvedValueOnce(reply({ id: canonical })).mockResolvedValueOnce(reply({})).mockResolvedValueOnce(reply({}, 204));
  const client = new CloudAuthClient(cloud, memoryStorage(), transport, undefined, undefined, provider);
  await client.optIn();
  await expect(client.authenticate('synthetic@example.invalid', 'password')).resolves.toBe('signed-in');
  const scope = client.captureAccount();
  expect(scope).toMatchObject({ userId: canonical, url: config.supabaseUrl });
  await client.requestSyncRpc(scope, 'sync_command_receipt', {}, new AbortController().signal);
  const revision = await client.preparePilotSession(scope);
  const input = { operationId: 'op', businessId: 'business', deviceId: 'reader', snapshotId: 'snap',
    expectedGeneration: '2', expectedFrontier: '8', confirmedPreviousDevice: 'writer', deviceKey: 'a'.repeat(64) };
  const signal = new AbortController().signal;
  await expect(client.requestBillingReplacement(scope, input, signal, revision + 1)).rejects.toThrow('session changed');
  await expect(client.requestBillingReplacement({ ...scope, userId: 'other' }, input, signal, revision)).rejects.toThrow('account changed');
  transport.mockResolvedValueOnce(reply({}, 204));
  await client.requestBillingReplacement(scope, input, signal, revision);
  expect(JSON.parse(String(transport.mock.calls[2][1]?.body))).toEqual(input);
  await client.signOut();
  expect(firebaseTransport.mock.calls.map(([url]) => url)).toContain(`${workerUrl}/functions/v1/firebase-session`);
  expect(transport.mock.calls.map(([url]) => url)).toEqual([
    `${workerUrl}/auth/v1/user`, `${workerUrl}/rest/v1/rpc/sync_command_receipt`,
    `${workerUrl}/recovery/v2/replace-billing`, `${workerUrl}/auth/v1/logout?scope=local`,
  ]);
  expect(transport.mock.calls[1][1]?.headers).toMatchObject({ Authorization: `Bearer ${data.access_token}` });
  expect(parseAccountCloudConfig({ workerUrl: `${workerUrl}/wrong-path`, url: config.supabaseUrl, key: 'sb_publishable_fixture' }).enabled).toBe(false);
});

test('application configuration requires a real Worker origin and does not use legacy settings', () => {
  const oldConfig = { url: config.supabaseUrl, key: 'sb_publishable_fixture' };
  expect(parseWorkerCloudConfig({ ...oldConfig, enabled: 'true' }).enabled).toBe(false);
  expect(parseWorkerCloudConfig({ workerUrl: config.supabaseUrl }).enabled).toBe(false);
  expect(parseWorkerCloudConfig({ workerUrl: 'https://legacy.supabase.co.' }).enabled).toBe(false);
  expect(parseWorkerCloudConfig({ workerUrl: 'https://worker.example.invalid', enabled: 'false' }).enabled).toBe(false);
  expect(parseWorkerCloudConfig({ workerUrl: 'http://localhost:8787' }, true).enabled).toBe(true);
});

test('unverified signup exchanges its identity without sending verification', async () => {
  const h = fixture(); h.setVerified(false);
  expect(await h.provider.authenticate('synthetic@example.invalid', 'password', true, 'Synthetic')).toEqual(data);
  expect(h.provider.profile({ id: canonical }).emailConfirmedAt).toBeUndefined();
  expect(await h.provider.restore()).toEqual(data);
  expect(h.transport.mock.calls.filter(([url]) => url.includes('sendOobCode'))).toHaveLength(0);
});

test('unverified existing-account linking cannot later restore into a newly provisioned UUID', async () => {
  const h = fixture(); h.setVerified(false);
  await expect(h.provider.authenticate('synthetic@example.invalid', 'password', false, undefined, { email: 'previous@example.invalid', password: 'previous-password' })).rejects.toThrow(/Confirm your Firebase email/);
  expect(await h.storage.read()).toBeNull();
  h.setVerified(true);
  expect(await h.provider.restore()).toBeNull();
  expect(h.transport.mock.calls.some(([url]) => url.endsWith('/firebase-session'))).toBe(false);
});

test('failed existing-account proof clears Firebase credentials before restoration', async () => {
  const h = fixture();
  const original = h.transport.getMockImplementation()!;
  h.transport.mockImplementation((url, init) => url.includes('/token?grant_type=password') ? Promise.resolve(reply({}, 401)) : original(url, init));
  await expect(h.provider.authenticate('synthetic@example.invalid', 'password', false, undefined, { email: 'previous@example.invalid', password: 'wrong-password' })).rejects.toBeInstanceOf(AuthError);
  expect(await h.storage.read()).toBeNull();
  expect(await h.provider.restore()).toBeNull();
});

test('native-style restoration rotates Firebase credentials before exchanging data access', async () => {
  const h = fixture(); await h.provider.authenticate('synthetic@example.invalid', 'password', false);
  expect(await h.provider.restore()).toEqual(data);
  expect(JSON.parse((await h.storage.read())!).refresh).toBe('rotated-refresh');
  expect(h.transport.mock.calls.filter(([url]) => url.includes('/token?'))).toHaveLength(1);
});

test('revoked refresh clears persisted identity while a network failure preserves it for retry', async () => {
  for (const status of [400, 0]) {
    const h = fixture(); await h.provider.authenticate('synthetic@example.invalid', 'password', false);
    if (status) h.transport.mockResolvedValueOnce(reply({}, status));
    else h.transport.mockRejectedValueOnce(new Error('private transport details'));
    await expect(h.provider.refresh()).rejects.toBeInstanceOf(AuthError);
    expect(await h.storage.read()).toEqual(status ? null : expect.any(String));
  }
});

test('refresh cannot switch Firebase subject', async () => {
  const h = fixture(); await h.provider.authenticate('synthetic@example.invalid', 'password', false);
  h.transport.mockResolvedValueOnce(reply({ id_token: 'other', refresh_token: 'other', user_id: 'another-account' }));
  await expect(h.provider.refresh()).rejects.toBeInstanceOf(AuthError);
  expect(await h.storage.read()).toBeNull();
});

test('logout during authentication prevents delayed credentials and data access', async () => {
  const h = fixture(); const pending = deferred<Response>(); const started = deferred<void>();
  h.transport.mockImplementationOnce(async () => { started.resolve(); return pending.promise; });
  const login = h.provider.authenticate('synthetic@example.invalid', 'password', false);
  const rejected = expect(login).rejects.toThrow(/cancelled/);
  await started.promise; await h.provider.signOut(); pending.resolve(reply(identity)); await rejected;
  expect(await h.storage.read()).toBeNull();
  expect(h.transport).toHaveBeenCalledTimes(1);
});

test('Google sign-in verifies the returned Firebase account before canonical exchange', async () => {
  const h = fixture(); expect(await h.provider.signInWithGoogle()).toEqual(data);
  expect(h.google.getIdToken).toHaveBeenCalledTimes(1);
  expect(h.transport.mock.calls.map(([url]) => url.split('?')[0])).toEqual([
    'https://identitytoolkit.googleapis.com/v1/accounts:signInWithIdp',
    'https://identitytoolkit.googleapis.com/v1/accounts:lookup',
    `${config.supabaseUrl}/functions/v1/firebase-session`,
  ]);
  const request = JSON.parse(h.transport.mock.calls[0][1]!.body as string);
  expect(request).toMatchObject({
    requestUri: `https://${config.projectId}.firebaseapp.com/__/auth/handler`,
    returnSecureToken: true, returnIdpCredential: false,
  });
  expect(Object.fromEntries(new URLSearchParams(request.postBody))).toEqual({
    id_token: 'synthetic-google-id', providerId: 'google.com',
  });
  expect(h.transport.mock.calls[2][1]?.headers).toMatchObject({ Authorization: `Bearer ${identity.idToken}` });
  expect(JSON.parse((await h.storage.read())!)).toEqual({
    project: config.projectId, uid: identity.localId, refresh: identity.refreshToken,
  });
});

test('Google account conflicts cannot provision a canonical account or save credentials', async () => {
  const h = fixture();
  h.transport.mockResolvedValueOnce(reply({ ...identity, providerId: 'google.com', needConfirmation: true }));
  await expect(h.provider.signInWithGoogle()).rejects.toMatchObject({ issue: 'invalidCredentials', stage: 'firebase_result' });
  expect(h.transport).toHaveBeenCalledTimes(1);
  expect(await h.storage.read()).toBeNull();
});

test('logout invalidates a late native Google account selection before Firebase exchange', async () => {
  const h = fixture();
  const token = deferred<string>();
  const started = deferred<void>();
  h.google.getIdToken.mockImplementationOnce(() => { started.resolve(); return token.promise; });
  const login = h.provider.signInWithGoogle();
  const rejected = expect(login).rejects.toThrow('Authentication cancelled');
  await started.promise;
  await h.provider.signOut();
  token.resolve('late-google-credential');
  await rejected;
  expect(h.google.clearCredentialState).toHaveBeenCalledTimes(1);
  expect(h.transport).not.toHaveBeenCalled();
  expect(await h.storage.read()).toBeNull();
});

test('an interactive bridge failure preserves Firebase refresh credentials for a sanitized retry', async () => {
  const h = fixture();
  const original = h.transport.getMockImplementation()!;
  h.transport.mockImplementation((url, init) => url.endsWith('/firebase-session') ? Promise.resolve(reply({}, 503)) : original(url, init));
  await expect(h.provider.authenticate('synthetic@example.invalid', 'password', false)).rejects.toMatchObject({
    issue: 'accountSetupFailed', stage: 'canonical_identity', diagnosticCode: 'firebase_bridge_failed', status: 503,
  });
  expect(JSON.parse((await h.storage.read())!)).toEqual({
    project: config.projectId, refresh: identity.refreshToken, uid: identity.localId,
  });
  h.transport.mockImplementation(original);
  await expect(h.provider.restore()).resolves.toEqual(data);
});

test('logout during the Google bridge exchange rejects its late session and clears saved Firebase credentials', async () => {
  const h = fixture();
  const bridge = deferred<Response>();
  const started = deferred<void>();
  const original = h.transport.getMockImplementation()!;
  h.transport.mockImplementation((url, init) => {
    if (!url.endsWith('/firebase-session')) return original(url, init);
    started.resolve();
    return bridge.promise;
  });
  const login = h.provider.signInWithGoogle();
  const rejected = expect(login).rejects.toThrow('Authentication cancelled');
  await started.promise;
  expect(await h.storage.read()).not.toBeNull();
  await h.provider.signOut();
  bridge.resolve(reply(data));
  await rejected;
  expect(await h.storage.read()).toBeNull();
  expect(() => h.provider.profile({ id: canonical })).toThrow(AuthError);
});

test('a stale refresh failure cannot clear credentials from a newer sign-in', async () => {
  const h = fixture(); await h.provider.authenticate('synthetic@example.invalid', 'password', false);
  const pending = deferred<Response>(); const started = deferred<void>();
  h.transport.mockImplementationOnce(async () => { started.resolve(); return pending.promise; });
  const refreshing = h.provider.refresh();
  const rejected = expect(refreshing).rejects.toBeInstanceOf(AuthError);
  await started.promise;
  await h.provider.authenticate('synthetic@example.invalid', 'password', false);
  pending.resolve(reply({}, 400)); await rejected;
  expect(JSON.parse((await h.storage.read())!).refresh).toBe(identity.refreshToken);
});

test('Google code exchange binds the callback to its original Firebase session proof', async () => {
  const h = fixture(); expect(await h.provider.beginGoogleSignIn()).toBe(googleUrl);
  const callback = `${config.googleCallback}?state=synthetic-state&code=synthetic-google-code`;
  expect(await h.provider.completeGoogleSignIn(callback)).toEqual(data);
  const request = h.transport.mock.calls.find(([url]) => url.includes('signInWithIdp'));
  expect(JSON.parse(request![1]!.body as string)).toMatchObject({ requestUri: callback, sessionId: 'synthetic-session-proof' });
  await expect(h.provider.completeGoogleSignIn(callback)).rejects.toThrow(/again/);
});

test.each([
  'https://untrusted.invalid/auth-callback?state=synthetic-state&code=test',
  `${config.googleCallback}?state=wrong&code=test`,
  `${config.googleCallback}?state=synthetic-state&state=synthetic-state&code=test`,
  `${config.googleCallback}?state=synthetic-state&code=test#access_token=secret`,
])('Google rejects an unbound or malformed callback before credential exchange', async callback => {
  const h = fixture(); await h.provider.beginGoogleSignIn();
  await expect(h.provider.completeGoogleSignIn(callback)).rejects.toThrow();
  expect(h.transport.mock.calls.some(([url]) => url.includes('signInWithIdp'))).toBe(false);
});

test('cancelled Google sign-in cannot be resumed or reopened', async () => {
  const h = fixture(); await h.provider.beginGoogleSignIn(); await h.provider.signOut();
  expect(() => h.provider.validateGoogleUrl(googleUrl)).toThrow();
  await expect(h.provider.completeGoogleSignIn(`${config.googleCallback}?state=synthetic-state&code=test`)).rejects.toThrow();
});

test('email confirmation waits for verification and then exchanges the same Firebase subject', async () => {
  const h = fixture(); h.setVerified(false);
  await h.provider.authenticate('synthetic@example.invalid', 'password', true);
  await expect(h.provider.checkEmailConfirmation()).rejects.toThrow(/Confirm your email/);
  expect(await h.storage.read()).not.toBeNull();
  h.setVerified(true);
  expect(await h.provider.checkEmailConfirmation()).toEqual(data);
});

test('password recovery checks action type and email before submitting a new password', async () => {
  const h = fixture();
  h.transport.mockResolvedValueOnce(reply({ email: 'someone-else@example.invalid', requestType: 'PASSWORD_RESET' }));
  await expect(h.provider.completePasswordRecovery('synthetic@example.invalid', 'synthetic-action-code', 'new-password')).rejects.toThrow(/does not match/);
  expect(h.transport).toHaveBeenCalledTimes(1);
  h.transport.mockResolvedValueOnce(reply({ email: 'synthetic@example.invalid', requestType: 'PASSWORD_RESET' }))
    .mockResolvedValueOnce(reply({ email: 'synthetic@example.invalid' }));
  await expect(h.provider.completePasswordRecovery('synthetic@example.invalid', 'synthetic-action-code', 'new-password')).resolves.toBeUndefined();
  expect(await h.storage.read()).toBeNull();
});

test('verification action completes before refreshing and exchanging business access', async () => {
  const h = fixture(); h.setVerified(false);
  await h.provider.authenticate('synthetic@example.invalid', 'password', false);
  h.transport.mockResolvedValueOnce(reply({ email: 'synthetic@example.invalid' }));
  h.setVerified(true);
  await expect(h.provider.completeEmailVerification('synthetic-action-code')).resolves.toEqual(data);
});

test('password-reset link cannot be submitted as an email-verification action', async () => {
  const h = fixture(); await h.provider.authenticate('synthetic@example.invalid', 'password', false);
  h.transport.mockClear();
  const link = `https://tradebase-5a52c.firebaseapp.com/__/auth/action?mode=resetPassword&apiKey=synthetic-key&oobCode=synthetic-action-code`;
  await expect(h.provider.completeEmailVerification(link)).rejects.toThrow('account action link');
  expect(h.transport).not.toHaveBeenCalled();
});

test('Google redirect resumes its short-lived transaction in a fresh tab runtime', async () => {
  const transaction = memoryStorage();
  const original = new FirebaseAuthProvider(config, memoryStorage(), undefined, fixture().transport, transaction);
  await original.beginGoogleSignIn();
  const resumed = new FirebaseAuthProvider(config, memoryStorage(), undefined, fixture().transport, transaction);
  expect(await resumed.resumeGoogleSignIn()).toBe(true);
  await expect(resumed.completeGoogleSignIn(`${config.googleCallback}?state=synthetic-state&code=synthetic-google-code`)).resolves.toEqual(data);
  expect(await transaction.read()).toBeNull();
});

test('Google redirect refuses expired or mismatched transaction and clears it', async () => {
  const transaction = memoryStorage();
  await transaction.write(JSON.stringify({ sessionId: 'synthetic-session', state: 'different-state', url: googleUrl, expires: Date.now() - 1 }));
  const h = fixture();
  const resumed = new FirebaseAuthProvider(config, memoryStorage(), undefined, h.transport, transaction);
  expect(await resumed.resumeGoogleSignIn()).toBe(false);
  expect(await transaction.read()).toBeNull();
  expect(h.transport).not.toHaveBeenCalled();
});

test('existing account linking occurs before provisioning and sends both verified proofs', async () => {
  const h = fixture();
  h.transport.mockImplementation(async url => {
    if (url.includes('accounts:lookup')) return reply({ users: [{ localId: identity.localId, email: 'synthetic@example.invalid', emailVerified: true }] });
    if (url.includes('/token?grant_type=password')) return reply({ access_token: 'synthetic-previous-access' });
    if (url.endsWith('/firebase-session')) return reply(data);
    return reply(identity);
  });
  await h.provider.authenticate('synthetic@example.invalid', 'password', false, undefined, { email: 'previous@example.invalid', password: 'previous-password' });
  const calls = h.transport.mock.calls.filter(([url]) => url.endsWith('/firebase-session'));
  expect(calls).toHaveLength(1);
  expect(JSON.parse(calls[0][1]!.body as string)).toEqual({ action: 'link', supabaseAccessToken: 'synthetic-previous-access' });
  expect(h.transport.mock.calls.find(([url]) => url.includes('/token?grant_type=password'))![1]!.headers).toMatchObject({ apikey: config.supabaseKey });
});

test('Cloud client never persists Supabase refresh credentials for an external identity', async () => {
  const h = fixture(); const legacyStorage = memoryStorage();
  const backend = jest.fn(async () => reply({ id: canonical, email: 'opaque@firebase.tradebase.invalid' }));
  const client = new CloudAuthClient({ enabled: true, url: config.supabaseUrl, key: config.supabaseKey }, legacyStorage, backend, undefined, undefined, h.provider);
  await client.optIn(); await client.authenticate('synthetic@example.invalid', 'password');
  expect(await legacyStorage.read()).toBeNull();
  expect(client.getStatus().user).toMatchObject({ id: canonical, email: 'synthetic@example.invalid' });
  const providerRefresh = jest.spyOn(h.provider, 'refresh');
  await client.refresh(); expect(providerRefresh).toHaveBeenCalledTimes(1);
  expect(backend.mock.calls).toHaveLength(2);
});

test('Cloud client rejects a backend session whose user differs from the bridge UUID', async () => {
  const h = fixture();
  const client = new CloudAuthClient({ enabled: true, url: config.supabaseUrl, key: config.supabaseKey }, memoryStorage(), async () => reply({ id: 'different-account' }), undefined, undefined, h.provider);
  await client.optIn();
  await expect(client.authenticate('synthetic@example.invalid', 'password')).rejects.toMatchObject({ issue: 'accountSetupFailed', diagnosticCode: 'canonical_session_rejected' });
  expect(client.getStatus().user).toBeNull();
});

test('one temporary bridge and account verification failure recover without restarting sign-in', async () => {
  const h = fixture();
  const send = h.transport.getMockImplementation()!;
  let exchanges = 0;
  h.transport.mockImplementation((url, init) => {
    if (url.endsWith('/firebase-session') && ++exchanges === 1) return Promise.resolve(reply({}, 503));
    return send(url, init);
  });
  const backend = jest.fn<ReturnType<CloudTransport>, Parameters<CloudTransport>>()
    .mockRejectedValueOnce(new Error('temporary connection interruption'))
    .mockResolvedValueOnce(reply({ id: canonical }));
  const client = new CloudAuthClient({ enabled: true, url: config.supabaseUrl, key: config.supabaseKey },
    memoryStorage(), backend, undefined, undefined, h.provider);
  await client.optIn();
  await expect(client.authenticate('synthetic@example.invalid', 'password')).resolves.toBe('signed-in');
  expect(exchanges).toBe(2);
  expect(backend).toHaveBeenCalledTimes(2);
  expect(h.transport.mock.calls.filter(([url]) => url.includes('signInWithPassword'))).toHaveLength(1);
});

test.each(['signInWithPassword', 'lookup'])('Firebase %s retries a transient connection interruption once', async endpoint => {
  const h = fixture();
  const send = h.transport.getMockImplementation()!;
  let attempts = 0;
  h.transport.mockImplementation((url, init) => {
    if (url.includes('accounts:' + endpoint) && ++attempts === 1) return Promise.reject(new Error('Network request failed'));
    return send(url, init);
  });
  await expect(h.provider.authenticate('synthetic@example.invalid', 'password', false)).resolves.toEqual(data);
  expect(attempts).toBe(2);
});

test.each([['invalid password', false, 400], ['rate limited', false, 429], ['ambiguous signup', true, 503]] as const)(
  'Firebase does not resend an authentication request after %s',
  async (_case, signup, status) => {
    const h = fixture();
    h.transport.mockResolvedValueOnce(reply({}, status));
    await expect(h.provider.authenticate('synthetic@example.invalid', 'password', signup)).rejects.toMatchObject({ status });
    expect(h.transport).toHaveBeenCalledTimes(1);
  },
);
