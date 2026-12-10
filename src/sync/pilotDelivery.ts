import { AuthError, type CloudAccountScope, type CloudAuthClient } from '@/cloud/client';
import { AuthFlowError } from '@/cloud/authDiagnostics';
import { createProductionDelivery } from './productionDelivery';
import type { PilotDevice } from './pilotEligibility';
import { SyncFailure } from './types';
import { retryDelay, type SyncDelivery } from './worker';

const approvalLifetimeMs = 60_000;
const transient = ['network', 'server', 'rate_limited'];

export function createPilotDelivery(input: {
  auth: CloudAuthClient;
  account: CloudAccountScope;
  devices: readonly PilotDevice[];
  assertCurrent(): void;
  readDevices(): Promise<readonly PilotDevice[]>;
}) {
  const delivery = createProductionDelivery({ auth: input.auth, account: input.account,
    acceptedBusinesses: input.devices.map(device => device.businessId) });
  const approvals = new Map<string, { expiry: number; session: number }>();
  const bootstrap = new Map<string, string>();
  let accepted: string[] = [];
  let eligible: string[] = [];
  let attempts = 0;
  let retryAt: number | null = null;
  const assertCurrent = () => {
    input.assertCurrent();
    delivery.assertCurrent();
  };
  const runtimeDelivery: SyncDelivery = {
    assertCurrent,
    async eligibleBusinesses(signal) {
      let retryAfter: number | undefined;
      const ready: string[] = [];
      accepted = [];
      eligible = [];
      bootstrap.clear();
      const check = () => {
        assertCurrent();
        if (signal.aborted) throw new SyncFailure('network');
      };
      check();
      if (retryAt !== null && Date.now() < retryAt) return [];
      for (const device of input.devices) {
        try {
          const session = await input.auth.preparePilotSession(input.account);
          check();
          const approval = approvals.get(device.businessId);
          if (!approval || approval.expiry <= Date.now() || approval.session !== session) {
            await delivery.verifyDeviceProof(device, false, signal);
            check();
            const approved = await delivery.verifyPilot(device, signal);
            check();
            if (!approved) { approvals.delete(device.businessId); continue; }
            approvals.set(device.businessId, { expiry: Date.now() + approvalLifetimeMs, session });
          }
          // The ranges may have all been spent offline. Established ranges
          // still permit delivery of those postings before replenishment.
          let current = (await input.readDevices()).find(row => row.businessId === device.businessId);
          check();
          if (current?.deviceId !== device.deviceId || current.generation !== device.generation) continue;
          if (!current.initialized) {
            bootstrap.set(device.businessId, current.initializationOperationId);
            continue;
          }
          if (!current.hasInitialRanges) {
            await delivery.numberReservations.replenish(device.businessId, signal);
            check();
            current = (await input.readDevices()).find(row => row.businessId === device.businessId);
            check();
          }
          if (current?.hasInitialRanges && current.deviceId === device.deviceId && current.generation === device.generation) {
            ready.push(device.businessId);
          }
        } catch (error) {
          check();
          approvals.delete(device.businessId);
          if (error instanceof SyncFailure && transient.includes(error.code)) {
            retryAfter = Math.max(retryAfter ?? 0, error.retryAfterMs);
          }
          if ((error instanceof AuthError && (error.status === 0 || error.status === 429 || error.status >= 500)) ||
            (error instanceof AuthFlowError && (['networkFailure', 'rateLimited'].includes(error.issue) || (error.status ?? 0) >= 500))) {
            retryAfter ??= 0;
          }
        }
      }
      if (retryAfter !== undefined) {
        retryAt = Date.now() + Math.max(10_000, retryDelay(++attempts, Math.random(), retryAfter));
      } else {
        attempts = 0;
        retryAt = null;
      }
      accepted = ready;
      eligible = [...ready, ...bootstrap.keys()];
      return eligible;
    },
    upload(row, signal) {
      const initial = bootstrap.get(row.businessId);
      if (!eligible.includes(row.businessId) || (initial !== undefined &&
        (row.operationId !== initial || row.commandType !== 'business.create'))) throw new SyncFailure('authorization');
      return delivery.upload(row, signal);
    },
    pauseBusinessAfterConfirmation: row => bootstrap.get(row.businessId) === row.operationId,
    reconcile: (row, response, signal) => delivery.reconcile(row, response, signal),
    replenishNumberReservations: (businesses, signal) => delivery.replenishNumberReservations(businesses, signal),
  };
  return {
    delivery: runtimeDelivery,
    acceptedBusinesses: () => accepted as readonly string[],
    eligibleBusinesses: () => eligible as readonly string[],
    clearApproval() { approvals.clear(); bootstrap.clear(); accepted = []; eligible = []; attempts = 0; retryAt = null; },
    deferNetworkRetry() {
      accepted = [];
      eligible = [];
      retryAt = Date.now() + Math.max(10_000, retryDelay(++attempts, Math.random()));
    },
    nextRetryDelay: () => retryAt === null ? null : Math.max(0, retryAt - Date.now()),
  };
}
