/// <reference types="jest" />
import { CloudAuthClient, cloudErrorCategory } from './client';
import { oauthCallback, openGoogleBrowserUrl } from './oauth';
import { parseAccountCloudConfig, parseCloudConfig } from './config';
import { memoryStorage } from './storage';

const config = { enabled: true as const, url: 'https://project.supabase.co', key: 'sb_publishable_test' };
const callback = 'https://app.example.test/auth-callback';
const code = '12345678-1234-4234-8234-123456789abc';
const user = { id: '12345678-1234-4234-8234-123456789abc', email: 'person@example.test', user_metadata: { full_name: 'Verified Name' }, app_metadata: { providers: ['google', 'email'] }, email_confirmed_at: '2026-12-01T00:00:00Z' };
const token = { access_token: 'private-access', refresh_token: 'private-refresh', expires_in: 3600 };
const reply = (body: unknown, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => body }) as Response;
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}
function fixture() {
  const storage = memoryStorage();
  const transport = jest.fn<ReturnType<typeof fetch>, Parameters<typeof fetch>>();
  const open = jest.fn(async (_url: string, _callback: string) => ({ type: 'success', url: `${callback}?code=${code}` }));
  const client = new CloudAuthClient(config, storage, transport, undefined, { callback, createProof: async () => ({ verifier: 'v'.repeat(64), challenge: 'c'.repeat(43) }), open });
  const login = async () => { await client.optIn(); transport.mockResolvedValueOnce(reply(token)).mockResolvedValueOnce(reply(user)); await client.authenticate(user.email, 'password'); };
  return { storage, transport, client, open, login };
}

test('OAuth configuration accepts only exact deployment callbacks and separates recovery', () => {
  for (const good of [callback, 'tradebase:///auth-callback', 'tradebase:///cloud/oauth']) expect(oauthCallback(good, good)).toBe(good);
  for (const bad of ['https://app.example.test/cloud/recovery', `${callback}/`, `${callback}?next=x`, 'tradebase://evil/auth-callback', 'https://person@app.example.test/auth-callback', 'https://app.example.test/a/../auth-callback', 'http://app.example.test/auth-callback']) expect(oauthCallback(bad, bad, true)).toBeNull();
  expect(oauthCallback(callback, 'https://other.example.test/auth-callback')).toBeNull();
});

test('runtime account configuration defaults configured public auth on; legacy remains opt-in', () => {
  expect(parseAccountCloudConfig({ url: config.url, key: config.key }).enabled).toBe(true);
  expect(parseAccountCloudConfig({ url: config.url, key: config.key, enabled: 'false' }).enabled).toBe(false);
  expect(parseCloudConfig({ url: config.url, key: config.key }).enabled).toBe(false);
});

test('blocked or opener-severed web flow retains original memory proof for strict manual return', async () => {
  const { client, transport, storage } = fixture();
  await client.optIn();
  const url = await client.beginGoogleSignIn();
  expect(url).not.toContain('v'.repeat(64));
  expect(await storage.read()).toBeNull();
  const blocked = jest.fn(async (_url: string) => { throw new Error('popup blocked'); });
  await expect(openGoogleBrowserUrl(url, config.url, callback, blocked)).resolves.toBe(false);
  const separateWindow = jest.fn(async (_url: string) => ({ type: 'opened' }));
  await expect(openGoogleBrowserUrl(url, config.url, callback, separateWindow)).resolves.toBe(true);
  expect(await storage.read()).toBeNull();
  expect(client.getStatus().user).toBeNull();
  transport.mockResolvedValueOnce(reply(token)).mockResolvedValueOnce(reply(user));
  await client.completeGoogleSignIn(`${callback}?code=${code}`);
  await expect(client.completeGoogleSignIn(`${callback}?code=${code}`)).rejects.toThrow('Start Google');
  expect(transport).toHaveBeenCalledTimes(2);
});

test('manual browser opener rejects arbitrary destinations and extra authorize instructions', async () => {
  const { client } = fixture();
  await client.optIn();
  const url = await client.beginGoogleSignIn();
  const open = jest.fn();
  for (const invalid of ['https://evil.example', url.replace(config.url, 'https://evil.example'), `${url}&redirect_to=https://evil.example`, url.replace('provider=google', 'provider=github')]) await expect(openGoogleBrowserUrl(invalid, config.url, callback, open)).rejects.toThrow('invalid');
  expect(open).not.toHaveBeenCalled();
});

