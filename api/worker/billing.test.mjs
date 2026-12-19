import assert from 'node:assert/strict';
import test from 'node:test';
import { Buffer } from 'node:buffer';
import { createWorker } from './index.mjs';

const input = { businessId: crypto.randomUUID(), deviceId: crypto.randomUUID(), snapshotId: crypto.randomUUID(),
  expectedGeneration: '2', expectedFrontier: '81', confirmedPreviousDevice: crypto.randomUUID() };
const scope = { schemaVersion: 1, businessId: input.businessId, deviceId: input.deviceId, generation: '3' };
const receipt = { ...scope, frontier: '81',
  invoiceRange: { ...scope, reservationId: crypto.randomUUID(), documentType: 'invoice', prefix: 'INV', width: 6, firstNumber: '1', nextUnreserved: '65' },
  purchaseRange: { ...scope, reservationId: crypto.randomUUID(), documentType: 'purchase', prefix: 'PUR', width: 6, firstNumber: '65', nextUnreserved: '129' } };
const enabled = { BILLING_DEVICE_REPLACEMENT: 'true' };
const token = 'a'.repeat(64);
// Expose only the dedicated method; unrelated access calls must fail.
function withAccess({ accessFor }) {
  return createWorker({ accessFor });
}
// Tests deliberately supply malformed JSON and incomplete runtime bindings.
/** @param {unknown} [body] @param {object} [env] */
function post(worker, body = input, env = enabled, bearer = token, query = '', version = 'v1') {
  return worker.fetch(new Request(`https://worker.invalid/recovery/${version}/replace-billing` + query, {
    method: 'POST', headers: { authorization: `Bearer ${bearer}`, 'content-type': 'application/json' }, body: JSON.stringify(body),
  }), env);
}

test('replacement requires exact opt-in, session, previous device and snapshot frontier', async () => {
  let calls = 0;
  const worker = withAccess({ accessFor: () => ({ replaceRecoveredBillingDevice() { calls++; } }) });
  for (const env of [{}, { BILLING_DEVICE_REPLACEMENT: true }]) assert.equal((await post(worker, input, env)).status, 404);
  assert.equal((await post(worker, input, enabled, 'invalid')).status, 401);
  assert.equal((await post(worker, input, enabled, token, '?override=true')).status, 404);
  for (const patch of [{ actor: input.deviceId }, { snapshotId: undefined }, { deviceId: [input.deviceId] },
    { confirmedPreviousDevice: null }, { confirmedPreviousDevice: input.deviceId.toUpperCase() },
    { expectedGeneration: '9007199254740991' }, { expectedFrontier: undefined }, { expectedFrontier: 81 },
    { expectedFrontier: '081' }, { expectedFrontier: '0' }]) {
    assert.equal((await post(worker, { ...input, ...patch })).status, 400);
  }
  assert.equal(calls, 0);
  assert.equal((await post(createWorker())).status, 503);
});

test('replacement passes hashed session and exact proof to dedicated access and preserves replay', async () => {
  const calls = [];
  const worker = withAccess({ accessFor: (_, hash) => ({ replaceRecoveredBillingDevice(body) {
    calls.push({ hash, body }); return receipt;
  } }) });
  const hash = Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))).toString('hex');
  for (let i = 0; i < 2; i++) assert.deepEqual(await (await post(worker)).json(), receipt);
  assert.deepEqual(calls, [{ hash, body: input }, { hash, body: input }]);
});

test('replacement fails closed for invalid sessions, unavailable proof, stale frontier and absent wrapper', async () => {
  for (const [code, status] of [['28000', 401], ['42501', 403], ['40001', 409], ['42883', 503]]) {
    const worker = withAccess({ accessFor: () => ({ replaceRecoveredBillingDevice() { throw { code, message: 'private' }; } }) });
    const response = await post(worker);
    assert.equal(response.status, status);
    assert.doesNotMatch(await response.text(), /private/);
  }
});

test('replacement rejects mismatched receipts and missing, malformed or discontinuous reservations', async () => {
  for (const patch of [{ generation: '2' }, { frontier: null }, { frontier: '82' }, { invoiceRange: null },
    { purchaseRange: { ...receipt.purchaseRange, firstNumber: '66', nextUnreserved: '130' } },
    { purchaseRange: { ...receipt.purchaseRange, reservationId: receipt.invoiceRange.reservationId } },
    { invoiceRange: { ...receipt.invoiceRange, prefix: '' } }, { purchaseRange: { ...receipt.purchaseRange, nextUnreserved: '130' } }]) {
    const worker = withAccess({ accessFor: () => ({ replaceRecoveredBillingDevice: () => ({ ...receipt, ...patch }) }) });
    assert.equal((await post(worker)).status, 503);
  }
});

