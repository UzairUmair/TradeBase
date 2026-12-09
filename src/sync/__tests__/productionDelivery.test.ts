/// <reference types="jest" />
import type { CloudAuthClient } from '@/cloud/client';
import type { PreparedSyncCommand } from '../productionAdapter';
import { createProductionDelivery } from '../productionDelivery';
import type { OutboxCommand } from '../types';

const account = { userId: 'actor', url: 'https://synthetic.test', revision: 1 };
const row = {
  operationId: 'operation', businessId: 'business', accountId: account.userId, projectUrl: account.url,
  installationId: 'installation', commandType: 'capital.contribute', payloadVersion: 1,
  payloadJson: '{}', payloadHash: 'a'.repeat(64), localResultJson: '{}', localSequence: 1, attemptCount: 1, leaseId: 'lease',
} satisfies OutboxCommand;
const device = { deviceId: '00000000-0000-4000-8000-000000000001', deviceGeneration: 1 };
const prepared: PreparedSyncCommand = {
  command: 'owner_contribution', payload: {}, bindings: [], expectedEffects: [], coveredOperationIds: [],
  envelope: { schemaVersion: 1, accountId: row.accountId, businessId: row.businessId,
    operationId: row.operationId, localCommandType: row.commandType, payloadHash: row.payloadHash, bindings: [], ...device },
};
const maxReceiptBytes = 1024 * 1024;
const encode = (text: string) => new TextEncoder().encode(text);

function fixture(command = prepared.command) {
  const auth = { assertAccount: jest.fn(), requestSyncRpc: jest.fn() };
  const delivery = createProductionDelivery({
    auth: auth as unknown as CloudAuthClient, account, acceptedBusinesses: [row.businessId],
    persistence: { device: async () => device, loadPrepared: async () => ({ ...prepared, command }) },
  });
  const controller = new AbortController();
  return { auth, controller, upload: () => delivery.upload(row, controller.signal) };
}

test('records only sanitized server versions for a party profile conflict', async () => {
  const f = fixture('customer_update');
  const nullReceipt = response(streamChunks([encode('null')]).body);
  const error = {
    code: '23514', message: 'Party profile changed since local capture',
    details: JSON.stringify({ expectedVersion: 2, serverVersion: 3, profile: 'discard this value' }),
  };
  f.auth.requestSyncRpc.mockResolvedValueOnce(nullReceipt).mockResolvedValueOnce({
    ...response(streamChunks([encode(JSON.stringify(error))]).body), status: 400, ok: false,
  });
  await expect(f.upload()).rejects.toMatchObject({ code: 'validation',
    discrepancy: { field: 'party_profile', expectedVersion: 2, serverVersion: 3 } });
});

test('records a document preference revision conflict without server-provided values', async () => {
  const f = fixture('document_preferences_update_v2');
  const nullReceipt = response(streamChunks([encode('null')]).body);
  const error = { code: '23514', message: 'Document preference revisions changed since local capture', details: 'discard-this-detail' };
  f.auth.requestSyncRpc.mockResolvedValueOnce(nullReceipt).mockResolvedValueOnce({
    ...response(streamChunks([encode(JSON.stringify(error))]).body), status: 400, ok: false,
  });
  await expect(f.upload()).rejects.toMatchObject({ code: 'validation',
    discrepancy: { field: 'document_preferences', reason: 'authoritative_revision_changed' } });
});

function streamChunks(chunks: Uint8Array[]) {
  const cancel = jest.fn();
  let index = 0;
  const pull = jest.fn((controller: ReadableStreamDefaultController<Uint8Array>) => {
    if (index === chunks.length) controller.close();
    else controller.enqueue(chunks[index++]);
  });
  const body = new ReadableStream({ pull, cancel }, { highWaterMark: 0 });
  return { body, pull, cancel };
}

function response(body: ReadableStream<Uint8Array> | null, headers: Record<string, string> = {}) {
  const text = jest.fn(() => { throw new Error('The receipt must never use an unbounded read'); });
  return { ok: true, status: 200, body, text,
    headers: new Headers({ 'Content-Type': 'application/json; charset=utf-8', ...headers }) };
}

test('reads JSON within the wire limit and preserves a UTF-8 character split across chunks', async () => {
  const f = fixture();
  const raw = encode('{"label":"🇵🇰 receipt"}');
  const { body, cancel } = streamChunks([raw.subarray(0, 11), raw.subarray(11, 14), raw.subarray(14)]);
  const reply = response(body);
  f.auth.requestSyncRpc.mockResolvedValue(reply);
  await expect(f.upload()).resolves.toEqual({ prepared, receipt: { label: '🇵🇰 receipt' } });
  expect(f.auth.requestSyncRpc).toHaveBeenCalledTimes(1);
  expect(f.auth.requestSyncRpc.mock.calls[0][3].aborted).toBe(true);
  expect(cancel).not.toHaveBeenCalled();
  expect(reply.text).not.toHaveBeenCalled();
});