test('manual callback cannot recover a verifier in a newly loaded runtime or after expiry', async () => {
  const original = fixture();
  await original.client.optIn();
  await original.client.beginGoogleSignIn();
  const reloaded = fixture();
  await reloaded.client.optIn();
  await expect(reloaded.client.completeGoogleSignIn(`${callback}?code=${code}`)).rejects.toThrow('original app or tab');
  const now = jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 5 * 60 * 1000 + 1);
  try { await expect(original.client.completeGoogleSignIn(`${callback}?code=${code}`)).rejects.toThrow('original app or tab'); }
  finally { now.mockRestore(); }
  expect(original.transport).not.toHaveBeenCalled();
  expect(reloaded.transport).not.toHaveBeenCalled();
});

test('Google opens Supabase authorize with S256 and verifies metadata via GET user', async () => {
  const { client, transport, storage, open } = fixture();
  await client.optIn();
  transport.mockResolvedValueOnce(reply(token)).mockResolvedValueOnce(reply(user));
  await client.signInWithGoogle();
  const authorize = new URL(open.mock.calls[0][0]);
  expect(authorize.origin).toBe(config.url);
  expect(authorize.pathname).toBe('/auth/v1/authorize');
  expect(Object.fromEntries(authorize.searchParams)).toEqual({ provider: 'google', redirect_to: callback, code_challenge: 'c'.repeat(43), code_challenge_method: 's256' });
  expect(JSON.parse(transport.mock.calls[0][1]!.body as string)).toEqual({ auth_code: code, code_verifier: 'v'.repeat(64) });
  expect(client.getStatus().user).toEqual({ id: user.id, email: user.email, fullName: 'Verified Name', providers: ['google', 'email'], emailConfirmedAt: user.email_confirmed_at });
  expect(await storage.read()).not.toContain('private-access');
});

test('callback rejects token fragments, duplicate parameters, redirects and wrong origin before HTTP', async () => {
  const { client, transport } = fixture();
  await client.optIn();
  await client.beginGoogleSignIn();
  for (const bad of [`${callback}?code=${code}&code=${code}`, `${callback}?code=${code}#access_token=secret`, `${callback}?next=evil&code=${code}`, `https://evil.test/auth-callback?code=${code}`, `${callback}?code=${code}&redirect_to=evil`]) await expect(client.completeGoogleSignIn(bad)).rejects.toThrow('configured');
  expect(transport).not.toHaveBeenCalled();
});

test('OAuth exchange is consumed before HTTP; cancellation and replay cannot sign in', async () => {
  const { client, transport, storage } = fixture();
  await client.optIn();
  await client.beginGoogleSignIn();
  const pending = deferred<Response>();
  transport.mockReturnValueOnce(pending.promise);
  const completing = client.completeGoogleSignIn(`${callback}?code=${code}`);
  const rejected = expect(completing).rejects.toThrow('cancelled');
  await expect(client.completeGoogleSignIn(`${callback}?code=${code}`)).rejects.toThrow('Start Google');
  await client.cancelGoogleSignIn();
  pending.resolve(reply(token));
  await rejected;
  expect(transport).toHaveBeenCalledTimes(1);
  expect(client.getStatus().user).toBeNull();
  expect(await storage.read()).toBeNull();
});

test('logout during Google user verification prevents late acceptance', async () => {
  const { client, transport, storage } = fixture();
  await client.optIn();
  await client.beginGoogleSignIn();
  const pending = deferred<Response>();
  const started = deferred<void>();
  transport.mockResolvedValueOnce(reply(token)).mockImplementationOnce(() => { started.resolve(); return pending.promise; });
  const completing = client.completeGoogleSignIn(`${callback}?code=${code}`);
  const rejected = expect(completing).rejects.toThrow('cancelled');
  await started.promise;
  await client.signOut();
  pending.resolve(reply(user));
  await rejected;
  expect(await storage.read()).toBeNull();
  expect(client.getStatus().user).toBeNull();
});

