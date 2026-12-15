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
  replenishNumberReservations?(businesses: readonly string[], signal: AbortSignal): Promise<void | number>;
  pauseBusinessAfterConfirmation?(row: OutboxCommand): boolean;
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
  private numberRetryAttempts = 0;
  private numberRetryAt: number | null = null;
  private hasFullBatch = false;
  // Worker-local scheduling history only; never a source of authorization.
  private served = new Set<string>();
  constructor(private store: OutboxStore, private delivery: SyncDelivery, private options: {
    now: () => number; random: () => number; leaseId: () => string;
    timeoutMs?: number; maxOperations?: number; maxPayloadBytes?: number;
  }) {}
  stop() { this.controller?.abort(); }
  nextNumberRetryDelay(): number | null {
    return this.numberRetryAt === null ? null : Math.max(0, this.numberRetryAt - this.options.now());
  }
  needsAnotherBatch(): boolean { return this.hasFullBatch; }
  run(): Promise<void> {
    if (this.flight) return this.flight;
    const controller = new AbortController(); this.controller = controller;
    const check = () => { if (controller.signal.aborted) throw new Error('Synchronization stopped.'); this.delivery.assertCurrent(); };
    const flight = (async () => {
      this.hasFullBatch = false;
      check();
      const timeoutMs = Math.min(25_000, Math.max(1, this.options.timeoutMs ?? 25_000));
      const eligible = await bounded(controller.signal, timeoutMs, signal => this.delivery.eligibleBusinesses(signal));
      check();
      if (!eligible.length) return;
      let bytes = 0;
      const paused = new Set<string>();
      const limit = Math.min(20, Math.max(1, this.options.maxOperations ?? 20));
      for (let count = 0; count < limit; count++) {
        check();
        const remainingBytes = Math.min(256 * 1024, this.options.maxPayloadBytes ?? 256 * 1024) - bytes;
        if (remainingBytes <= 0) { this.hasFullBatch = true; break; }
        // SQLite chooses the oldest due head, independent of input order. Give
        // every ready business one turn before admitting repeats (even across batches).
        const available = eligible.filter(id => !paused.has(id));
        if (!available.length) break;
        const fresh = available.filter(id => !this.served.has(id));
        const claim = (ids: string[]) => this.store.claim(this.options.now(), this.options.leaseId(), ids, remainingBytes);
        let row = fresh.length ? await claim(fresh) : null;
        // A null claim with a partial budget may be a large due head.
        // Preserve its priority until a full budget is available.
        if (!row && fresh.length && bytes > 0) { this.hasFullBatch = true; break; }
        if (!row && fresh.length < available.length) {
          check();
          this.served.clear();
          row = await claim(available);
        }
        if (!row) break;
        check();
        if (!available.includes(row.businessId)) throw new SyncFailure('authorization');
        this.served.add(row.businessId);
        bytes += utf8Bytes(row.payloadJson);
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
          if (this.delivery.pauseBusinessAfterConfirmation?.(row)) {
            paused.add(row.businessId);
            this.hasFullBatch = true;
          }
          if (count === limit - 1) this.hasFullBatch = true;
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
      const replenish = this.delivery.replenishNumberReservations;
      if (replenish && (this.numberRetryAt === null || this.numberRetryAt <= this.options.now())) {
        let retryAfter: void | number;
        try {
          retryAfter = await bounded(controller.signal, timeoutMs, signal => replenish(eligible.filter(id => !paused.has(id)), signal));
        } catch (error) {
          check();
          if (!(error instanceof SyncFailure) || error.code !== 'network') throw error;
          retryAfter = error.retryAfterMs;
        }
        if (typeof retryAfter === 'number') {
          this.numberRetryAttempts += 1;
          this.numberRetryAt = this.options.now() + Math.max(10_000, retryDelay(this.numberRetryAttempts, this.options.random(), retryAfter));
        } else {
          this.numberRetryAttempts = 0;
          this.numberRetryAt = null;
        }
      }
    })();
    this.flight = flight;
    void flight.finally(() => { if (this.flight === flight) { this.flight = null; this.controller = null; } }).catch(() => undefined);
    return flight;
  }
}

/** Abort also settles a provider that ignores its signal; late results are unused. */
export async function bounded<T>(parent: AbortSignal, timeoutMs: number, work: (signal: AbortSignal) => Promise<T>): Promise<T> {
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