test('counts encoded bytes exactly at the receipt limit', async () => {
  const f = fixture();
  const text = '"'.padEnd(maxReceiptBytes - 1, 'a') + '"';
  f.auth.requestSyncRpc.mockResolvedValue(response(streamChunks([encode(text)]).body));
  await expect(f.upload()).resolves.toEqual({ prepared, receipt: text.slice(1, -1) });
});

const boundedResponseHeaders: Record<string, string>[] = [{}, { 'Content-Length': '256', 'Content-Encoding': 'gzip' }];
test.each(boundedResponseHeaders)(
  'cancels on the first streamed chunk that crosses the bound with headers %j', async headers => {
    const f = fixture();
    const stream = streamChunks([new Uint8Array(maxReceiptBytes), new Uint8Array(1), new Uint8Array(1)]);
    const reply = response(stream.body, headers);
    f.auth.requestSyncRpc.mockResolvedValue(reply);
    await expect(f.upload()).rejects.toMatchObject({ code: 'integrity' });
    expect(stream.pull).toHaveBeenCalledTimes(2);
    expect(stream.cancel).toHaveBeenCalledTimes(1);
    expect(f.auth.requestSyncRpc.mock.calls[0][3].aborted).toBe(true);
    expect(reply.text).not.toHaveBeenCalled();
  },
);

test('rejects an oversized declared receipt before pulling any response bytes', async () => {
  const f = fixture();
  const stream = streamChunks([encode('{}')]);
  f.auth.requestSyncRpc.mockResolvedValue(response(stream.body, { 'Content-Length': String(maxReceiptBytes + 1) }));
  await expect(f.upload()).rejects.toMatchObject({ code: 'integrity' });
  expect(stream.pull).not.toHaveBeenCalled();
  expect(f.auth.requestSyncRpc.mock.calls[0][3].aborted).toBe(true);
});

test('does not fall back to an unbounded body read if streaming is unavailable', async () => {
  const f = fixture();
  const reply = response(null);
  f.auth.requestSyncRpc.mockResolvedValue(reply);
  await expect(f.upload()).rejects.toMatchObject({ code: 'network' });
  expect(reply.text).not.toHaveBeenCalled();
});

test('attempt cancellation settles a stalled stream and aborts the authenticated RPC', async () => {
  const f = fixture();
  let started!: () => void;
  const reading = new Promise<void>(resolve => { started = resolve; });
  const cancel = jest.fn();
  const body = new ReadableStream({
    pull() { started(); return new Promise<void>(() => {}); }, cancel,
  }, { highWaterMark: 0 });
  f.auth.requestSyncRpc.mockResolvedValue(response(body));
  const result = f.upload();
  await reading;
  f.controller.abort();
  await expect(result).rejects.toMatchObject({ code: 'network' });
  expect(cancel).toHaveBeenCalledTimes(1);
  expect(f.auth.requestSyncRpc.mock.calls[0][3].aborted).toBe(true);
});

test('the original receipt lookup and the posting request release their streams separately', async () => {
  const f = fixture();
  f.auth.requestSyncRpc.mockResolvedValueOnce(response(streamChunks([encode('null')]).body));
  f.auth.requestSyncRpc.mockImplementationOnce(() => {
    expect(f.auth.requestSyncRpc.mock.calls[0][3].aborted).toBe(true);
    return Promise.resolve(response(streamChunks([encode('{"saved":true}')]).body));
  });
  await expect(f.upload()).resolves.toEqual({ prepared, receipt: { saved: true } });
  expect(f.auth.requestSyncRpc.mock.calls.map(call => call[1])).toEqual(['sync_command_receipt', 'sync_post_command']);
  expect(f.auth.requestSyncRpc.mock.calls[1][3].aborted).toBe(true);
});

test('reservation replenishment isolates failures within the accepted business set', async () => {
  const auth = { assertAccount: jest.fn(), requestSyncRpc: jest.fn() };
  const delivery = createProductionDelivery({
    auth: auth as unknown as CloudAuthClient, account, acceptedBusinesses: ['first', 'second'],
  });
  await expect(delivery.numberReservations.beginCutover('outside')).rejects.toMatchObject({ code: 'authorization' });
  const replenish = jest.spyOn(delivery.numberReservations, 'replenish')
    .mockRejectedValueOnce(new Error('first reservation failed'))
    .mockResolvedValueOnce(undefined);
  const controller = new AbortController();
  await delivery.replenishNumberReservations(['outside', 'first', 'first', 'second'], controller.signal);
  expect(replenish.mock.calls).toEqual([['first', controller.signal], ['second', controller.signal]]);
  expect(auth.requestSyncRpc).not.toHaveBeenCalled();
  controller.abort();
  await expect(delivery.replenishNumberReservations(['second'], controller.signal)).rejects.toMatchObject({ code: 'network' });
  expect(replenish).toHaveBeenCalledTimes(2);
});