test('browser dismissal has a safe cancellation category and no exchange', async () => {
  const { client, transport, open } = fixture();
  await client.optIn();
  open.mockResolvedValueOnce({ type: 'cancel', url: '' });
  const error = await client.signInWithGoogle().catch((error: unknown) => error);
  expect(cloudErrorCategory(error)).toBe('cancelled');
  expect(transport).not.toHaveBeenCalled();
});

test('Google cancellation serializes deletion behind an already-started credential write', async () => {
  const started = deferred<void>();
  const release = deferred<void>();
  let saved: string | null = null;
  const storage = { read: async () => saved, write: async (value: string) => { started.resolve(); await release.promise; saved = value; }, clear: async () => { saved = null; } };
  const transport = jest.fn<ReturnType<typeof fetch>, Parameters<typeof fetch>>().mockResolvedValueOnce(reply(token)).mockResolvedValueOnce(reply(user));
  const client = new CloudAuthClient(config, storage, transport, undefined, { callback, createProof: async () => ({ verifier: 'v'.repeat(64), challenge: 'c'.repeat(43) }), open: async () => ({ type: 'cancel' }) });
  await client.optIn();
  await client.beginGoogleSignIn();
  const completing = client.completeGoogleSignIn(`${callback}?code=${code}`);
  const rejected = expect(completing).rejects.toThrow('cancelled');
  await started.promise;
  const cancelling = client.cancelGoogleSignIn();
  release.resolve();
  await Promise.all([cancelling, rejected]);
  expect(saved).toBeNull();
  expect(client.getStatus().user).toBeNull();
});

test('offline restore preserves refresh but publishes no fabricated verified user', async () => {
  const { client, transport, storage } = fixture();
  const saved = JSON.stringify({ url: config.url, refresh: 'retained-refresh' });
  await storage.write(saved);
  await client.optIn();
  transport.mockRejectedValueOnce(new Error('secret transport detail'));
  const error = await client.restore().catch((error: unknown) => error);
  expect(cloudErrorCategory(error)).toBe('network');
  expect(String(error)).not.toContain('secret');
  expect(await storage.read()).toBe(saved);
  expect(client.getStatus().user).toBeNull();
});

test('restore retains rotated refresh when authenticated verification loses connectivity', async () => {
  const { client, transport, storage } = fixture();
  await storage.write(JSON.stringify({ url: config.url, refresh: 'old-refresh' }));
  await client.optIn();
  transport.mockResolvedValueOnce(reply(token)).mockRejectedValueOnce(new Error('offline'));
  await expect(client.restore()).rejects.toThrow('connection');
  expect(JSON.parse((await storage.read())!)).toEqual({ url: config.url, refresh: token.refresh_token });
  expect(client.getStatus().user).toBeNull();
});

test('business listing sends authorized actor-filtered RLS GET and maps lifecycle version', async () => {
  const { client, transport, login } = fixture();
  await login();
  transport.mockResolvedValueOnce(reply(user)).mockResolvedValueOnce(reply([{ role: 'owner', businesses: { id: code, name: 'Business', currency_code: 'PKR', owner_user_id: user.id, archived_at: null, version: 7 } }]));
  await expect(client.listBusinesses()).resolves.toEqual([{ id: code, name: 'Business', currencyCode: 'PKR', ownerUserId: user.id, role: 'owner', archivedAt: null, version: 7 }]);
  expect(transport.mock.calls[3][0]).toContain(`/rest/v1/business_members?user_id=eq.${user.id}&active=eq.true&select=role,businesses(`);
  expect(transport.mock.calls[3][1]).toMatchObject({ method: 'GET', headers: { Authorization: 'Bearer private-access' } });
});

