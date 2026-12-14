/// <reference types="jest" />
import { canonicalJson } from '../canonical';
import { SyncScheduler } from '../scheduler';
import { synchronizationState, EMPTY_SUMMARY } from '../status';
import { retryDelay, SyncWorker, type SyncDelivery } from '../worker';
import { SyncFailure, type OutboxCommand, type OutboxStore, type SyncReceipt } from '../types';

jest.mock('expo-crypto', () => ({ CryptoDigestAlgorithm: { SHA256: 'sha256' }, digestStringAsync: async (_: unknown, text: string) => jest.requireActual('node:crypto').createHash('sha256').update(text).digest('hex') }));

function fixture() {
  const row: OutboxCommand = { operationId: 'op', businessId: 'business', accountId: 'actor', projectUrl: 'https://synthetic.test', installationId: 'install', commandType: 'capital.contribute', payloadVersion: 1,
    payloadJson: '{"amountMinor":100}', payloadHash: jest.requireActual('node:crypto').createHash('sha256').update('{"amountMinor":100}').digest('hex'), localResultJson: '{"id":"result"}', localSequence: 1, attemptCount: 1, leaseId: 'lease' };
  const receipt: SyncReceipt = { accountId: row.accountId, projectUrl: row.projectUrl, operationId: row.operationId, businessId: row.businessId, payloadHash: row.payloadHash, result: { id: 'result' }, coveredOperationIds: [], commitReference: 'commit' };
  const store = { claim: jest.fn().mockResolvedValueOnce(row).mockResolvedValue(null), awaiting: jest.fn().mockResolvedValue(undefined), confirm: jest.fn().mockResolvedValue(undefined), fail: jest.fn().mockResolvedValue(undefined), summary: jest.fn() } as jest.Mocked<OutboxStore>;
  const delivery = { eligibleBusinesses: jest.fn().mockResolvedValue([row.businessId]), upload: jest.fn().mockResolvedValue({}), reconcile: jest.fn().mockResolvedValue(receipt), assertCurrent: jest.fn() } as jest.Mocked<SyncDelivery>;
  const worker = new SyncWorker(store, delivery, { now: () => 1000, random: () => 0, leaseId: () => 'lease', timeoutMs: 100 });
  return { row, store, delivery, worker };
}
beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

test('hung eligibility and hung body/reconciliation are bounded, and stopping settles immediately', async () => {
  const first = fixture(); first.delivery.eligibleBusinesses.mockImplementation(() => new Promise(() => {}));
  const pending = expect(first.worker.run()).rejects.toMatchObject({ code: 'network' });
  await jest.advanceTimersByTimeAsync(101); await pending;
  expect(first.store.claim).not.toHaveBeenCalled();
  const second = fixture(); second.delivery.reconcile.mockImplementation(() => new Promise(() => {}));
  const work = second.worker.run(); await jest.advanceTimersByTimeAsync(101); await work;
  expect(second.store.confirm).not.toHaveBeenCalled();
  expect(second.store.fail).toHaveBeenCalledWith(second.row, 'retry_scheduled', 'network', 1500, undefined);
  const third = fixture(); third.delivery.eligibleBusinesses.mockImplementation(() => new Promise(() => {}));
  const stopped = expect(third.worker.run()).rejects.toMatchObject({ code: 'network' });
  third.worker.stop(); await stopped;
});

test('late response after timeout cannot advance or confirm a command', async () => {
  const f = fixture(); let resolve!: (value: unknown) => void;
  f.delivery.upload.mockImplementation(() => new Promise(done => { resolve = done; }));
  const work = f.worker.run(); await jest.advanceTimersByTimeAsync(101); await work;
  resolve({ committed: true }); await jest.advanceTimersByTimeAsync(0);
  expect(f.store.awaiting).not.toHaveBeenCalled(); expect(f.store.confirm).not.toHaveBeenCalled();
  expect(f.store.fail).toHaveBeenCalledTimes(1);
});

