/// <reference types="jest" />
import { CloudAuthClient, recoveryCallback } from './client';
import { parseCloudConfig, type CloudConfig } from './config';
import { memoryStorage, nativeCredentialStorage } from './storage';
import { createAttachmentTransport } from './attachments/authTransport';

const config: CloudConfig = { enabled: true, url: 'http://127.0.0.1:54321', key: 'sb_publishable_test' };
const token = { access_token: 'private-access', refresh_token: 'private-refresh', expires_in: 3600 };
const user = { id: 'server-user', email: 'synthetic@example.test' };
const reply = (body: unknown, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => body }) as Response;
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}
function fixture() {
  const storage = memoryStorage();
  const fetcher = jest.fn<ReturnType<typeof fetch>, Parameters<typeof fetch>>();
  const client = new CloudAuthClient(config, storage, fetcher);
  const login = async () => {
    await client.optIn();
    fetcher.mockResolvedValueOnce(reply(token)).mockResolvedValueOnce(reply(user));
    await client.authenticate(user.email, 'synthetic-password');
  };
  return { storage, fetcher, client, login };
}

test('sync transport has fixed controlled endpoints and rejects arbitrary commands, unsafe integers and stale accounts before HTTP', async () => {
  const f = fixture(); await f.login(); f.fetcher.mockClear();
  const scope = f.client.captureAccount();
  const input = { businessId: '11111111-1111-4111-8111-111111111111', operationId: '22222222-2222-4222-8222-222222222222' };
  const signal = new AbortController().signal;
  for (const command of ['journal_insert', 'stock_balances', '/rest/v1/businesses']) await expect(f.client.requestSyncCommand(scope, { ...input, command, payload: {} }, signal)).rejects.toThrow('Unsupported');
  await expect(f.client.requestSyncCommand(scope, { ...input, command: 'expense', payload: { amount_minor: 0.1 } }, signal)).rejects.toThrow('safe integers');
  await expect(f.client.requestSyncCommand({ ...scope, userId: 'other' }, input, signal)).rejects.toThrow('account changed');
  expect(f.fetcher).not.toHaveBeenCalled();
  f.fetcher.mockResolvedValue(reply({}));
  await f.client.requestSyncCommand(scope, { ...input, command: 'expense', payload: { amount_minor: 100 } }, signal);
  await f.client.requestSyncCommand(scope, input, signal);
  expect(f.fetcher.mock.calls[0][0]).toBe(`${config.enabled && config.url}/rest/v1/rpc/post_command`);
  expect(f.fetcher.mock.calls[1][0]).toContain(`/rest/v1/operations?business_id=eq.${input.businessId}&id=eq.${input.operationId}&select=`);
  expect(f.fetcher.mock.calls[0][1]).toMatchObject({ method: 'POST', credentials: 'omit', redirect: 'error' });
});

test('sync attempt cancellation still aborts transport after response headers arrive', async () => {
  const f = fixture(); await f.login(); f.fetcher.mockClear();
  f.fetcher.mockResolvedValue(reply([]));
  const attempt = new AbortController();
  await f.client.requestSyncCommand(f.client.captureAccount(), { businessId: '11111111-1111-4111-8111-111111111111', operationId: '22222222-2222-4222-8222-222222222222' }, attempt.signal);
  const httpSignal = f.fetcher.mock.calls[0][1]!.signal!;
  expect(httpSignal.aborted).toBe(false);
  attempt.abort();
  expect(httpSignal.aborted).toBe(true);
});

test('versioned sync RPC is allowlisted, exact-account scoped and cancellable after headers', async () => {
  const f = fixture(); await f.login(); f.fetcher.mockClear();
  const scope = f.client.captureAccount(); const attempt = new AbortController();
  await expect(f.client.requestSyncRpc(scope, 'arbitrary_write' as never, {}, attempt.signal)).rejects.toThrow('Invalid');
  await expect(f.client.requestSyncRpc({ ...scope, userId: 'other' }, 'sync_post_command', {}, attempt.signal)).rejects.toThrow('account changed');
  await expect(f.client.requestSyncRpc(scope, 'sync_post_command', { amount: 1.2 }, attempt.signal)).rejects.toThrow('safe integers');
  expect(f.fetcher).not.toHaveBeenCalled();
  f.fetcher.mockResolvedValue(reply({}));
  await f.client.requestSyncRpc(scope, 'sync_command_receipt', { business_id: 'synthetic' }, attempt.signal);
  expect(f.fetcher.mock.calls[0][0]).toBe(`${config.enabled && config.url}/rest/v1/rpc/sync_command_receipt`);
  const httpSignal = f.fetcher.mock.calls[0][1]!.signal!;
  expect(httpSignal.aborted).toBe(false); attempt.abort(); expect(httpSignal.aborted).toBe(true);
});

test('default browser transport invokes fetch without binding it to the client', async () => {
  const original = globalThis.fetch;
  const receivers: unknown[] = [];
  const responses = [reply(token), reply(user)];
  globalThis.fetch = function (this: unknown) {
    receivers.push(this);
    if (this instanceof CloudAuthClient) throw new TypeError('Illegal invocation');
    return Promise.resolve(responses.shift()!);
  };
  try {
    const client = new CloudAuthClient(config, memoryStorage());
    await client.optIn();
    await expect(client.authenticate(user.email, 'synthetic-password')).resolves.toBe('signed-in');
    expect(receivers).toHaveLength(2);
    expect(receivers.every(receiver => !(receiver instanceof CloudAuthClient))).toBe(true);
  } finally { globalThis.fetch = original; }
});

test('disabled and unconfigured clients perform no HTTP requests or session writes', async () => {
  for (const disabled of [parseCloudConfig({}), parseCloudConfig({ enabled: 'true' }), parseCloudConfig({ enabled: 'TRUE', url: 'http://localhost:54321', key: 'sb_publishable_test' }, true)]) {
    const fetcher = jest.fn();
    const storage = { read: jest.fn(), write: jest.fn(), clear: jest.fn(async () => undefined) };
    const client = new CloudAuthClient(disabled, storage, fetcher);
    await expect(client.optIn()).rejects.toThrow();
    await expect(client.authenticate('a@b.test', 'password')).rejects.toThrow();
    await expect(client.restore()).rejects.toThrow();
    expect(() => client.refresh()).toThrow();
    await expect(client.getUser()).rejects.toThrow();
    await expect(client.requestPasswordRecovery('a@b.test')).rejects.toThrow();
    await expect(client.completePasswordRecovery('a@b.test', '123456', 'password')).rejects.toThrow();
    await expect(client.confirmSignup('a@b.test', '123456')).rejects.toThrow();
    await expect(client.requestSignupConfirmation('a@b.test')).rejects.toThrow();
    await expect(client.requestAuthorized({ url: 'http://127.0.0.1:54321', userId: 'actor', revision: 0 }, '/rest/v1/rpc/finalize_attachment', { method: 'POST' })).rejects.toThrow();
    expect(fetcher).not.toHaveBeenCalled();
    expect(storage.write).not.toHaveBeenCalled();
    expect(storage.read).not.toHaveBeenCalled();
    expect(client.getStatus()).toEqual({ optedIn: false, user: null });
  }
});