test('password reauthentication uses isolated verified session and revokes it without persisting', async () => {
  const { client, transport, login, storage } = fixture();
  await login();
  const saved = await storage.read();
  transport.mockResolvedValueOnce(reply(user)).mockResolvedValueOnce(reply({ ...token, access_token: 'reauth-only' })).mockResolvedValueOnce(reply(user)).mockResolvedValueOnce(reply(user)).mockResolvedValueOnce(reply({}, 204));
  await client.changePassword('old-password', 'new-password');
  expect(transport.mock.calls[5][1]).toMatchObject({ method: 'PUT', headers: { Authorization: 'Bearer reauth-only' }, body: JSON.stringify({ password: 'new-password' }) });
  expect(transport.mock.calls[6][0]).toContain('/logout?scope=local');
  expect(await storage.read()).toBe(saved);
  expect(client.getStatus().user?.id).toBe(user.id);
});

test('password reauthentication rejects mismatched account before mutation and still cleans up', async () => {
  const { client, transport, login } = fixture();
  await login();
  transport.mockResolvedValueOnce(reply(user)).mockResolvedValueOnce(reply(token)).mockResolvedValueOnce(reply({ ...user, id: 'different-account' })).mockResolvedValueOnce(reply({}, 204));
  await expect(client.changePassword('old-password', 'new-password')).rejects.toThrow('verified');
  expect(transport.mock.calls.some(([, init]) => init?.method === 'PUT')).toBe(false);
  expect(transport.mock.calls.at(-1)?.[0]).toContain('/logout?scope=local');
});

test('profile updates publish only metadata fetched after the update; signup name is optional', async () => {
  const { client, transport, login } = fixture();
  await login();
  transport.mockResolvedValueOnce(reply(user)).mockResolvedValueOnce(reply({ ...user, user_metadata: { full_name: 'Untrusted update response' } })).mockResolvedValueOnce(reply({ ...user, user_metadata: { full_name: 'Server verified' } }));
  await expect(client.updateProfile(' New Name ')).resolves.toMatchObject({ fullName: 'Server verified' });
  expect(JSON.parse(transport.mock.calls[3][1]!.body as string)).toEqual({ data: { full_name: 'New Name' } });
  transport.mockResolvedValueOnce(reply({ user }));
  await expect(client.authenticate(user.email, 'password', true, ' Signup Name ')).resolves.toBe('confirmation-required');
  expect(JSON.parse(transport.mock.calls[5][1]!.body as string)).toEqual({ email: user.email, password: 'password', data: { full_name: 'Signup Name' } });
  expect(client.getStatus().user).toBeNull();
});

test('lifecycle uses exact SQL RPC arguments and accepts server no-op version', async () => {
  const { client, transport, login } = fixture();
  await login();
  transport.mockResolvedValueOnce(reply(user)).mockResolvedValueOnce(reply(7));
  await expect(client.setBusinessArchived(code, true, 7, ' Archive reason ')).resolves.toBe(7);
  expect(transport.mock.calls[3][0]).toBe(`${config.url}/rest/v1/rpc/set_business_archived`);
  expect(JSON.parse(transport.mock.calls[3][1]!.body as string)).toEqual({ p_business_id: code, p_archived: true, p_expected_version: 7, p_reason: 'Archive reason' });
});

test('late cancellation from an abandoned Google flow cannot sign out a newer email account', async () => {
  const { client, transport, storage } = fixture();
  await client.optIn();
  await client.beginGoogleSignIn();
  transport.mockResolvedValueOnce(reply(token)).mockResolvedValueOnce(reply(user));
  await client.authenticate(user.email, 'password');
  await client.cancelGoogleSignIn();
  expect(client.getStatus().user?.id).toBe(user.id);
  expect(await storage.read()).toContain(token.refresh_token);
});

test('logout while password reauthentication is pending blocks mutation and cleans temporary bearer', async () => {
  const { client, transport, login } = fixture();
  await login();
  const pending = deferred<Response>();
  const started = deferred<void>();
  transport.mockResolvedValueOnce(reply(user)).mockImplementationOnce(() => { started.resolve(); return pending.promise; }).mockResolvedValue(reply({}, 204));
  const changing = client.changePassword('old-password', 'new-password');
  const rejected = expect(changing).rejects.toThrow('Sign in');
  await started.promise;
  await client.signOut();
  pending.resolve(reply(token));
  await rejected;
  expect(transport.mock.calls.some(([, init]) => init?.method === 'PUT')).toBe(false);
  expect(transport.mock.calls.at(-1)?.[0]).toContain('/logout?scope=local');
});
