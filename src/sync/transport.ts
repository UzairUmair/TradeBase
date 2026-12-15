import { AuthError, type CloudAccountScope, type CloudAuthClient } from '@/cloud/client';
import { canonicalJson, utf8Bytes } from './canonical';
import { SyncFailure, type OutboxCommand, type SyncReceipt } from './types';
import type { SyncDelivery } from './worker';

export interface CommandAdapter {
  prepare(row: OutboxCommand): Promise<{ command: string; payload: Record<string, unknown> }>;
  /** Compare authorized cloud records to original local results, including children. */
  reconcile(row: OutboxCommand, serverResult: unknown, signal: AbortSignal): Promise<{ commitReference: string; coveredOperationIds: string[] }>;
}
export function retryAfterMs(value: string | null, now: number): number {
  if (!value) return 0;
  if (/^\d+$/.test(value)) { const seconds = Number(value); return Number.isSafeInteger(seconds) && seconds <= Number.MAX_SAFE_INTEGER / 1000 ? seconds * 1000 : 0; }
  const date = Date.parse(value);
  return Number.isFinite(date) ? Math.max(0, date - now) : 0;
}
async function json(response: Response): Promise<unknown> {
  if (!response.ok) throw new SyncFailure([401,403].includes(response.status) ? 'authorization' : response.status === 429 ? 'rate_limited' : response.status >= 500 ? 'server' : 'validation', retryAfterMs(response.headers.get('Retry-After'), Date.now()));
  if (!response.headers.get('content-type')?.includes('application/json')) throw new SyncFailure('network'); // Includes captive portals.
  if (Number(response.headers.get('content-length')) > 1024 * 1024) throw new SyncFailure('integrity');
  const text = await response.text();
  if (utf8Bytes(text) > 1024 * 1024) throw new SyncFailure('integrity');
  try { return JSON.parse(text); } catch { throw new SyncFailure('network'); }
}

/** Existing RPC + durable authorized receipt. Never trusts an HTTP 200 alone. */
export function createCommandDelivery(auth: CloudAuthClient, account: CloudAccountScope, adapter: CommandAdapter,
  eligibleBusinesses: SyncDelivery['eligibleBusinesses']): SyncDelivery {
  const scope = { ...account };
  const check = () => auth.assertAccount(scope);
  const matches = (row: OutboxCommand) => { check(); if (row.accountId !== scope.userId || row.projectUrl !== scope.url) throw new SyncFailure('authorization'); };
  const request = async (row: OutboxCommand, signal: AbortSignal, write: boolean) => {
    matches(row);
    const prepared = await adapter.prepare(row);
    matches(row);
    if (signal.aborted) throw new SyncFailure('network');
    try {
      return { prepared, data: await json(await auth.requestSyncCommand(scope, { businessId: row.businessId, operationId: row.operationId, ...(write ? prepared : {}) }, signal)) };
    } catch (error) { if (error instanceof AuthError) throw new SyncFailure(error.status === 0 ? 'network' : 'authorization'); throw error; }
  };
  return {
    assertCurrent: check, eligibleBusinesses,
    upload: async (row, signal) => {
      // A prior attempt might already have committed. Query before any uncertain replay.
      if (row.attemptCount > 1) {
        const existing = await request(row, signal, false);
        if (Array.isArray(existing.data) && existing.data.length === 1) return existing;
        if (!Array.isArray(existing.data) || existing.data.length !== 0) throw new SyncFailure('integrity');
      }
      await request(row, signal, true);
      return request(row, signal, false);
    },
    reconcile: async (row, response, signal): Promise<SyncReceipt> => {
      matches(row);
      const { prepared, data } = response as Awaited<ReturnType<typeof request>>;
      if (!Array.isArray(data) || data.length !== 1) throw new SyncFailure('integrity');
      const saved = data[0];
      if (!saved || saved.id !== row.operationId || saved.actor_user_id !== scope.userId || saved.command !== prepared.command || canonicalJson(saved.payload) !== canonicalJson(prepared.payload) || saved.result === null || saved.result === undefined) throw new SyncFailure('integrity');
      const reconciled = await adapter.reconcile(row, saved.result, signal);
      matches(row);
      if (signal.aborted) throw new SyncFailure('network');
      return { accountId: scope.userId, projectUrl: scope.url, operationId: row.operationId, businessId: row.businessId, payloadHash: row.payloadHash,
        result: saved.result, ...reconciled };
    },
  };
}