test('configuration rejects secret keys, privileged JWTs, malformed JWTs and unintended hosted URLs', () => {
  const env = { enabled: 'true', url: 'http://localhost:54321', key: 'sb_publishable_test' };
  expect(parseCloudConfig(env, true).enabled).toBe(true);
  expect(parseCloudConfig(env, false).enabled).toBe(false);
  expect(parseCloudConfig({ ...env, url: 'https://isolated.supabase.co' }, true).enabled).toBe(false);
  expect(parseCloudConfig({ ...env, url: 'https://isolated.supabase.co', allowHosted: 'true' }).enabled).toBe(true);
  for (const key of ['sb_secret_x', 'a.eyJyb2xlIjoic2VydmljZV9yb2xlIn0.b', 'a.eyJyb2xlIjoiYXV0aGVudGljYXRlZCJ9.b', 'a.broken.b']) { // gitleaks:allow -- deliberately unsigned JWT fixtures
    expect(parseCloudConfig({ ...env, key }, true).enabled).toBe(false);
  }
  expect(parseCloudConfig({ ...env, key: 'a.eyJyb2xlIjoiYW5vbiJ9.b' }, true).enabled).toBe(true); // gitleaks:allow -- deliberately unsigned anon fixture
});

test('opt-in is manual and does not read storage or issue a request', async () => {
  const storage = { read: jest.fn(), write: jest.fn(), clear: jest.fn() };
  const fetcher = jest.fn();
  const client = new CloudAuthClient(config, storage, fetcher);
  await client.optIn();
  expect(fetcher).not.toHaveBeenCalled();
  expect(storage.read).not.toHaveBeenCalled();
  expect(storage.write).not.toHaveBeenCalled();
});

test('token responses require server verification and never expose tokens through status', async () => {
  const { login, client, storage, fetcher } = fixture();
  await login();
  expect(fetcher.mock.calls.map(([url]) => url)).toEqual([`${config.enabled && config.url}/auth/v1/token?grant_type=password`, `${config.enabled && config.url}/auth/v1/user`]);
  expect(client.getStatus().user).toEqual(user);
  expect(JSON.stringify(client.getStatus())).not.toContain('private-');
  expect(await storage.read()).not.toContain('private-access');
});

test('bad credentials, malformed sessions and invalid server users never create phantom sessions', async () => {
  for (const response of [reply({ error: 'private-refresh' }, 400), reply({}), reply({ ...token, expires_in: 0 }), reply(token)]) {
    const { client, fetcher, storage } = fixture();
    await client.optIn();
    fetcher.mockResolvedValueOnce(response).mockResolvedValueOnce(reply({ error: 'private-access' }, 401));
    await expect(client.authenticate(user.email, 'password')).rejects.not.toThrow('private-');
    expect(client.getStatus().user).toBeNull();
    expect(await storage.read()).toBeNull();
  }
});

test('email confirmation signup has no verified session', async () => {
  const { client, fetcher, storage } = fixture();
  await client.optIn();
  fetcher.mockResolvedValueOnce(reply(user));
  await expect(client.authenticate(user.email, 'password', true)).resolves.toBe('confirmation-required');
  expect(client.getStatus().user).toBeNull();
  expect(await storage.read()).toBeNull();
});

test('concurrent refresh is singleflight and logout cancels a late token response', async () => {
  const { login, client, fetcher, storage } = fixture();
  await login();
  const pending = deferred<Response>();
  fetcher.mockReturnValueOnce(pending.promise).mockResolvedValueOnce(reply({}, 204));
  const first = client.refresh();
  const second = client.refresh();
  expect(second).toBe(first);
  const rejection = expect(first).rejects.toThrow('cancelled');
  await client.signOut();
  pending.resolve(reply(token));
  await rejection;
  expect(await storage.read()).toBeNull();
  expect(client.getStatus().user).toBeNull();
  expect(fetcher.mock.calls.filter(([url]) => String(url).includes('grant_type=refresh_token'))).toHaveLength(1);
});

test('logout queues secure deletion behind an in-flight credential write', async () => {
  const values = new Map<string, string>();
  const blockedWrite = deferred<void>();
  let shouldBlock = false;
  const writeStarted = deferred<void>();
  const secure = {
    getItemAsync: jest.fn(async (key: string) => values.get(key) ?? null),
    setItemAsync: jest.fn(async (key: string, value: string) => { if (shouldBlock) { writeStarted.resolve(); await blockedWrite.promise; } values.set(key, value); }),
    deleteItemAsync: jest.fn(async (key: string) => { values.delete(key); }),
  };
  const fetcher = jest.fn<ReturnType<typeof fetch>, Parameters<typeof fetch>>().mockResolvedValueOnce(reply(token)).mockResolvedValueOnce(reply(user));
  const client = new CloudAuthClient(config, nativeCredentialStorage(secure), fetcher);
  await client.optIn();
  await client.authenticate(user.email, 'password');
  shouldBlock = true;
  fetcher.mockResolvedValueOnce(reply(token)).mockResolvedValueOnce(reply(user)).mockResolvedValueOnce(reply({}, 204));
  const refreshing = client.refresh();
  const rejected = expect(refreshing).rejects.toThrow('cancelled');
  await writeStarted.promise;
  const logout = client.signOut();
  blockedWrite.resolve();
  await Promise.all([logout, rejected]);
  expect(values.size).toBe(0);
  expect(client.getStatus().user).toBeNull();
});

test('manual restore rotates native credentials and re-verifies; wrong project never sends token', async () => {
  const { storage, fetcher, client } = fixture();
  await storage.write(JSON.stringify({ url: 'https://other.example.test', refresh: 'private-refresh' }));
  await client.optIn();
  await expect(client.restore()).rejects.toThrow('configured cloud project');
  expect(fetcher).not.toHaveBeenCalled();
  await storage.write(JSON.stringify({ url: 'http://127.0.0.1:54321', refresh: 'private-refresh' }));
  fetcher.mockResolvedValueOnce(reply(token)).mockResolvedValueOnce(reply(user));
  await client.restore();
  expect(client.getStatus().user).toEqual(user);
});

test('native storage caps credentials below historical 2KB and surfaces device failures', async () => {
  const secure = { getItemAsync: jest.fn(), setItemAsync: jest.fn(), deleteItemAsync: jest.fn() };
  const storage = nativeCredentialStorage(secure);
  await expect(storage.write('a'.repeat(1801))).rejects.toThrow('limits');
  await expect(storage.write('é')).rejects.toThrow('limits');
  expect(secure.setItemAsync).not.toHaveBeenCalled();
  secure.setItemAsync.mockRejectedValueOnce(new Error('device unavailable'));
  await expect(storage.write('small-refresh')).rejects.toThrow('could not be saved');
});

