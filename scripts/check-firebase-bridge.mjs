import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFirebaseBridge } from '../api/supabase/functions/firebase-session/bridge.ts';

const id = 'a1000000-0000-4000-8000-000000000001';
const other = 'a1000000-0000-4000-8000-000000000002';
const issuedSessionId = 'a2000000-0000-4000-8000-000000000001';
const now = Math.floor(Date.now() / 1000);
const jwt = value => `${Buffer.from('{}').toString('base64url')}.${Buffer.from(JSON.stringify(value)).toString('base64url')}.signature`;
const firebase = { sub: 'synthetic-firebase-user', aud: 'tradebase-5a52c', iss: 'https://securetoken.google.com/tradebase-5a52c', exp: now + 3600, auth_time: now, email_verified: true, firebase: { sign_in_provider: 'password' } };
const config = { supabaseUrl: 'https://rkwkthhdjbxkmypsvbic.supabase.co', publicKey: 'synthetic-public', serviceKey: 'synthetic-server', firebaseProject: 'tradebase-5a52c', firebaseApiKey: 'synthetic-api', allowedOrigins: ['https://tradebase.example.invalid'] };
function harness(overrides = {}) {
  const calls = [];
  const transport = async (url, init) => {
    const path = new URL(url).pathname;
    const body = init.body ? JSON.parse(init.body) : null;
    calls.push({ path, body });
    if (overrides.throwAt === path) throw new Error('private transport detail');
    const data = path.endsWith('accounts:lookup') ? { users: [{ localId: firebase.sub, emailVerified: true, providerUserInfo: [{ providerId: 'password' }], ...overrides.account }] }
      : path.endsWith('/resolve_firebase_identity') ? (calls.filter(c => c.path === path).length > 1 ? (overrides.finalMapping === undefined ? id : overrides.finalMapping) : (overrides.mapping === undefined ? id : overrides.mapping))
      : path.endsWith('/register_firebase_identity') ? id
      : path.endsWith('/reserve_firebase_identity') ? id
      : path.endsWith('/generate_link') ? { hashed_token: 'synthetic-hash', id: overrides.linkId ?? id }
      : path.endsWith('/verify') ? { access_token: jwt({ sub: id, session_id: issuedSessionId, role: 'authenticated', exp: now + 3600, ...overrides.issuedClaims }), refresh_token: 'synthetic-refresh', expires_in: 3600, user: { id: overrides.sessionId ?? id } }
      : path.endsWith('/record_sync_pilot_firebase_session_v1') ? (overrides.recorded ?? true)
      : path.endsWith('/user') ? { id, email_confirmed_at: overrides.existingUnverified ? null : new Date().toISOString() }
      : { id, email: overrides.mapping === null ? `${id}@firebase.tradebase.invalid` : 'synthetic@example.invalid',
        app_metadata: { tradebase_firebase_project: config.firebaseProject, tradebase_firebase_subject: overrides.provisionedSubject ?? firebase.sub } };
    return new Response(JSON.stringify(data), { headers: { 'Content-Type': 'application/json' } });
  };
  const handler = createFirebaseBridge({ ...config, pilotAccountId: overrides.pilotAccountId }, transport);
  const request = (body = { action: 'exchange' }, token = jwt(firebase), origin = config.allowedOrigins[0]) => handler(new Request('https://edge.example.invalid/firebase-session', {
    method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify(body),
  }));
  return { calls, request };
}

