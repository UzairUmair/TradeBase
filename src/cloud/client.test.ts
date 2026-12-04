/// <reference types="jest" />
import { CloudAuthClient } from './client';
import { parseCloudConfig, type CloudConfig } from './config';
import { memoryStorage, nativeCredentialStorage } from './storage';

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
  for (const key of ['sb_secret_x', 'a.eyJyb2xlIjoic2VydmljZV9yb2xlIn0.b', 'a.eyJyb2xlIjoiYXV0aGVudGljYXRlZCJ9.b', 'a.broken.b']) {
    expect(parseCloudConfig({ ...env, key }, true).enabled).toBe(false);
  }
  expect(parseCloudConfig({ ...env, key: 'a.eyJyb2xlIjoiYW5vbiJ9.b' }, true).enabled).toBe(true);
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
