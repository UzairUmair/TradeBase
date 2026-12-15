import { test } from 'node:test';
import assert from 'node:assert/strict';
import { revokeFirebaseIdentity } from './revocation.ts';
const canonical = 'a1700000-0000-4000-8000-000000000001';
const token = 'a.b.c';
const config = { supabaseUrl: 'https://rkwkthhdjbxkmypsvbic.supabase.co', serviceKey: 'synthetic-service' };
function harness(options = {}) {
  const calls = [];
  const transport = async (url,init) => {
    const path = new URL(url).pathname + new URL(url).search;
    calls.push({ path, init });
    if (options.fail === path) return new Response('{}',{ status: 503 });
    if (path.endsWith('/fence_firebase_identity')) return Response.json(options.unmapped ? null : canonical);
    if (path.endsWith('/user')) return options.oversized
      ? new Response('x'.repeat(32769)) : Response.json({ id: options.wrongUser ? 'other' : canonical });
    return new Response(null,{ status: 204 });
  };
  return { calls, run: input => revokeFirebaseIdentity(config,{ subject: 'synthetic-subject', ...input },transport) };
}
test('commits fence then verifies exact target and invokes official global signOut',async () => {
  const h = harness(); assert.deepEqual(await h.run({ supabaseAccessToken: token }),{ fenced: true, authLogout: 'confirmed' });
  assert.deepEqual(h.calls.map(c => c.path),['/rest/v1/rpc/fence_firebase_identity','/auth/v1/user','/auth/v1/logout?scope=global','/rest/v1/rpc/confirm_firebase_auth_logout']);
  assert.equal(h.calls[2].init.headers.Authorization,`Bearer ${token}`);
  assert.equal(h.calls[2].init.headers.apikey,config.serviceKey);
  assert.deepEqual(JSON.parse(h.calls[3].init.body),{ p_project_id: 'tradebase-5a52c', p_subject: 'synthetic-subject', p_user_id: canonical });
});
test('absence of target Supabase JWT keeps app fenced and reports unavailable Auth cleanup',async () => {
  const h = harness(); assert.deepEqual(await h.run({}),{ fenced: true, authLogout: 'unavailable' }); assert.equal(h.calls.length,1);
});
test('unmapped subject still gets committed tombstone without Auth requests',async () => {
  const h = harness({ unmapped: true }); assert.deepEqual(await h.run({}),{ fenced: true, authLogout: 'not_applicable' }); assert.equal(h.calls.length,1);
});
test('failed fence cannot report success or reach Auth',async () => {
  const h = harness({ fail: '/rest/v1/rpc/fence_firebase_identity' }); await assert.rejects(h.run({ supabaseAccessToken: token }),/revocation_upstream_failed/); assert.equal(h.calls.length,1);
});
for (const options of [{ wrongUser: true },{ oversized: true },{ fail: '/auth/v1/user' }]) test('unverified/mismatched target cannot reach logout',async () => {
  const h = harness(options); assert.deepEqual(await h.run({ supabaseAccessToken: token }),{ fenced: true, authLogout: 'unconfirmed' }); assert.equal(h.calls.length,2);
});
for (const fail of ['/auth/v1/logout?scope=global','/rest/v1/rpc/confirm_firebase_auth_logout']) test(`failed ${fail} never claims confirmed cleanup`,async () => {
  const h = harness({ fail }); assert.deepEqual(await h.run({ supabaseAccessToken: token }),{ fenced: true, authLogout: 'unconfirmed' });
});
test('Firebase token rejected by Supabase Auth is never used for logout',async () => {
  const h = harness({ fail: '/auth/v1/user' }); await h.run({ supabaseAccessToken: token }); assert.equal(h.calls.some(c => c.path.includes('/logout')),false);
});
test('invalid target shape cannot reach Auth and never undoes fence',async () => {
  const h = harness(); assert.deepEqual(await h.run({ supabaseAccessToken: 'firebase-managed' }),{ fenced: true, authLogout: 'unconfirmed' }); assert.equal(h.calls.length,1);
});
test('invalid project/identity fails before transport',async () => {
  const h = harness(); await assert.rejects(h.run({ subject: '' }),/invalid_revocation/); assert.equal(h.calls.length,0);
});