test('V2 binds operation, prior authority and snapshot around a validated V1 receipt', async () => {
  const body = { ...input, operationId: crypto.randomUUID(), deviceKey: 'a'.repeat(64) };
  const envelope = { schemaVersion: 2, operationId: body.operationId, accountId: crypto.randomUUID(),
    previousDeviceId: input.confirmedPreviousDevice, previousGeneration: '2', snapshotId: input.snapshotId, receipt };
  let result = envelope;
  const worker = withAccess({ accessFor: () => ({ replaceRecoveredBillingDeviceV2(value) {
    assert.deepEqual(value, body); return result;
  } }) });
  const send = (value = body, env = { BILLING_DEVICE_REPLACEMENT_V2: 'true' }) => post(worker, value, env, token, '', 'v2');
  assert.equal((await send(body, enabled)).status, 404);
  for (const value of [input, { ...body, operationId: null }, { ...body, deviceKey: 'short' }, { ...body, accountId: envelope.accountId }]) {
    assert.equal((await send(value)).status, 400);
  }
  assert.deepEqual(await (await send()).json(), envelope);
  for (const patch of [{ operationId: crypto.randomUUID() }, { snapshotId: input.deviceId }, { accountId: null },
    { previousGeneration: 2 }, { previousDeviceId: body.deviceId }, { extra: true }, { receipt: { ...receipt, invoiceRange: null } }]) {
    result = { ...envelope, ...patch };
    assert.equal((await send()).status, 503);
  }
});


test('billing preview accepts only a session and a business snapshot pair', async () => {
  const { businessId, snapshotId } = input;
  const body = { businessId, snapshotId };
  const env = { BILLING_DEVICE_REPLACEMENT_V2: 'true' };
  const preview = { ...body, previousDeviceId: input.confirmedPreviousDevice };
  let calls = 0;
  const worker = withAccess({ accessFor: () => ({ previewRecoveredBillingDevice(value) {
    calls++;
    assert.deepEqual(value, body);
    return preview;
  } }) });
  const request = (value, settings = env, bearer = token) => worker.fetch(
    new Request('https://worker.invalid/recovery/v2/billing-preview', {
      method: 'POST', headers: { authorization: `Bearer ${bearer}`, 'content-type': 'application/json' },
      body: JSON.stringify(value),
    }), settings);
  assert.equal((await request(body, {})).status, 404);
  assert.equal((await request(body, env, 'invalid')).status, 401);
  assert.equal((await request({ ...body, previousDeviceId: input.deviceId })).status, 400);
  assert.equal((await request({ ...body, snapshotId: null })).status, 400);
  assert.equal(calls, 0);
  const response = await request(body);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), preview);
  assert.equal(calls, 1);
});

test('a staged billing pilot limits both V2 routes to its configured business', async () => {
  const { businessId, snapshotId } = input;
  const env = { BILLING_DEVICE_REPLACEMENT_V2: 'true', BILLING_DEVICE_REPLACEMENT_V2_PILOT_BUSINESS: businessId };
  const seen = [];
  const worker = withAccess({ accessFor: () => ({
    previewRecoveredBillingDevice() { seen.push('preview'); throw { code: '42501' }; },
    replaceRecoveredBillingDeviceV2() { seen.push('replace'); throw { code: '42501' }; },
  }) });
  const attempt = async (id, settings) => Promise.all([
    worker.fetch(new Request('https://worker.invalid/recovery/v2/billing-preview', {
      method: 'POST', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
      body: JSON.stringify({ businessId: id, snapshotId }),
    }), settings),
    post(worker, { ...input, businessId: id, operationId: crypto.randomUUID(), deviceKey: token }, settings, token, '', 'v2'),
  ]).then(results => results.map(result => result.status));
  assert.deepEqual(await attempt(crypto.randomUUID(), env), [404, 404]);
  assert.deepEqual(await attempt(businessId, { ...env, BILLING_DEVICE_REPLACEMENT_V2_PILOT_BUSINESS: '' }), [404, 404]);
  assert.deepEqual(seen, []);
  assert.deepEqual(await attempt(businessId, env), [403, 403]);
  assert.deepEqual(seen.sort(), ['preview', 'replace']);
});
