import { AuthError, type CloudAccountScope, type CloudAuthClient } from '@/cloud/client';
import { createProductionAdapter, type ProductionAdapterOptions } from './productionAdapter';
import { createDocumentNumberReservations, type NumberReservationRpc } from './documentNumberReservations';
import { createProductionPersistence } from './productionPersistence';
import { verifyPilotEligibility, type PilotDevice } from './pilotEligibility';
import { createPilotDeviceProof, type PilotProofRpc } from './pilotDeviceProof';
import { MAX_DOWNLOAD_PAGE_BYTES, type DownloadScope } from './download';
import { recoverSnapshot } from './snapshotRecovery';
import { recordRecoveredIdentities } from './recoveredIdentities';
import { SyncFailure, type SyncScope } from './types';

const MAX_RECEIPT_BYTES = 1024 * 1024;
const MAX_CONFLICT_BYTES = 4096;
const MAX_RESERVATION_BYTES = 4096;
type DeliveryRpc = Parameters<NonNullable<ProductionAdapterOptions['request']>>[0] | NumberReservationRpc | PilotProofRpc |
  'sync_pilot_eligibility_v1' | 'sync_pilot_enrollment_status_v1' | 'register_sync_device' | 'sync_snapshot';

/** Explicitly accepted account/business scopes only. This constructor does not
 * enroll a business, register a device, or turn on hosted synchronization. */
