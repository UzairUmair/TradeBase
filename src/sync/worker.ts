import { CryptoDigestAlgorithm, digestStringAsync } from 'expo-crypto';
import { canonicalJson, utf8Bytes } from './canonical';
import { SyncFailure, type OutboxCommand, type OutboxStore, type SyncReceipt } from './types';

export interface SyncDelivery {
  /** Must include accepted scope AND a current server-issued device entitlement. */
  eligibleBusinesses(signal: AbortSignal): Promise<readonly string[]>;
  /** Submit original ID, or query its receipt following an uncertain attempt. */
  upload(row: OutboxCommand, signal: AbortSignal): Promise<unknown>;
  /** Verify durable receipt, IDs and authoritative effects before returning. */
  reconcile(row: OutboxCommand, response: unknown, signal: AbortSignal): Promise<SyncReceipt>;
  assertCurrent(): void;
}
export function retryDelay(attempt: number, random: number, retryAfter = 0): number {
  const ceiling = Math.min(300_000, 1000 * 2 ** Math.min(Math.max(0, attempt - 1), 9));
  return Math.max(retryAfter, Math.floor(ceiling * (0.5 + Math.min(1, Math.max(0, random)) * 0.5)));
}

/** One flight per instance; durable SQLite leases coordinate other runtimes. */
export class SyncWorker {
  private flight: Promise<void> | null = null;
  private controller: AbortController | null = null;
  constructor(private store: OutboxStore, private delivery: SyncDelivery, private options: {
    now: () => number; random: () => number; leaseId: () => string;
    timeoutMs?: number; maxOperations?: number; maxPayloadBytes?: number;
  }) {}
  stop() { this.controller?.abort(); }
  run(): Promise<void> {
    if (this.flight) return this.flight;
    const controller = new AbortController(); this.controller = controller;
    const check = () => { if (controller.signal.aborted) throw new Error('Synchronization stopped.'); this.delivery.assertCurrent(); };
    const flight = (async () => {
      check();
      const timeoutMs = Math.min(25_000, Math.max(1, this.options.timeoutMs ?? 25_000));
      const eligible = await bounded(controller.signal, timeoutMs, signal => this.delivery.eligibleBusinesses(signal));
      check();
      if (!eligible.length) return;
      let bytes = 0;
      const paused = new Set<string>();
      for (let count = 0; count < Math.min(20, Math.max(1, this.options.maxOperations ?? 20)); count++) {
        check();
        const remainingBytes = Math.min(256 * 1024, this.options.maxPayloadBytes ?? 256 * 1024) - bytes;
        if (remainingBytes <= 0) break;
        const row = await this.store.claim(this.options.now(), this.options.leaseId(), eligible.filter(id => !paused.has(id)), remainingBytes);
        if (!row) break;
        check(); bytes += utf8Bytes(row.payloadJson);
        try {
          // Race the whole refresh/upload/reconciliation, including response-body reads.
          // Late completions never write SQLite; the controller aborts their HTTP work.
          const receipt = await bounded(controller.signal, timeoutMs, async signal => {
              if (canonicalJson(JSON.parse(row.payloadJson)) !== row.payloadJson || await digestStringAsync(CryptoDigestAlgorithm.SHA256, row.payloadJson) !== row.payloadHash) throw new SyncFailure('integrity');
              check();
              if (signal.aborted) throw new SyncFailure('network');
              const response = await this.delivery.upload(row, signal);
              if (signal.aborted) throw new SyncFailure('network');
              check();
              await this.store.awaiting(row);
              if (signal.aborted) throw new SyncFailure('network');
              return this.delivery.reconcile(row, response, signal);
          });
          check();
          await this.store.confirm(row, receipt, this.options.now());
        } catch (error) {
          // Account transitions leave the old lease recoverable; never write another workspace.
          check();
          const failure = error instanceof SyncFailure ? error : new SyncFailure('network');
          const transient = ['network', 'server', 'rate_limited'].includes(failure.code);
          await this.store.fail(row, transient ? 'retry_scheduled' : failure.code === 'authorization' ? 'authorization_required' : 'requires_review', failure.code,
            transient ? this.options.now() + retryDelay(row.attemptCount, this.options.random(), failure.retryAfterMs) : 0, failure.discrepancy);
          paused.add(row.businessId);
          if (failure.code === 'authorization') break;
        }
      }
    })();
    this.flight = flight;
    void flight.finally(() => { if (this.flight === flight) { this.flight = null; this.controller = null; } }).catch(() => undefined);
    return flight;
  }
}

/** Abort also settles a provider that ignores its signal; late results are unused. */
async function bounded<T>(parent: AbortSignal, timeoutMs: number, work: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let cancel = () => {};
  try {
    return await Promise.race([
      new Promise<never>((_, reject) => {
        cancel = () => { controller.abort(); reject(new SyncFailure('network')); };
        parent.addEventListener('abort', cancel, { once: true });
        timer = setTimeout(cancel, timeoutMs);
        if (parent.aborted) cancel();
      }),
      Promise.resolve().then(() => { if (controller.signal.aborted) throw new SyncFailure('network'); return work(controller.signal); }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
    parent.removeEventListener('abort', cancel);
    controller.abort();
  }
}
