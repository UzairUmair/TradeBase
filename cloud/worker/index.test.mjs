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

test('recovery snapshot accepts only bounded session-scoped reads', async () => {
  const input = { businessId: account, registrationId: account, requestId: account };
  const calls = [];
  const worker = createWorker({ accessFor: (_, hash) => ({
    async recoverySnapshot(args) {
      assert.notEqual(hash, sessionToken);
      calls.push(args);
      return { snapshotId: account };
    },
  }) });
  const posting = (args, authenticated = true) => worker.fetch(new Request(root + '/recovery/v1/snapshot', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(authenticated ? { Authorization: `Bearer ${sessionToken}` } : {}) },
    body: JSON.stringify(args),
  }), {});
  assert.equal((await posting(input, false)).status, 401);
  assert.equal((await posting({ ...input, limit: 201 })).status, 400);
  assert.equal((await posting({ ...input, cursor: '1' })).status, 400);
  assert.equal((await posting(input)).status, 200);
  assert.deepEqual(calls, [{ ...input, snapshotId: null, cursor: '0', limit: 50 }]);
});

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

test('invoice template preference endpoint uses the Worker session and accepts only complete writes', async () => {
  const calls = [];
  const worker = createWorker({ accessFor: (_, hash) => ({
    async invoiceTemplateDefault(input) {
      assert.notEqual(hash, sessionToken);
      calls.push(input);
      return { businessId: input.businessId, templateId: null, revision: 0, outcome: 'read' };
    },
  }) });
  const post = (input, authenticated = true) => worker.fetch(new Request(root + '/settings/v1/invoice-template', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(authenticated ? { Authorization: `Bearer ${sessionToken}` } : {}) },
    body: JSON.stringify(input),
  }), {});
  const read = { businessId: account };
  const write = { ...read, operationId: account, revision: 0, templateId: 'urdu_english' };
  assert.equal((await post(read, false)).status, 401);
  assert.equal((await post({ ...read, revision: 0 })).status, 400);
  assert.equal((await post({ ...write, templateId: 'arbitrary' })).status, 400);
  assert.equal((await post({ ...write, revision: -1 })).status, 400);
  assert.equal((await post(read)).status, 200);
  assert.equal((await post(write)).status, 200);
  assert.deepEqual(calls, [read, write]);
});