test('offline logout stays signed out and clears stored credentials without leaking transport errors', async () => {
  const { login, client, fetcher, storage } = fixture();
  await login();
  fetcher.mockRejectedValueOnce(new Error('private-access'));
  await expect(client.signOut()).rejects.not.toThrow('private-access');
  expect(client.getStatus().user).toBeNull();
  expect(await storage.read()).toBeNull();
});

test.each(['network', 429, 500, 503])('foreground verification preserves verified account and refresh on transient %s', async failure => {
  const { login, client, fetcher, storage } = fixture();
  await login();
  const saved = await storage.read();
  const listener = jest.fn();
  client.subscribe(listener);
  if (failure === 'network') fetcher.mockRejectedValueOnce(new Error('private-transport'));
  else fetcher.mockResolvedValueOnce(reply({}, failure as number));
  await expect(client.getUser()).rejects.not.toThrow('private-');
  expect(client.getStatus().user).toEqual(user);
  expect(await storage.read()).toBe(saved);
  expect(listener).not.toHaveBeenCalled();
  expect(() => client.captureAccount()).not.toThrow();
});

test.each([401, 403])('foreground verification clears rejected account and saved refresh on %s', async status => {
  const { login, client, fetcher, storage } = fixture();
  await login();
  fetcher.mockResolvedValueOnce(reply({}, status));
  await expect(client.getUser()).rejects.toThrow();
  expect(client.getStatus().user).toBeNull();
  expect(await storage.read()).toBeNull();
  expect(() => client.captureAccount()).toThrow('Sign in');
});

test('logout aborts outstanding authenticated requests before its separate revocation request', async () => {
  const { login, client, fetcher, storage } = fixture();
  await login();
  let pendingSignal: AbortSignal | undefined;
  fetcher.mockImplementationOnce(async (_url, init) => {
    pendingSignal = init?.signal as AbortSignal;
    return new Promise<Response>((_resolve, reject) => pendingSignal!.addEventListener('abort', () => reject(new Error('private aborted transport')), { once: true }));
  }).mockResolvedValueOnce(reply({}, 204));
  const checking = client.getUser();
  const rejected = expect(checking).rejects.toThrow('cancelled');
  await client.signOut();
  await rejected;
  expect(pendingSignal?.aborted).toBe(true);
  expect(fetcher.mock.calls.at(-1)?.[1]?.signal?.aborted).toBe(false);
  expect(client.getStatus().user).toBeNull();
  expect(await storage.read()).toBeNull();
});

test('logout revocation times out and aborts after five seconds while local sign-out is immediate', async () => {
  jest.useFakeTimers();
  try {
    const { login, client, fetcher, storage } = fixture();
    await login();
    let revokeSignal: AbortSignal | undefined;
    fetcher.mockImplementationOnce(async (_url, init) => { revokeSignal = init?.signal as AbortSignal; return new Promise<Response>(() => undefined); });
    const logout = client.signOut();
    const rejected = expect(logout).rejects.toThrow('connection');
    expect(client.getStatus().user).toBeNull();
    await jest.advanceTimersByTimeAsync(5000);
    await rejected;
    expect(revokeSignal?.aborted).toBe(true);
    expect(await storage.read()).toBeNull();
  } finally { jest.useRealTimers(); }
});

test('synthetic business creation is explicit, server-verified and sends only named RPC inputs', async () => {
  const { client, fetcher, login } = fixture();
  await login();
  expect(fetcher).toHaveBeenCalledTimes(2);
  const id = '12345678-1234-4234-8234-123456789abc';
  fetcher.mockResolvedValueOnce(reply(user)).mockResolvedValueOnce(reply(id));
  await expect(client.createSyntheticBusiness(' Synthetic test ', 'PKR', id)).resolves.toBe(id);
  const [url, init] = fetcher.mock.calls[3];
  expect(url).toBe('http://127.0.0.1:54321/rest/v1/rpc/create_business');
  expect(JSON.parse(init!.body as string)).toEqual({ p_name: 'Synthetic test', p_currency_code: 'PKR', p_operation_id: id });
  expect(init!.headers).toMatchObject({ Authorization: 'Bearer private-access' });
  await client.signOut().catch(() => undefined);
  const calls = fetcher.mock.calls.length;
  await expect(client.createSyntheticBusiness('Synthetic', 'PKR', id)).rejects.toThrow('Sign in');
  expect(fetcher).toHaveBeenCalledTimes(calls);
});

test('a secure storage write failure never publishes a verified session or leaks native error details', async () => {
  const secure = {
    getItemAsync: jest.fn(async () => null),
    setItemAsync: jest.fn(async () => { throw new Error('private-refresh'); }),
    deleteItemAsync: jest.fn(async () => undefined),
  };
  const fetcher = jest.fn<ReturnType<typeof fetch>, Parameters<typeof fetch>>().mockResolvedValueOnce(reply(token)).mockResolvedValueOnce(reply(user));
  const client = new CloudAuthClient(config, nativeCredentialStorage(secure), fetcher);
  await client.optIn();
  await expect(client.authenticate(user.email, 'password')).rejects.toThrow('could not be saved');
  expect(client.getStatus().user).toBeNull();
});

test('logout cancels sign-in while server user verification is pending', async () => {
  const { client, fetcher, storage } = fixture();
  await client.optIn();
  const pending = deferred<Response>();
  const verifying = deferred<void>();
  fetcher.mockResolvedValueOnce(reply(token)).mockImplementationOnce(() => { verifying.resolve(); return pending.promise; });
  const signin = client.authenticate(user.email, 'password');
  const rejected = expect(signin).rejects.toThrow('cancelled');
  await verifying.promise;
  await client.signOut();
  pending.resolve(reply(user));
  await rejected;
  expect(await storage.read()).toBeNull();
  expect(client.getStatus().user).toBeNull();
});

test('recovery requests use only email and no redirect or bearer', async () => {
  const { client, fetcher } = fixture();
  await client.optIn();
  fetcher.mockResolvedValueOnce(reply({}));
  await client.requestPasswordRecovery(user.email);
  expect(fetcher.mock.calls[0][0]).toBe(`${config.enabled && config.url}/auth/v1/recover`);
  expect(JSON.parse(fetcher.mock.calls[0][1]!.body as string)).toEqual({ email: user.email });
  expect(fetcher.mock.calls[0][1]!.headers).not.toHaveProperty('Authorization');
});