test('integrity errors stop before HTTP and Retry-After overrides exponential backoff', async () => {
  const f = fixture(); f.row.payloadHash = '0'.repeat(64);
  await f.worker.run();
  expect(f.delivery.upload).not.toHaveBeenCalled();
  expect(f.store.fail).toHaveBeenCalledWith(f.row, 'requires_review', 'integrity', 0, undefined);
  const limited = fixture(); limited.delivery.upload.mockRejectedValue(new SyncFailure('rate_limited', 60_000));
  await limited.worker.run();
  expect(limited.store.fail).toHaveBeenCalledWith(limited.row, 'retry_scheduled', 'rate_limited', 61_000, undefined);
  expect(retryDelay(100, 1)).toBe(300_000);
});

test('repeated triggers share one flight and upload at most twenty commands per batch', async () => {
  const f = fixture(); f.store.claim.mockReset().mockResolvedValue(f.row);
  const a = f.worker.run(); expect(f.worker.run()).toBe(a); await a;
  expect(f.delivery.upload).toHaveBeenCalledTimes(20);
  expect(f.worker.needsAnotherBatch()).toBe(true);
});

test('oldest backlog cannot monopolize short batches and revoked businesses lose their turn', async () => {
  const f = fixture();
  const ids = ['old', 'inactive', 'revoked'];
  f.delivery.eligibleBusinesses.mockResolvedValue(ids);
  f.store.claim.mockReset().mockImplementation(async (_, leaseId, allowed) => {
    const businessId = ids.find(id => allowed.includes(id));
    return businessId ? { ...f.row, businessId, leaseId } : null;
  });
  const worker = new SyncWorker(f.store, f.delivery, { now: Date.now, random: () => 0, leaseId: () => 'lease', maxOperations: 1 });
  await worker.run();
  await worker.run();
  f.delivery.eligibleBusinesses.mockResolvedValue(['old', 'inactive']);
  await worker.run();
  expect(f.delivery.upload.mock.calls.map(([row]) => row.businessId)).toEqual(['old', 'inactive', 'old']);
});

test('stop during an empty priority claim prevents fallback into another session', async () => {
  const f = fixture();
  f.delivery.eligibleBusinesses.mockResolvedValue(['business', 'inactive']);
  const worker = new SyncWorker(f.store, f.delivery, { now: Date.now, random: () => 0, leaseId: () => 'lease', maxOperations: 1 });
  await worker.run();
  f.store.claim.mockImplementationOnce(async () => { worker.stop(); return null; });
  await expect(worker.run()).rejects.toThrow('stopped');
  expect(f.store.claim).toHaveBeenCalledTimes(2);
  expect(f.delivery.upload).toHaveBeenCalledTimes(1);
});

test('a transient reservation failure schedules a retry without polling full ranges', async () => {
  const f = fixture();
  let now = 1000;
  const replenish = jest.fn().mockResolvedValueOnce(30_000).mockResolvedValue(undefined);
  const worker = new SyncWorker(f.store, { ...f.delivery, replenishNumberReservations: replenish }, {
    now: () => now, random: () => 0, leaseId: () => 'lease',
  });
  await worker.run();
  expect(worker.nextNumberRetryDelay()).toBe(30_000);
  await worker.run();
  expect(replenish).toHaveBeenCalledTimes(1);
  now += 30_000;
  await worker.run();
  expect(replenish).toHaveBeenCalledTimes(2);
  expect(worker.nextNumberRetryDelay()).toBeNull();
});