export function createProductionDelivery(input: {
  auth: CloudAuthClient;
  account: CloudAccountScope;
  acceptedBusinesses: readonly string[];
  deviceLabel?: string;
  persistence?: Partial<Pick<ProductionAdapterOptions, 'device' | 'evidence' | 'descendants' | 'resolve' |
    'confirmedDocumentPreferencesReceipt' | 'loadPrepared' | 'savePrepared'>>;
}) {
  const account = { ...input.account };
  const accepted = [...new Set(input.acceptedBusinesses)];
  const scope: SyncScope = { accountId: account.userId, projectUrl: account.url };
  const request = async (rpc: DeliveryRpc, args: Record<string, unknown>, signal: AbortSignal): Promise<unknown> => {
    const check = () => {
      input.auth.assertAccount(account);
      if (signal.aborted) throw new SyncFailure('network');
    };
    check();
    const controller = new AbortController();
    const abort = () => controller.abort();
    signal.addEventListener('abort', abort, { once: true });
    try {
      let response: Response;
      try { response = await input.auth.requestSyncRpc(account, rpc, args, controller.signal); }
      catch (error) {
        if (error instanceof AuthError) throw new SyncFailure(error.status === 0 ? 'network' : 'authorization');
        check();
        throw new SyncFailure('network');
      }
      check();
      const json = response.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase() === 'application/json';
      if (!response.ok) {
        const code = [401,403].includes(response.status) ? 'authorization' : response.status === 429 ? 'rate_limited' : response.status >= 500 ? 'server' : 'validation';
        const parseConflict = args.command === 'document_preferences_update_v2' ? documentPreferencesConflict
          : args.command === 'customer_update' || args.command === 'supplier_update' ? partyProfileConflict : undefined;
        let discrepancy: ReturnType<typeof partyProfileConflict> | ReturnType<typeof documentPreferencesConflict>;
        if (response.status === 400 && json && rpc === 'sync_post_command' && parseConflict &&
          Number(response.headers.get('content-length')) <= MAX_CONFLICT_BYTES) {
          try { discrepancy = parseConflict(await readReceipt(response.body, controller.signal, check, MAX_CONFLICT_BYTES)); }
          catch { check(); }
        }
        throw new SyncFailure(code, retryAfter(response.headers.get('Retry-After')), discrepancy);
      }
      if (!json) throw new SyncFailure('network');
      const responseLimit = rpc === 'sync_snapshot' ? MAX_DOWNLOAD_PAGE_BYTES
        : rpc === 'sync_post_command' || rpc === 'sync_post_reserved_document_v1' || rpc === 'sync_command_receipt'
        ? MAX_RECEIPT_BYTES : MAX_RESERVATION_BYTES;
      if (Number(response.headers.get('content-length')) > responseLimit) throw new SyncFailure('integrity');
      return await readReceipt(response.body, controller.signal, check, responseLimit);
    } finally {
      signal.removeEventListener('abort', abort);
      // Release the auth request and stop the native transport even when a
      // receipt was rejected before reading its body.
      controller.abort();
    }
  };
  const persistence = { ...createProductionPersistence(), ...input.persistence };
  const adapter = createProductionAdapter({
    ...persistence,
    financialTermsV1: process.env.EXPO_PUBLIC_TRADEBASE_RECOVERY_FIELDS_V1 === 'true',
    expenseRecoveryV1: process.env.EXPO_PUBLIC_TRADEBASE_RECOVERY_FIELDS_V1 === 'true',
    scope,
    assertCurrent: () => input.auth.assertAccount(account),
    eligibleBusinesses: async signal => {
      input.auth.assertAccount(account);
      if (signal.aborted) throw new SyncFailure('network');
      return [...accepted];
    },
    request,
  });
  const assertReservationScope = (businessId: unknown) => {
    input.auth.assertAccount(account);
    if (typeof businessId !== 'string' || !accepted.includes(businessId)) throw new SyncFailure('authorization');
  };
  const reservations = createDocumentNumberReservations(scope, (rpc, args, signal) => {
    assertReservationScope(args.business_id);
    return request(rpc, args, signal);
  });
  const numberReservations = {
    async beginCutover(businessId: string, signal?: AbortSignal) {
      assertReservationScope(businessId);
      await reservations.beginCutover(businessId, signal);
    },
    async replenish(businessId: string, signal: AbortSignal) {
      assertReservationScope(businessId);
      await reservations.replenish(businessId, signal);
    },
  };
  const verifyDeviceProof = createPilotDeviceProof(scope, request, () => input.auth.assertAccount(account));
  return Object.assign(adapter, {
    numberReservations,
    recoverBusinessSnapshot(device: Pick<DownloadScope, 'businessId' | 'deviceId' | 'generation'>, signal: AbortSignal) {
      const { businessId, deviceId, generation } = device;
      const assertCurrent = () => assertReservationScope(businessId);
      assertCurrent();
      const recoveryScope = { ...scope, businessId, deviceId, generation };
      return recoverSnapshot(recoveryScope,
        (args, requestSignal) => request('sync_snapshot', args, requestSignal), assertCurrent, signal).then(async result => {
        if (result.state === 'projection_checked' && result.recovery.projected) {
          await recordRecoveredIdentities(recoveryScope, () => {
            assertCurrent();
            if (signal.aborted) throw new SyncFailure('network');
          });
        }
        return result;
      });
    },
    async verifyDeviceProof(device: Pick<PilotDevice, 'businessId' | 'deviceId' | 'generation'>, enroll: boolean, signal: AbortSignal) {
      assertReservationScope(device.businessId);
      await verifyDeviceProof(device, enroll, signal);
    },
    async verifyPilot(device: PilotDevice, signal: AbortSignal): Promise<boolean> {
      assertReservationScope(device.businessId);
      const result = await request('sync_pilot_eligibility_v1', {
        p_business_id: device.businessId, p_device_id: device.deviceId, p_device_generation: device.generation,
      }, signal);
      return verifyPilotEligibility(result, scope.accountId, device);
    },
    async registerPilotDevice(businessId: string, registrationId: string, signal: AbortSignal): Promise<unknown> {
      assertReservationScope(businessId);
      return request('register_sync_device', {
        p_business_id: businessId, p_registration_id: registrationId, p_label: 'TradeBase financial pilot',
      }, signal);
    },
    async pilotEnrollmentStatus(businessId: string, registrationId: string, operationId: string, signal: AbortSignal) {
      assertReservationScope(businessId);
      const value = await request('sync_pilot_enrollment_status_v1', {
        p_business_id: businessId, p_registration_id: registrationId, p_initialization_operation_id: operationId,
      }, signal);
      const reply = value as Record<string, unknown> | null;
      if (!reply || reply.schemaVersion !== 1 || reply.accountId !== scope.accountId || reply.businessId !== businessId ||
        reply.registrationId !== registrationId || reply.initializationOperationId !== operationId || typeof reply.registrationAllowed !== 'boolean' ||
        (reply.deviceId !== null && (typeof reply.deviceId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(reply.deviceId)))) {
        throw new SyncFailure('integrity');
      }
      return { deviceId: reply.deviceId as string | null, registrationAllowed: reply.registrationAllowed };
    },
    async replenishNumberReservations(businesses: readonly string[], signal: AbortSignal): Promise<number | undefined> {
      let retryAfter: number | undefined;
      for (const businessId of new Set(businesses)) {
        if (signal.aborted) throw new SyncFailure('network');
        if (!accepted.includes(businessId)) continue;
        try { await numberReservations.replenish(businessId, signal); }
        catch (error) {
          input.auth.assertAccount(account);
          if (signal.aborted) throw new SyncFailure('network');
          if (error instanceof SyncFailure && ['network', 'server', 'rate_limited'].includes(error.code)) {
            retryAfter = Math.max(retryAfter ?? 0, error.retryAfterMs);
          }
        }
      }
      return retryAfter;
    },
  });
}