test('manual recovery verifies a code and account then updates password without persisting credentials', async () => {
  const { client, fetcher, storage } = fixture();
  await client.optIn();
  fetcher.mockResolvedValueOnce(reply(token)).mockResolvedValueOnce(reply(user)).mockResolvedValueOnce(reply(user));
  await client.completePasswordRecovery(user.email, '123456', 'new-password');
  expect(fetcher.mock.calls.map(([url]) => url)).toEqual(['/verify', '/user', '/user', '/logout?scope=local'].map(path => `${config.enabled && config.url}/auth/v1${path}`));
  expect(JSON.parse(fetcher.mock.calls[0][1]!.body as string)).toEqual({ email: user.email, token: '123456', type: 'recovery' });
  expect(fetcher.mock.calls[2][1]).toMatchObject({ method: 'PUT', headers: { Authorization: 'Bearer private-access' }, body: JSON.stringify({ password: 'new-password' }) });
  expect(await storage.read()).toBeNull();
  expect(client.getStatus().user).toBeNull();
});

test('recovery rejects bearer URLs, hashes, malformed OTPs and weak passwords without HTTP', async () => {
  const { client, fetcher } = fixture();
  await client.optIn();
  for (const code of ['https://app.test/#access_token=secret', 'a'.repeat(64), '12345', '1234567', '12345x']) await expect(client.completePasswordRecovery(user.email, code, 'new-password')).rejects.toThrow();
  await expect(client.completePasswordRecovery(user.email, '123456', 'short')).rejects.toThrow();
  expect(fetcher).not.toHaveBeenCalled();
});

test('failed, expired and wrong-account recovery never update password or expose secrets', async () => {
  for (const response of [reply({ secret: 'private-access' }, 403), reply({}), reply(token)]) {
    const { client, fetcher, storage } = fixture();
    await client.optIn();
    fetcher.mockResolvedValueOnce(response).mockResolvedValueOnce(reply({ ...user, email: 'other@example.test' }));
    await expect(client.completePasswordRecovery(user.email, '123456', 'new-password')).rejects.not.toThrow('private-access');
    expect(fetcher.mock.calls.some(([, init]) => init?.method === 'PUT')).toBe(false);
    expect(await storage.read()).toBeNull();
  }
});

test.each(['blur', 'logout'])('%s cancels delayed recovery before password mutation', async (action) => {
  const { client, fetcher, storage } = fixture();
  await client.optIn();
  const delayed = deferred<Response>();
  fetcher.mockReturnValueOnce(delayed.promise);
  const completion = client.completePasswordRecovery(user.email, '123456', 'new-password');
  const rejected = expect(completion).rejects.toThrow('cancelled');
  if (action === 'logout') await client.signOut(); else client.cancelPasswordRecovery();
  delayed.resolve(reply(token));
  await rejected;
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(await storage.read()).toBeNull();
});

const attachmentActor = 'a7000000-0000-0000-0000-000000000001';
const attachmentBusiness = 'b7000000-0000-0000-0000-000000000001';
const attachmentId = 'd7000000-0000-0000-0000-000000000001';
const uploadPath = `/storage/v1/object/tradebase-attachments-gateway/v1/${attachmentBusiness}/${attachmentId}`;
const downloadPath = '/functions/v1/download-private-attachment';
const metadataPath = `/rest/v1/attachment_metadata?business_id=eq.${attachmentBusiness}&id=eq.${attachmentId}&select=*`;
async function authorizedFixture(expires = 3600) {
  const f = fixture();
  await f.client.optIn();
  f.fetcher.mockResolvedValueOnce(reply({ ...token, expires_in: expires })).mockResolvedValueOnce(reply({ ...user, id: attachmentActor }));
  await f.client.authenticate(user.email, 'synthetic-password');
  f.fetcher.mockClear();
  return { ...f, scope: f.client.captureAccount(), send: createAttachmentTransport(f.client) };
}