test('verified Firebase identity exchanges only its mapped canonical UUID', async () => {
  const h = harness(); const response = await h.request();
  assert.equal(response.status, 200);
  const session = await response.json();
  assert.deepEqual(session.user, { id });
  assert.equal(session.refresh_token, 'firebase-managed');
  assert.equal(JSON.stringify(session).includes('synthetic-refresh'), false);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(h.calls.filter(c => c.path.endsWith('/generate_link')).length, 1);
});
test('pilot attestation binds the freshly issued session to exactly the verified Firebase identity', async () => {
  const pilot = harness({ pilotAccountId: id });
  assert.equal((await pilot.request()).status, 200);
  assert.deepEqual(pilot.calls.at(-1), {
    path: '/rest/v1/rpc/record_sync_pilot_firebase_session_v1',
    body: { p_project_id: config.firebaseProject, p_subject: firebase.sub, p_account_id: id,
      p_session_id: issuedSessionId, p_access_expires_at: new Date((now + 3600) * 1000).toISOString() },
  });
  const unrelated = harness({ pilotAccountId: other });
  assert.equal((await unrelated.request()).status, 200);
  assert.equal(unrelated.calls.some(c => c.path.endsWith('/record_sync_pilot_firebase_session_v1')), false);
});
test('invalid or unrecorded pilot session is never returned to the client', async () => {
  for (const overrides of [{ issuedClaims: { session_id: null } }, { issuedClaims: { sub: other } }, { recorded: false }]) {
    const pilot = harness({ pilotAccountId: id, ...overrides });
    const response = await pilot.request();
    assert.equal(response.status, 502);
    assert.deepEqual(await response.json(), { error: 'pilot_session_unavailable' });
    assert.equal(pilot.calls.at(-1).path, '/auth/v1/logout');
  }
});
for (const [name, account, token] of [
  ['disabled account', { disabled: true }, firebase],
  ['removed password provider after trusted Google replacement', { providerUserInfo: [{ providerId: 'google.com' }] }, firebase],
  ['revoked token', { validSince: String(now + 1) }, firebase],
  ['wrong audience', {}, { ...firebase, aud: 'unrelated-project' }],
  ['wrong issuer', {}, { ...firebase, iss: 'https://untrusted.invalid' }],
  ['expired token', {}, { ...firebase, exp: now - 1 }],
  ['wrong subject', {}, { ...firebase, sub: 'another-user' }],
  ['anonymous provider', {}, { ...firebase, firebase: { sign_in_provider: 'anonymous' } }],
]) test(`rejects ${name} before any mapping or Admin request`, async () => {
  const h = harness({ account }); const response = await h.request(undefined, jwt(token));
  assert.equal(response.status, 401); assert.equal(h.calls.length, 1);
});
test('Firebase verification failure never reaches privileged APIs or leaks details', async () => {
  const h = harness({ throwAt: '/v1/accounts:lookup' }); const response = await h.request();
  assert.equal(response.status, 401); assert.equal(h.calls.length, 1);
  assert.equal((await response.text()).includes('private transport'), false);
});
test('unverified identity provisions its own UUID without using email as an ownership proof', async () => {
  const h = harness({ mapping: null, account: { emailVerified: false, email: 'another-owner@example.invalid' } });
  const response = await h.request(undefined, jwt({ ...firebase, email_verified: false }));
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).user, { id });
  assert.equal(h.calls.find(c => c.path.endsWith('/admin/users')).body.email, `${id}@firebase.tradebase.invalid`);
  assert.equal(h.calls.some(c => JSON.stringify(c.body).includes('another-owner@example.invalid')), false);
});
test('unverified Firebase email cannot establish a protected legacy mapping', async () => {
  const h = harness({ mapping: null, account: { emailVerified: false } });
  const proof = jwt({ sub: id, role: 'authenticated', amr: [{ method: 'password', timestamp: now }] });
  assert.equal((await h.request({ action: 'link', supabaseAccessToken: proof }, jwt({ ...firebase, email_verified: false }))).status, 401);
  assert.equal(h.calls.some(c => c.path.endsWith('/register_firebase_identity') || c.path.endsWith('/admin/users')), false);
});
test('unmapped identity provisions a reserved UUID and cannot claim UUID or email', async () => {
  const h = harness({ mapping: null }); assert.equal((await h.request()).status, 200);
  assert.equal(h.calls.find(c => c.path.endsWith('/admin/users')).body.id, id);
  assert.equal(h.calls.find(c => c.path.endsWith('/admin/users')).body.email, `${id}@firebase.tradebase.invalid`);
  assert.equal((await h.request({ action: 'exchange', userId: id })).status, 400);
});
test('ambiguous provisioning response reconciles exact reserved UUID', async () => {
  const h = harness({ mapping: null, throwAt: '/auth/v1/admin/users' });
  assert.equal((await h.request()).status, 200);
});
test('provisioning collision cannot register or exchange an unrelated identity', async () => {
  const h = harness({ mapping: null, provisionedSubject: 'unrelated' });
  assert.equal((await h.request()).status, 502);
  assert.equal(h.calls.some(c => c.path.endsWith('/register_firebase_identity') || c.path.endsWith('/generate_link')), false);
});
test('revocation during exchange withholds credentials and revokes the new session', async () => {
  const h = harness({ finalMapping: null }); const response = await h.request();
  assert.equal(response.status, 403);
  assert.deepEqual(await response.json(), { error: 'identity_unavailable' });
  assert.equal(h.calls.filter(c => c.path.endsWith('/logout')).length, 1);
});
test('wrong origin is denied before provider access', async () => {
  const h = harness(); assert.equal((await h.request(undefined, undefined, 'https://untrusted.invalid')).status, 403);
  assert.equal(h.calls.length, 0);
});
test('link requires recent proof of both identities', async () => {
  const h = harness({ mapping: null });
  const proof = jwt({ sub: id, role: 'authenticated', amr: [{ method: 'password', timestamp: now }] });
  assert.equal((await h.request({ action: 'link', supabaseAccessToken: proof })).status, 200);
  assert.equal(h.calls.find(c => c.path.endsWith('/register_firebase_identity')).body.p_user_id, id);
  const old = harness({ mapping: null });
  assert.equal((await old.request({ action: 'link', supabaseAccessToken: proof }, jwt({ ...firebase, auth_time: now - 600 }))).status, 401);
  assert.equal(old.calls.some(c => c.path.endsWith('/register_firebase_identity')), false);
});
test('mapping conflict cannot replace existing ownership', async () => {
  const h = harness({ mapping: other }); const proof = jwt({ sub: id, role: 'authenticated', amr: [{ method: 'password', timestamp: now }] });
  assert.equal((await h.request({ action: 'link', supabaseAccessToken: proof })).status, 409);
  assert.equal(h.calls.some(c => c.path.endsWith('/register_firebase_identity')), false);
});
test('unverified previous account cannot establish a mapping', async () => {
  const h = harness({ mapping: null, existingUnverified: true });
  const proof = jwt({ sub: id, role: 'authenticated', amr: [{ method: 'password', timestamp: now }] });
  assert.equal((await h.request({ action: 'link', supabaseAccessToken: proof })).status, 401);
  assert.equal(h.calls.some(c => c.path.endsWith('/register_firebase_identity')), false);
});
for (const field of ['linkId', 'sessionId']) test(`rejects mismatched ${field} without returning credentials`, async () => {
  const h = harness({ [field]: other }); const response = await h.request();
  assert.equal(response.status, 502); assert.deepEqual(await response.json(), { error: 'bridge_failed' });
});