test('scheduler coalesces commit bursts, pauses on background and resumes without polling', async () => {
  const pump = jest.fn().mockResolvedValue(null); const error = jest.fn();
  const scheduler = new SyncScheduler(pump, error, 50);
  for (let i = 0; i < 50; i++) scheduler.trigger();
  await jest.advanceTimersByTimeAsync(49); expect(pump).not.toHaveBeenCalled();
  await jest.advanceTimersByTimeAsync(1); expect(pump).toHaveBeenCalledTimes(1);
  await jest.advanceTimersByTimeAsync(60_000); expect(pump).toHaveBeenCalledTimes(1);
  scheduler.conditions(false, true); scheduler.trigger();
  await jest.advanceTimersByTimeAsync(100); expect(pump).toHaveBeenCalledTimes(1);
  scheduler.conditions(true, true); await jest.advanceTimersByTimeAsync(50); expect(pump).toHaveBeenCalledTimes(2);
  scheduler.stop(); scheduler.trigger(); await jest.advanceTimersByTimeAsync(100); expect(pump).toHaveBeenCalledTimes(2);
  expect(error).not.toHaveBeenCalled();
});

test('new commits wake before a distant retry without postponing a nearer retry', async () => {
  const pump = jest.fn().mockResolvedValueOnce(60_000).mockResolvedValueOnce(500).mockResolvedValue(null);
  const scheduler = new SyncScheduler(pump, jest.fn(), 50);
  scheduler.trigger();
  await jest.advanceTimersByTimeAsync(50);
  scheduler.trigger();
  await jest.advanceTimersByTimeAsync(49);
  scheduler.trigger();
  expect(pump).toHaveBeenCalledTimes(1);
  await jest.advanceTimersByTimeAsync(1);
  expect(pump).toHaveBeenCalledTimes(2);
  await jest.advanceTimersByTimeAsync(490);
  scheduler.trigger();
  await jest.advanceTimersByTimeAsync(10);
  expect(pump).toHaveBeenCalledTimes(3);
  await jest.advanceTimersByTimeAsync(60_000);
  expect(pump).toHaveBeenCalledTimes(3);
  scheduler.stop();
});

test('scheduler honours persisted retry time and events arriving during a flight', async () => {
  let finish!: (value: number | null) => void;
  const pump = jest.fn().mockImplementationOnce(() => new Promise(done => { finish = done; })).mockResolvedValueOnce(500).mockResolvedValue(null);
  const scheduler = new SyncScheduler(pump, jest.fn(), 10);
  scheduler.trigger(); await jest.advanceTimersByTimeAsync(10); scheduler.trigger(); finish(null);
  await jest.advanceTimersByTimeAsync(10); expect(pump).toHaveBeenCalledTimes(2);
  await jest.advanceTimersByTimeAsync(499); expect(pump).toHaveBeenCalledTimes(2);
  await jest.advanceTimersByTimeAsync(1); expect(pump).toHaveBeenCalledTimes(3); scheduler.stop();
});

test('canonical intent preserves exact numbers and rejects unsafe/fractional values and secrets', () => {
  expect(canonicalJson({ z: 3, a: { y: 2, x: 1 }, absent: undefined })).toBe('{"a":{"x":1,"y":2},"z":3}');
  expect(canonicalJson({ amountMinor: Number.MAX_SAFE_INTEGER })).toContain('9007199254740991');
  for (const value of [0.1, Infinity, NaN, Number.MAX_SAFE_INTEGER + 1]) expect(() => canonicalJson({ value })).toThrow('safe integers');
  expect(() => canonicalJson({ password: 'private' })).toThrow('Credentials');
  const cyclic: Record<string, unknown> = {}; cyclic.self = cyclic;
  expect(() => canonicalJson(cyclic)).toThrow('plain JSON');
});

test('empty queue cannot claim all data synchronized until acceptance and recovery are complete', () => {
  expect(synchronizationState(EMPTY_SUMMARY, true, false, false)).toBe('local');
  expect(synchronizationState(EMPTY_SUMMARY, true, true, false)).toBe('local');
  expect(synchronizationState(EMPTY_SUMMARY, null, true, true)).toBe('local');
  expect(synchronizationState({ ...EMPTY_SUMMARY, unbound: 1 }, true, true, true)).toBe('local');
  expect(synchronizationState({ ...EMPTY_SUMMARY, review: 1 }, true, true, true)).toBe('conflicts');
});
