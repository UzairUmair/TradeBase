/// <reference types="jest" />
import type { CloudAuthClient } from '@/cloud/client';
import { createCommandDelivery, retryAfterMs, type CommandAdapter } from '../transport';
import type { OutboxCommand } from '../types';

const account = { userId: 'actor', url: 'https://synthetic.test', revision: 1 };
const row = { operationId: 'op', businessId: 'business', accountId: account.userId, projectUrl: account.url, payloadHash: 'hash', localResultJson: '{"id":"local"}', attemptCount: 1 } as OutboxCommand;
const prepared = { command: 'owner_contribution', payload: { amount_minor: 100, financial_account_id: 'cloud-account' } };
const saved = { id: row.operationId, actor_user_id: account.userId, command: prepared.command, payload: prepared.payload, result: { id: 'cloud-result' } };
const response = (data: unknown, status = 200, headers: Record<string, string> = {}) => ({ ok: status >= 200 && status < 300, status, headers: new Headers({ 'Content-Type': 'application/json', ...headers }), text: async () => JSON.stringify(data) }) as Response;
function fixture() {
  const auth = { assertAccount: jest.fn(), requestSyncCommand: jest.fn().mockResolvedValue(response([saved])) };
  const adapter: CommandAdapter = { prepare: jest.fn().mockResolvedValue(prepared), reconcile: jest.fn().mockResolvedValue({ commitReference: 'server-commit', coveredOperationIds: [] }) };
  const delivery = createCommandDelivery(auth as unknown as CloudAuthClient, account, adapter, async () => [row.businessId]);
  return { auth, adapter, delivery, signal: new AbortController().signal };
}

test('response loss queries original receipt before replay; existing receipt causes zero posting requests', async () => {
  const f = fixture(); const retried = { ...row, attemptCount: 2 };
  const result = await f.delivery.upload(retried, f.signal);
  expect(f.auth.requestSyncCommand).toHaveBeenCalledTimes(1);
  expect(f.auth.requestSyncCommand.mock.calls[0][1]).toEqual({ businessId: row.businessId, operationId: row.operationId });
  expect(await f.delivery.reconcile(retried, result, f.signal)).toMatchObject({ payloadHash: 'hash', commitReference: 'server-commit' });
});

test('missing receipt retries same operation once then reads durable receipt; HTTP 200 is insufficient', async () => {
  const f = fixture(); f.auth.requestSyncCommand.mockResolvedValueOnce(response([])).mockResolvedValueOnce(response({ id: 'untrusted' })).mockResolvedValueOnce(response([saved]));
  const result = await f.delivery.upload({ ...row, attemptCount: 2 }, f.signal);
  expect(f.auth.requestSyncCommand.mock.calls.map(call => call[1])).toEqual([
    { businessId: row.businessId, operationId: row.operationId },
    { businessId: row.businessId, operationId: row.operationId, ...prepared },
    { businessId: row.businessId, operationId: row.operationId },
  ]);
  await f.delivery.reconcile(row, result, f.signal); expect(f.adapter.reconcile).toHaveBeenCalledTimes(1);
});

test.each([
  { ...saved, payload: { ...saved.payload, amount_minor: 101 } },
  { ...saved, actor_user_id: 'other' }, { ...saved, id: 'other' }, { ...saved, result: null },
])('altered or foreign server receipt requires review: %j', async changed => {
  const f = fixture(); f.auth.requestSyncCommand.mockResolvedValue(response([changed]));
  const result = await f.delivery.upload({ ...row, attemptCount: 2 }, f.signal);
  await expect(f.delivery.reconcile(row, result, f.signal)).rejects.toMatchObject({ code: 'integrity' });
  expect(f.adapter.reconcile).not.toHaveBeenCalled();
});

test('429 preserves Retry-After and captive portal does not become confirmation', async () => {
  const f = fixture(); f.auth.requestSyncCommand.mockResolvedValueOnce(response({}, 429, { 'Retry-After': '120' }));
  await expect(f.delivery.upload(row, f.signal)).rejects.toMatchObject({ code: 'rate_limited', retryAfterMs: 120000 });
  f.auth.requestSyncCommand.mockResolvedValueOnce(response('login', 200, { 'Content-Type': 'text/html' }));
  await expect(f.delivery.upload(row, f.signal)).rejects.toMatchObject({ code: 'network' });
  expect(retryAfterMs('Thu, 01 Jan 1970 00:01:00 GMT', 1000)).toBe(59000);
});

test('foreign local account cannot prepare or dispatch a command', async () => {
  const f = fixture();
  await expect(f.delivery.upload({ ...row, accountId: 'other' }, f.signal)).rejects.toMatchObject({ code: 'authorization' });
  expect(f.adapter.prepare).not.toHaveBeenCalled(); expect(f.auth.requestSyncCommand).not.toHaveBeenCalled();
});

test.each([401,403])('authorization denial %i is retained as authorization failure', async status => {
  const f = fixture(); f.auth.requestSyncCommand.mockResolvedValueOnce(response({}, status));
  await expect(f.delivery.upload(row, f.signal)).rejects.toMatchObject({ code: 'authorization' });
  expect(f.adapter.reconcile).not.toHaveBeenCalled();
});