export async function readReceipt(body: Response['body'], signal: AbortSignal, check: () => void, byteLimit = MAX_RECEIPT_BYTES): Promise<unknown> {
  if (!body || typeof body.getReader !== 'function') throw new SyncFailure('network');
  const reader = body.getReader();
  const cancel = () => { void reader.cancel().catch(() => undefined); };
  signal.addEventListener('abort', cancel, { once: true });
  let complete = false;
  try {
    let bytes = new Uint8Array(0);
    let used = 0;
    while (true) {
      check();
      const { done, value } = await reader.read();
      check();
      if (done) break;
      const next = used + value.byteLength;
      // Count decoded HTTP bytes as they arrive. Content-Length may be absent
      // or describe compressed bytes and cannot be the only bound.
      if (next > byteLimit) throw new SyncFailure('integrity');
      if (next > bytes.length) {
        const grown = new Uint8Array(Math.min(byteLimit, Math.max(1024, next, bytes.length * 2)));
        grown.set(bytes);
        bytes = grown;
      }
      bytes.set(value, used);
      used = next;
    }
    complete = true;
    return JSON.parse(new TextDecoder().decode(bytes.subarray(0, used))) as unknown;
  } catch (error) {
    if (error instanceof SyncFailure) throw error;
    check();
    throw new SyncFailure('network');
  } finally {
    signal.removeEventListener('abort', cancel);
    if (!complete) cancel();
    reader.releaseLock();
  }
}

function partyProfileConflict(body: unknown) {
  if (!body || typeof body !== 'object') return undefined;
  const { code, message, details } = body as Record<string, unknown>;
  if (code !== '23514' || message !== 'Party profile changed since local capture' || typeof details !== 'string') return undefined;
  const versions: unknown = JSON.parse(details);
  if (!versions || typeof versions !== 'object') return undefined;
  const { expectedVersion, serverVersion } = versions as Record<string, unknown>;
  if (typeof expectedVersion !== 'number' || !Number.isSafeInteger(expectedVersion) || expectedVersion < 1 ||
    typeof serverVersion !== 'number' || !Number.isSafeInteger(serverVersion) || serverVersion < 1) return undefined;
  return { field: 'party_profile', expectedVersion, serverVersion };
}

function documentPreferencesConflict(body: unknown) {
  if (!body || typeof body !== 'object') return undefined;
  const { code, message } = body as Record<string, unknown>;
  if (code !== '23514' || message !== 'Document preference revisions changed since local capture') return undefined;
  return { field: 'document_preferences', reason: 'authoritative_revision_changed' };
}

function retryAfter(value: string | null): number {
  if (!value) return 0;
  if (/^\d{1,6}$/.test(value)) return Math.min(300_000, Number(value) * 1000);
  const at = Date.parse(value);
  return Number.isFinite(at) ? Math.min(300_000, Math.max(0, at - Date.now())) : 0;
}
