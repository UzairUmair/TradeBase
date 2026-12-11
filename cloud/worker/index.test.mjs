import assert from 'node:assert/strict';
import test from 'node:test';
import { createWorker, permitsNewAccount } from './index.mjs';

test('new account rollout uses provider creation time and protects legacy mappings', () => {
  const env = { NEW_ACCOUNT_PROVISIONING_FROM: '2026-12-11T12:00:00Z', PILOT_FIREBASE_SUBJECT: 'pilot' };
  const cutoff = Date.parse(env.NEW_ACCOUNT_PROVISIONING_FROM);
  assert.equal(permitsNewAccount(env, { subject: 'first-new-user', createdAt: cutoff + 1 }), true);
  assert.equal(permitsNewAccount(env, { subject: 'second-new-user', createdAt: cutoff + 2 }), true);
  assert.equal(permitsNewAccount(env, { subject: 'legacy-user', createdAt: cutoff }), false);
  assert.equal(permitsNewAccount(env, { subject: 'legacy-user', createdAt: null }), false);
  assert.equal(permitsNewAccount({}, { subject: 'first-new-user', createdAt: cutoff + 1 }), false);
  assert.equal(permitsNewAccount(env, { subject: 'pilot' }), true);
});

const account = '2145ed1d-1a42-4484-8f34-57a7af2b4efa';
const root = 'https://example.test';
const sessionToken = 'a'.repeat(64);

test('exchanges verified Firebase identity for a hashed application session', async () => {
  const worker = createWorker({
    verify: async token => {
      assert.equal(token, 'firebase-id-token');
      return { subject: 'test-firebase-subject' };
    },
    issue: async (_, identity, hash) => {
      assert.equal(identity.subject, 'test-firebase-subject');
      assert.match(hash, /^[\da-f]{64}$/);
      return { account_id: account, expires_at: new Date(Date.now() + 60000).toISOString() };
    },
  });
  const response = await worker.fetch(new Request(root + '/functions/v1/firebase-session', {
    method: 'POST',
    headers: { Authorization: 'Bearer firebase-id-token', 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'exchange' }),
  }), {});
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
  assert.deepEqual((await response.json()).user, { id: account });
});

test('normalizes business listing and keeps SQL errors out of responses', async () => {
  const worker = createWorker({
    files: async () => null,
    accessFor: (_, hash) => ({
      async invoke(operation, args) {
        assert.notEqual(hash, sessionToken);
        if (operation === 'business_members') {
          assert.deepEqual(args, { user_id: account });
          return [];
        }
        assert.equal(operation, 'rpc/unlisted');
        throw Object.assign(new Error('private database internals'), { code: '0A000' });
      },
    }),
  });
  const headers = { Authorization: `Bearer ${sessionToken}`, 'Content-Type': 'application/json' };
  const response = await worker.fetch(new Request(
    root + `/rest/v1/business_members?user_id=eq.${account}&active=eq.true&select=role,businesses(id,name,currency_code,owner_user_id,archived_at,version)&order=business_id.asc`,
    { headers },
  ), {});
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), []);
  const denied = await worker.fetch(new Request(root + '/rest/v1/rpc/unlisted', { method: 'POST', headers, body: '{}' }), {});
  assert.equal(denied.status, 404);
  assert.deepEqual(await denied.json(), { error: 'operation_not_supported' });
});
