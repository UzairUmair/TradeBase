import { AuthError, type CloudAccountScope, type CloudAuthClient } from '@/cloud/client';
import { utf8Bytes } from './canonical';
import { createProductionAdapter, type ProductionAdapterOptions } from './productionAdapter';
import { createProductionPersistence } from './productionPersistence';
import { SyncFailure, type SyncScope } from './types';

const MAX_RECEIPT_BYTES = 1024 * 1024;

/** Explicitly accepted account/business scopes only. This constructor does not
 * enroll a business, register a device, or turn on hosted synchronization. */
export function createProductionDelivery(input: {
  auth: CloudAuthClient;
  account: CloudAccountScope;
  acceptedBusinesses: readonly string[];
  deviceLabel?: string;
  persistence?: Partial<Pick<ProductionAdapterOptions, 'device' | 'evidence' | 'descendants' | 'resolve' | 'loadPrepared' | 'savePrepared'>>;
}) {
  const account = { ...input.account };
  const accepted = [...new Set(input.acceptedBusinesses)];
  const scope: SyncScope = { accountId: account.userId, projectUrl: account.url };
  const request: NonNullable<ProductionAdapterOptions['request']> = async (rpc, args, signal) => {
    input.auth.assertAccount(account);
    if (signal.aborted) throw new SyncFailure('network');
    let response: Response;
    try { response = await input.auth.requestSyncRpc(account, rpc, args, signal); }
    catch (error) {
      if (error instanceof AuthError) throw new SyncFailure(error.status === 0 ? 'network' : 'authorization');
      input.auth.assertAccount(account);
      throw new SyncFailure('network');
    }
    input.auth.assertAccount(account);
    if (!response.ok) throw new SyncFailure([401,403].includes(response.status) ? 'authorization' : response.status === 429 ? 'rate_limited' : response.status >= 500 ? 'server' : 'validation', retryAfter(response.headers.get('Retry-After')));
    if (!response.headers.get('content-type')?.includes('application/json')) throw new SyncFailure('network');
    const declared = Number(response.headers.get('content-length'));
    if (Number.isFinite(declared) && declared > MAX_RECEIPT_BYTES) throw new SyncFailure('integrity');
    const text = await response.text();
    input.auth.assertAccount(account);
    if (signal.aborted) throw new SyncFailure('network');
    if (utf8Bytes(text) > MAX_RECEIPT_BYTES) throw new SyncFailure('integrity');
    try { return JSON.parse(text) as unknown; } catch { throw new SyncFailure('network'); }
  };
  const persistence = { ...createProductionPersistence(), ...input.persistence };
  return createProductionAdapter({
    ...persistence,
    scope,
    assertCurrent: () => input.auth.assertAccount(account),
    eligibleBusinesses: async signal => {
      input.auth.assertAccount(account);
      if (signal.aborted) throw new SyncFailure('network');
      return [...accepted];
    },
    request,
  });
}

function retryAfter(value: string | null): number {
  if (!value) return 0;
  if (/^\d{1,6}$/.test(value)) return Math.min(300_000, Number(value) * 1000);
  const at = Date.parse(value);
  return Number.isFinite(at) ? Math.min(300_000, Math.max(0, at - Date.now())) : 0;
}