test('real Auth client and attachment transport preserve binary Response and duplicate/denied statuses without token exposure', async () => {
  const f = await authorizedFixture();
  const bytes = new Uint8Array([1, 2, 255]).buffer;
  const binary = { ...reply({}), arrayBuffer: jest.fn(async () => bytes), json: jest.fn() } as unknown as Response;
  f.fetcher.mockResolvedValueOnce(binary);
  const response = await f.send(downloadPath, { method: 'POST' }, attachmentActor);
  expect(response).toBe(binary);
  expect(await response.arrayBuffer()).toBe(bytes);
  expect(binary.json).not.toHaveBeenCalled();
  const [url, init] = f.fetcher.mock.calls[0];
  expect(url).toBe(`http://127.0.0.1:54321${downloadPath}`);
  expect(new Headers(init!.headers).get('authorization')).toBe('Bearer private-access');
  expect(new Headers(init!.headers).get('apikey')).toBe('sb_publishable_test');
  expect(init).toMatchObject({ redirect: 'error', credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer' });
  for (const status of [400, 401, 403, 404, 409, 429, 500]) {
    const duplicate = reply({}, status);
    f.fetcher.mockResolvedValueOnce(duplicate);
    expect(await f.send(uploadPath, { method: 'POST', headers: { 'x-upsert': 'false' }, body: bytes }, attachmentActor)).toBe(duplicate);
  }
  expect(f.fetcher).toHaveBeenCalledTimes(8);
  expect(JSON.stringify(f.client.getStatus())).not.toContain('private-');
});

test('authorized request accepts only the exact attachment metadata and lifecycle endpoints', async () => {
  const f = await authorizedFixture();
  for (const [path, method] of [[metadataPath, 'GET'], ['/rest/v1/attachment_metadata?on_conflict=business_id,id', 'POST'], ['/rest/v1/rpc/finalize_attachment', 'POST'], ['/rest/v1/rpc/archive_attachment', 'POST'], ['/rest/v1/rpc/reserve_gateway_attachment', 'POST'], [downloadPath, 'POST']]) {
    const response = reply({}, 204);
    f.fetcher.mockResolvedValueOnce(response);
    expect(await f.client.requestAuthorized(f.scope, path, { method, ...(method === 'POST' ? { headers: { 'Content-Type': 'application/json' }, body: '{}' } : {}) })).toBe(response);
  }
  expect(f.fetcher).toHaveBeenCalledTimes(6);
});

test('authorized request rejects path bypasses, credential/header overrides and mutable uploads before HTTP or refresh', async () => {
  const f = await authorizedFixture(1);
  const valid = { method: 'POST', headers: { 'x-upsert': 'false' } };
  for (const path of [
    `https://foreign.test${uploadPath}`, `//foreign.test${uploadPath}`, `/\\foreign.test${uploadPath}`, `/rest/v1/../${uploadPath}`,
    uploadPath.replace('/v1/', '/%761/'), uploadPath.replace('/v1/', '/v1/../v1/'),
    `/storage/v1/object/authenticated/tradebase-attachments/${attachmentBusiness}/customers/${attachmentBusiness}/${attachmentId}`,
    `/storage/v1/object/authenticated/tradebase-attachments-gateway/v1/${attachmentBusiness}/${attachmentId}`,
    `${uploadPath}?upsert=true`, `${uploadPath}#fragment`, `${uploadPath}\n`, `${uploadPath}/`,
    '/auth/v1/user', '/rest/v1/rpc/create_business', '/rest/v1/businesses', `${metadataPath}&limit=1`,
  ]) await expect(f.client.requestAuthorized(f.scope, path, valid)).rejects.toThrow('not allowed');
  const rejectedHeaders: Record<string, string>[] = [
    { 'x-upsert': 'true' }, {}, { 'x-upsert': 'false', Authorization: 'Bearer forbidden' },
    { 'x-upsert': 'false', APIKEY: 'forbidden' }, { 'x-upsert': 'false', Cookie: 'private=1' },
    { 'x-upsert': 'false', Host: 'foreign.test' }, { 'x-upsert': 'false', 'x-forwarded-host': 'foreign.test' },
  ];
  for (const headers of rejectedHeaders) await expect(f.client.requestAuthorized(f.scope, uploadPath, { method: 'POST', headers })).rejects.toThrow('not allowed');
  await expect(f.client.requestAuthorized(f.scope, uploadPath, { ...valid, credentials: 'include' })).rejects.toThrow('not allowed');
  await expect(f.client.requestAuthorized(f.scope, uploadPath, { ...valid, method: 'PUT' })).rejects.toThrow('not allowed');
  await expect(f.client.requestAuthorized(f.scope, '/rest/v1/attachment_metadata?on_conflict=business_id,id', { method: 'POST', headers: { Prefer: 'resolution=merge-duplicates' } })).rejects.toThrow('not allowed');
  await expect(f.client.requestAuthorized({ ...f.scope, userId: 'other-account' }, downloadPath, {})).rejects.toThrow('account changed');
  await expect(f.client.requestAuthorized({ ...f.scope, url: 'https://foreign.test' }, downloadPath, {})).rejects.toThrow('account changed');
  expect(f.fetcher).not.toHaveBeenCalled();
});

test('expired attachment requests share normal Auth refresh, pin the generation and copy upload bytes before awaiting', async () => {
  const f = await authorizedFixture(1);
  const bytes = new Uint8Array([1, 2]);
  const headers = new Headers({ 'x-upsert': 'false', 'Content-Type': 'application/pdf' });
  f.fetcher.mockResolvedValueOnce(reply({ ...token, access_token: 'rotated-access' })).mockResolvedValueOnce(reply({ ...user, id: attachmentActor })).mockResolvedValue(reply({}, 409));
  const first = f.send(uploadPath, { method: 'POST', headers, body: bytes.buffer }, attachmentActor);
  const second = f.send(downloadPath, { method: 'POST' }, attachmentActor);
  bytes.fill(9); headers.set('x-upsert', 'true');
  await Promise.all([first, second]);
  expect(f.fetcher.mock.calls.filter(([url]) => String(url).includes('grant_type=refresh_token'))).toHaveLength(1);
  const writes = f.fetcher.mock.calls.filter(([url]) => String(url).endsWith(uploadPath));
  expect(writes).toHaveLength(1);
  expect(Array.from(new Uint8Array(writes[0][1]!.body as ArrayBuffer))).toEqual([1, 2]);
  expect(new Headers(writes[0][1]!.headers).get('x-upsert')).toBe('false');
  expect(new Headers(writes[0][1]!.headers).get('authorization')).toBe('Bearer rotated-access');
  expect(f.client.captureAccount()).toEqual(f.scope);
});

test('logout denies an interrupted attachment response and repeated stale calls issue no HTTP', async () => {
  const f = await authorizedFixture();
  const delayed = deferred<Response>();
  f.fetcher.mockReturnValueOnce(delayed.promise).mockResolvedValueOnce(reply({}, 204));
  const pending = f.send(downloadPath, { method: 'POST' }, attachmentActor);
  const rejected = expect(pending).rejects.toThrow('access denied');
  await f.client.signOut();
  delayed.resolve(reply({}));
  await rejected;
  const calls = f.fetcher.mock.calls.length;
  for (let attempt = 0; attempt < 2; attempt++) await expect(f.send(downloadPath, { method: 'POST' }, attachmentActor)).rejects.toThrow('access denied');
  expect(f.fetcher).toHaveBeenCalledTimes(calls);
});

test('a refreshed session for a different actor cannot dispatch an attachment request', async () => {
  const f = await authorizedFixture(1);
  f.fetcher.mockResolvedValueOnce(reply(token)).mockResolvedValueOnce(reply({ ...user, id: attachmentBusiness }));
  await expect(f.send(downloadPath, { method: 'POST' }, attachmentActor)).rejects.toThrow('access denied');
  expect(f.fetcher).toHaveBeenCalledTimes(2);
  expect(f.fetcher.mock.calls.some(([url]) => String(url).includes('/storage/'))).toBe(false);
});

test('signup code verification uses the existing verified-session acceptance and never persists the code', async () => {
  const { client, fetcher, storage } = fixture();
  await client.optIn();
  fetcher.mockResolvedValueOnce(reply(token)).mockResolvedValueOnce(reply(user));
  await client.confirmSignup(` ${user.email} `, '123456');
  expect(fetcher.mock.calls.map(([url]) => url)).toEqual(['/verify', '/user'].map(path => `${config.enabled && config.url}/auth/v1${path}`));
  expect(JSON.parse(fetcher.mock.calls[0][1]!.body as string)).toEqual({ email: user.email, token: '123456', type: 'signup' });
  expect(fetcher.mock.calls[0][1]!.headers).not.toHaveProperty('Authorization');
  expect(client.getStatus().user).toEqual(user);
  expect(await storage.read()).toBe(JSON.stringify({ url: 'http://127.0.0.1:54321', refresh: token.refresh_token }));
});

test('signup resend is explicit, sends only email/type and accepts no redirect or bearer', async () => {
  const { client, fetcher } = fixture();
  await client.optIn();
  expect(fetcher).not.toHaveBeenCalled();
  fetcher.mockResolvedValueOnce(reply({}));
  await client.requestSignupConfirmation(user.email);
  expect(fetcher.mock.calls[0][0]).toBe(`${config.enabled && config.url}/auth/v1/resend`);
  expect(JSON.parse(fetcher.mock.calls[0][1]!.body as string)).toEqual({ email: user.email, type: 'signup' });
  expect(fetcher.mock.calls[0][1]!.headers).not.toHaveProperty('Authorization');
  expect(fetcher).toHaveBeenCalledTimes(1);
});

test('signup rejects malformed codes and link credentials without HTTP', async () => {
  const { client, fetcher } = fixture();
  await client.optIn();
  for (const code of ['12345', '1234567', '12345x', 'https://localhost:3000/#access_token=secret', 'a'.repeat(64)]) await expect(client.confirmSignup(user.email, code)).rejects.toThrow('six-digit');
  await expect(client.requestSignupConfirmation('not-email')).rejects.toThrow('valid cloud email');
  expect(fetcher).not.toHaveBeenCalled();
});

test('expired signup codes, invalid sessions and wrong server accounts never create verified sessions', async () => {
  for (const response of [reply({ token: 'private-access' }, 403), reply({}), reply(token)]) {
    const { client, fetcher, storage } = fixture();
    await client.optIn();
    fetcher.mockResolvedValueOnce(response).mockResolvedValueOnce(reply({ ...user, email: 'other@example.test' }));
    await expect(client.confirmSignup(user.email, '123456')).rejects.not.toThrow('private-access');
    expect(client.getStatus().user).toBeNull();
    expect(await storage.read()).toBeNull();
  }
});

test.each(['blur', 'logout'])('%s cancels signup confirmation while server user verification is pending', async action => {
  const { client, fetcher, storage } = fixture();
  await client.optIn();
  const delayed = deferred<Response>();
  const started = deferred<void>();
  fetcher.mockResolvedValueOnce(reply(token)).mockImplementationOnce(() => { started.resolve(); return delayed.promise; });
  const pending = client.confirmSignup(user.email, '123456');
  const rejected = expect(pending).rejects.toThrow('cancelled');
  await started.promise;
  if (action === 'logout') await client.signOut(); else client.cancelPasswordRecovery();
  delayed.resolve(reply(user));
  await rejected;
  expect(await storage.read()).toBeNull();
  expect(client.getStatus().user).toBeNull();
});

test('blur during a signup secure write clears the late credential and never publishes a session', async () => {
  const delayed = deferred<void>();
  const started = deferred<void>();
  let saved: string | null = null;
  const storage = { read: async () => saved, write: async (value: string) => { started.resolve(); await delayed.promise; saved = value; }, clear: async () => { saved = null; } };
  const fetcher = jest.fn<ReturnType<typeof fetch>, Parameters<typeof fetch>>().mockResolvedValueOnce(reply(token)).mockResolvedValueOnce(reply(user));
  const client = new CloudAuthClient(config, storage, fetcher);
  await client.optIn();
  const pending = client.confirmSignup(user.email, '123456');
  const rejected = expect(pending).rejects.toThrow('cancelled');
  await started.promise;
  client.cancelPasswordRecovery(); delayed.resolve(); await rejected;
  expect(saved).toBeNull();
  expect(client.getStatus().user).toBeNull();
});

test('logout during refresh stops attachment dispatch; failed transfers and aborted requests never auto-retry', async () => {
  const f = await authorizedFixture(1);
  const delayed = deferred<Response>();
  f.fetcher.mockReturnValueOnce(delayed.promise).mockResolvedValueOnce(reply({}, 204));
  const pending = f.send(downloadPath, { method: 'POST' }, attachmentActor);
  const rejected = expect(pending).rejects.toThrow('access denied');
  await f.client.signOut(); delayed.resolve(reply(token)); await rejected;
  expect(f.fetcher.mock.calls.some(([url]) => String(url).includes('/storage/'))).toBe(false);
  const active = await authorizedFixture();
  const aborted = new AbortController(); aborted.abort();
  await expect(active.client.requestAuthorized(active.scope, downloadPath, { signal: aborted.signal })).rejects.toThrow();
  expect(active.fetcher).not.toHaveBeenCalled();
  active.fetcher.mockRejectedValueOnce(new Error('private-access https://private.test'));
  await expect(active.send(uploadPath, { method: 'POST', headers: { 'x-upsert': 'false' }, body: new Uint8Array([1]).buffer }, attachmentActor)).rejects.toThrow('transfer failed');
  expect(active.fetcher).toHaveBeenCalledTimes(1);
});

const recoveryAddress = 'https://recovery.example.test/cloud/recovery';
const recoveryCode = '13579bdf-1234-4234-8234-123456789abc';
const recoveryURL = `${recoveryAddress}?code=${recoveryCode}`;
function pkceFixture() {
  const storage = memoryStorage();
  const fetcher = jest.fn<ReturnType<typeof fetch>, Parameters<typeof fetch>>();
  const createProof = jest.fn(async () => ({ verifier: 'v'.repeat(64), challenge: 'c'.repeat(43) }));
  const client = new CloudAuthClient(config, storage, fetcher, { callback: recoveryAddress, createProof });
  const start = async () => { await client.optIn(); fetcher.mockResolvedValueOnce(reply({})); await client.requestPKCEPasswordRecovery(user.email); fetcher.mockClear(); };
  return { client, fetcher, storage, createProof, start };
}

test('PKCE callback config defaults off and requires an exact explicitly allowed secure address', () => {
  expect(recoveryCallback()).toBeNull();
  expect(recoveryCallback(recoveryAddress)).toBeNull();
  expect(recoveryCallback(recoveryAddress, recoveryAddress)).toBe(recoveryAddress);
  expect(recoveryCallback('https://foreign.test/cloud/recovery', recoveryAddress)).toBeNull();
  for (const address of [`${recoveryAddress}?code=x`, `${recoveryAddress}#access_token=x`, 'https://name:pass@recovery.example.test/cloud/recovery', 'https://recovery.example.test/cloud/../cloud/recovery', 'https://recovery.example.test/other', 'http://recovery.example.test/cloud/recovery']) {
    expect(recoveryCallback(address, address)).toBeNull();
  }
  const local = 'http://localhost:8081/cloud/recovery';
  expect(recoveryCallback(local, local)).toBeNull();
  expect(recoveryCallback(local, local, true)).toBe(local);
});

test('PKCE recovery sends S256 and exact redirect only after explicit request, never verifier or bearer', async () => {
  const f = pkceFixture();
  await f.client.optIn();
  expect(f.fetcher).not.toHaveBeenCalled();
  f.fetcher.mockResolvedValueOnce(reply({}));
  await f.client.requestPKCEPasswordRecovery(user.email);
  const [url, init] = f.fetcher.mock.calls[0];
  expect(url).toBe(`http://127.0.0.1:54321/auth/v1/recover?redirect_to=${encodeURIComponent(recoveryAddress)}`);
  expect(JSON.parse(init!.body as string)).toEqual({ email: user.email, code_challenge: 'c'.repeat(43), code_challenge_method: 's256' });
  expect(init!.headers).not.toHaveProperty('Authorization');
  expect(await f.storage.read()).toBeNull();
  const plain = fixture(); await plain.client.optIn();
  await expect(plain.client.requestPKCEPasswordRecovery(user.email)).rejects.toThrow('not configured');
  expect(plain.fetcher).not.toHaveBeenCalled();
});

test('PKCE recovery exchanges once, verifies server account and changes password without a normal session', async () => {
  const f = pkceFixture(); await f.start();
  f.fetcher.mockResolvedValueOnce(reply(token)).mockResolvedValueOnce(reply(user)).mockResolvedValueOnce(reply(user));
  await f.client.completePKCEPasswordRecovery(user.email, recoveryURL, 'new-password');
  expect(f.fetcher.mock.calls.map(([url]) => url)).toEqual(['/token?grant_type=pkce', '/user', '/user', '/logout?scope=local'].map(path => `http://127.0.0.1:54321/auth/v1${path}`));
  expect(JSON.parse(f.fetcher.mock.calls[0][1]!.body as string)).toEqual({ auth_code: recoveryCode, code_verifier: 'v'.repeat(64) });
  expect(f.fetcher.mock.calls[2][1]).toMatchObject({ method: 'PUT', body: JSON.stringify({ password: 'new-password' }) });
  expect(f.client.getStatus().user).toBeNull(); expect(await f.storage.read()).toBeNull();
  await expect(f.client.completePKCEPasswordRecovery(user.email, recoveryURL, 'new-password')).rejects.toThrow('new recovery link');
  expect(f.fetcher).toHaveBeenCalledTimes(4);
});

test('PKCE rejects arbitrary origins, token URLs, duplicate/extra parameters and wrong requested email without HTTP', async () => {
  const f = pkceFixture(); await f.start();
  for (const callback of [recoveryURL.replace('recovery.example.test', 'foreign.test'), recoveryURL.replace('https:', 'http:'), `${recoveryURL}&code=${recoveryCode}`, `${recoveryURL}&redirect_to=https://foreign.test`, `${recoveryAddress}#access_token=private-access`, `${recoveryAddress}?token_hash=secret`, recoveryCode, `${recoveryURL}#`, recoveryURL.replace('/cloud/', '/other/../cloud/')]) {
    await expect(f.client.completePKCEPasswordRecovery(user.email, callback, 'new-password')).rejects.toThrow('callback URL');
  }
  await expect(f.client.completePKCEPasswordRecovery('other@example.test', recoveryURL, 'new-password')).rejects.toThrow('requested cloud email');
  expect(f.fetcher).not.toHaveBeenCalled();
});

test.each(['wrong-account', 'expired-code', 'network'])('PKCE %s fails closed, consumes proof and never replays', async (failure) => {
  const f = pkceFixture(); await f.start();
  if (failure === 'network') f.fetcher.mockRejectedValueOnce(new Error('private-access'));
  else if (failure === 'expired-code') f.fetcher.mockResolvedValueOnce(reply({ secret: 'private-access' }, 403));
  else f.fetcher.mockResolvedValueOnce(reply(token)).mockResolvedValueOnce(reply({ ...user, email: 'other@example.test' }));
  await expect(f.client.completePKCEPasswordRecovery(user.email, recoveryURL, 'new-password')).rejects.not.toThrow('private-access');
  const calls = f.fetcher.mock.calls.length;
  await expect(f.client.completePKCEPasswordRecovery(user.email, recoveryURL, 'new-password')).rejects.toThrow('new recovery link');
  expect(f.fetcher).toHaveBeenCalledTimes(calls);
  expect(f.fetcher.mock.calls.some(([, init]) => init?.method === 'PUT')).toBe(false);
  expect(await f.storage.read()).toBeNull();
});

test.each(['blur', 'cancel', 'logout'])('PKCE %s cancels a pending exchange before user verification or password mutation', async action => {
  const f = pkceFixture(); await f.start();
  const delayed = deferred<Response>(); f.fetcher.mockReturnValueOnce(delayed.promise);
  const pending = f.client.completePKCEPasswordRecovery(user.email, recoveryURL, 'new-password');
  const rejected = expect(pending).rejects.toThrow('cancelled');
  if (action === 'logout') await f.client.signOut();
  else if (action === 'cancel') f.client.discardPasswordRecovery();
  else f.client.cancelPasswordRecovery();
  delayed.resolve(reply(token)); await rejected;
  expect(f.fetcher).toHaveBeenCalledTimes(2); expect(await f.storage.read()).toBeNull();
});

test('PKCE proof expires locally and explicit cancellation requires a new email', async () => {
  const f = pkceFixture(); await f.start();
  const now = jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 300001);
  try { await expect(f.client.completePKCEPasswordRecovery(user.email, recoveryURL, 'new-password')).rejects.toThrow('new recovery link'); }
  finally { now.mockRestore(); }
  expect(f.fetcher).not.toHaveBeenCalled();
  await f.start(); f.client.discardPasswordRecovery();
  await expect(f.client.completePKCEPasswordRecovery(user.email, recoveryURL, 'new-password')).rejects.toThrow('new recovery link');
  expect(f.fetcher).not.toHaveBeenCalled();
});

test('PKCE duplicate sends are blocked while in flight; a failed send cannot be completed', async () => {
  const f = pkceFixture(); await f.client.optIn();
  const delayed = deferred<Response>(); f.fetcher.mockReturnValueOnce(delayed.promise);
  const first = f.client.requestPKCEPasswordRecovery(user.email);
  await expect(f.client.requestPKCEPasswordRecovery(user.email)).rejects.toThrow('already in progress');
  delayed.resolve(reply({}, 429)); await expect(first).rejects.toThrow('rate limited');
  await expect(f.client.completePKCEPasswordRecovery(user.email, recoveryURL, 'new-password')).rejects.toThrow('new recovery link');
  expect(f.fetcher).toHaveBeenCalledTimes(1);
});

async function recoveryCleanupFixture(mode: 'OTP' | 'PKCE') {
  const f = pkceFixture();
  if (mode === 'PKCE') await f.start(); else await f.client.optIn();
  const complete = () => mode === 'PKCE'
    ? f.client.completePKCEPasswordRecovery(user.email, recoveryURL, 'new-password')
    : f.client.completePasswordRecovery(user.email, '123456', 'new-password');
  return { ...f, complete };
}

describe.each(['OTP', 'PKCE'] as const)('%s temporary recovery session cleanup', mode => {
  test('revokes the temporary server session after a successful password update without saving or publishing it', async () => {
    const f = await recoveryCleanupFixture(mode);
    f.fetcher.mockResolvedValueOnce(reply(token)).mockResolvedValueOnce(reply(user)).mockResolvedValueOnce(reply(user)).mockResolvedValueOnce(reply({}, 204));
    await expect(f.complete()).resolves.toBeUndefined();
    const [url, init] = f.fetcher.mock.calls[3];
    expect(url).toBe('http://127.0.0.1:54321/auth/v1/logout?scope=local');
    expect(init).toMatchObject({ method: 'POST', headers: { apikey: 'sb_publishable_test', Authorization: `Bearer ${token.access_token}` }, credentials: 'omit', redirect: 'error', cache: 'no-store', referrerPolicy: 'no-referrer' });
    expect(init!.signal).toBeDefined();
    expect(f.client.getRecoveryCleanupStatus()).toBe('revoked');
    expect(f.client.getStatus().user).toBeNull(); expect(await f.storage.read()).toBeNull();
    expect(f.fetcher).toHaveBeenCalledTimes(4);
  });

  test.each(['wrong-account', 'mutation-failure', 'malformed-session'])('revokes after %s while retaining the original error', async failure => {
    const f = await recoveryCleanupFixture(mode);
    f.fetcher.mockResolvedValueOnce(reply(failure === 'malformed-session' ? { access_token: token.access_token } : token));
    if (failure === 'wrong-account') f.fetcher.mockResolvedValueOnce(reply({ ...user, email: 'other@example.test' }));
    if (failure === 'mutation-failure') f.fetcher.mockResolvedValueOnce(reply(user)).mockResolvedValueOnce(reply({}, 403));
    f.fetcher.mockResolvedValueOnce(reply({}, 204));
    await expect(f.complete()).rejects.toThrow(failure === 'wrong-account' ? 'Recovery account could not be verified' : failure === 'malformed-session' ? 'valid recovery session' : 'Cloud request failed');
    expect(f.fetcher.mock.calls.at(-1)![0]).toBe('http://127.0.0.1:54321/auth/v1/logout?scope=local');
    expect(f.client.getRecoveryCleanupStatus()).toBe('revoked');
    expect(f.client.getStatus().user).toBeNull(); expect(await f.storage.read()).toBeNull();
  });

  test.each(['cancel', 'opt-out'])('revokes a late exchanged session after %s without subsequent user or password requests', async action => {
    const f = await recoveryCleanupFixture(mode);
    const delayed = deferred<Response>(); f.fetcher.mockReturnValueOnce(delayed.promise).mockResolvedValueOnce(reply({}, 204));
    const pending = f.complete(); const rejected = expect(pending).rejects.toThrow('cancelled');
    if (action === 'opt-out') await f.client.optOut(); else f.client.cancelPasswordRecovery();
    delayed.resolve(reply(token)); await rejected;
    expect(f.fetcher).toHaveBeenCalledTimes(2);
    expect(f.fetcher.mock.calls[1][0]).toBe('http://127.0.0.1:54321/auth/v1/logout?scope=local');
    expect(f.client.getRecoveryCleanupStatus()).toBe('revoked');
    expect(f.client.getStatus().user).toBeNull(); expect(await f.storage.read()).toBeNull();
  });

  test.each(['http', 'network'])('reports unconfirmed cleanup on %s failure without masking a successful password update', async failure => {
    const f = await recoveryCleanupFixture(mode);
    f.fetcher.mockResolvedValueOnce(reply(token)).mockResolvedValueOnce(reply(user)).mockResolvedValueOnce(reply(user));
    if (failure === 'http') f.fetcher.mockResolvedValueOnce(reply({ secret: 'private-access' }, 503));
    else f.fetcher.mockRejectedValueOnce(new Error('private-access'));
    await expect(f.complete()).resolves.toBeUndefined();
    expect(f.client.getRecoveryCleanupStatus()).toBe('unconfirmed');
    expect(f.fetcher).toHaveBeenCalledTimes(4);
    expect(f.client.getStatus().user).toBeNull(); expect(await f.storage.read()).toBeNull();
  });

  test('cleanup failure never replaces a verification error or cancellation', async () => {
    const f = await recoveryCleanupFixture(mode);
    f.fetcher.mockResolvedValueOnce(reply(token)).mockResolvedValueOnce(reply({ ...user, email: 'other@example.test' })).mockRejectedValueOnce(new Error('cleanup-secret'));
    await expect(f.complete()).rejects.toThrow('Recovery account could not be verified');
    expect(f.client.getRecoveryCleanupStatus()).toBe('unconfirmed');
    const late = await recoveryCleanupFixture(mode);
    const delayed = deferred<Response>(); late.fetcher.mockReturnValueOnce(delayed.promise).mockRejectedValueOnce(new Error('cleanup-secret'));
    const pending = late.complete(); const rejected = expect(pending).rejects.toThrow('cancelled');
    await late.client.optOut(); delayed.resolve(reply(token)); await rejected;
    expect(late.client.getRecoveryCleanupStatus()).toBe('unconfirmed');
    expect(late.fetcher).toHaveBeenCalledTimes(2);
  });

  test('bounds cleanup to five seconds even when the transport ignores abort', async () => {
    jest.useFakeTimers();
    try {
      const f = await recoveryCleanupFixture(mode);
      const started = deferred<void>(); const blocked = deferred<Response>();
      f.fetcher.mockResolvedValueOnce(reply(token)).mockResolvedValueOnce(reply(user)).mockResolvedValueOnce(reply(user)).mockImplementationOnce(() => { started.resolve(); return blocked.promise; });
      const pending = f.complete(); await started.promise;
      await jest.advanceTimersByTimeAsync(5000);
      await expect(pending).resolves.toBeUndefined();
      expect(f.client.getRecoveryCleanupStatus()).toBe('unconfirmed');
      expect(f.fetcher.mock.calls[3][1]!.signal!.aborted).toBe(true);
      // A late success cannot rewrite the settled diagnostic or action result.
      blocked.resolve(reply({}, 204)); await Promise.resolve();
      expect(f.client.getRecoveryCleanupStatus()).toBe('unconfirmed');
    } finally { jest.useRealTimers(); }
  });

  test('cleanup targets only the recovery bearer and preserves an existing normal session and refresh credential', async () => {
    const f = pkceFixture(); await f.client.optIn();
    f.fetcher.mockResolvedValueOnce(reply({ ...token, access_token: 'normal-access', refresh_token: 'normal-refresh' })).mockResolvedValueOnce(reply(user));
    await f.client.authenticate(user.email, 'normal-password');
    const saved = await f.storage.read(); const status = f.client.getStatus();
    if (mode === 'PKCE') { f.fetcher.mockResolvedValueOnce(reply({})); await f.client.requestPKCEPasswordRecovery(user.email); }
    f.fetcher.mockClear();
    f.fetcher.mockResolvedValueOnce(reply(token)).mockResolvedValueOnce(reply(user)).mockResolvedValueOnce(reply(user)).mockResolvedValueOnce(reply({}, 204));
    if (mode === 'PKCE') await f.client.completePKCEPasswordRecovery(user.email, recoveryURL, 'new-password');
    else await f.client.completePasswordRecovery(user.email, '123456', 'new-password');
    expect(f.fetcher.mock.calls[3][1]!.headers).toMatchObject({ Authorization: 'Bearer private-access' });
    expect(f.client.getStatus()).toBe(status); expect(await f.storage.read()).toBe(saved);
    expect(f.client.getRecoveryCleanupStatus()).toBe('revoked');
  });
});
