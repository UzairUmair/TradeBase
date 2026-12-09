import { AppState } from 'react-native';
import * as Network from 'expo-network';
import { randomUUID } from 'expo-crypto';
import { getAccountScope, inReadTransaction } from '@/database/client';
import { useAccountSessionStore } from '@/stores/accountSessionStore';
import { useAppStore } from '@/stores/appStore';
import { subscribeCommittedCommands } from './events';
import { SyncScheduler } from './scheduler';
import { createOutboxStore } from './store';
import { EMPTY_SUMMARY, synchronizationState, useSyncStatus } from './status';
import { SyncFailure, type OutboxSummary, type SyncScope } from './types';
import { SyncWorker } from './worker';
import { AutomaticAttachmentSync } from './attachments';
import { TransferError, type AuthorizedRequest } from '@/cloud/attachments/types';

/** No environment switch can bypass unimplemented device/adapter/security gates. */
export const HOSTED_SYNC_ACCEPTED = false;
interface ApprovedSyncPilot extends SyncScope { businesses: readonly string[] }
let stopRuntime: (() => void) | null = null;
let wakeRuntime: (() => void) | null = null;
export function requestAutomaticSyncCheck() { wakeRuntime?.(); }

export function startAutomaticSync(pilot?: ApprovedSyncPilot): () => void {
  stopRuntime?.();
  let stopped = false;
  let connected: boolean | null = null;
  let active = AppState.currentState === 'active';
  let worker: SyncWorker | null = null;
  let attachments: AutomaticAttachmentSync | null = null;
  let workspaceGeneration: number | null = null;
  const canTransfer = () => active && connected !== false;
  const reset = () => { worker?.stop(); worker = null; attachments?.stop(); attachments = null; workspaceGeneration = null; useSyncStatus.setState({ businessId: '', state: 'local', summary: EMPTY_SUMMARY, accepted: false, connected }); };
  const scheduler = new SyncScheduler(async () => {
    const account = getAccountScope();
    const session = useAccountSessionStore.getState();
    if (!account || session.user?.id !== account.userId || !['ready','authorized_offline','business_selection','no_businesses'].includes(session.phase)) { reset(); return null; }
    if (workspaceGeneration !== account.generation) {
      reset();
      const scope = { accountId: account.userId, projectUrl: account.projectUrl };
      const accepted = HOSTED_SYNC_ACCEPTED && pilot?.accountId === scope.accountId && pilot?.projectUrl === scope.projectUrl
        ? [...pilot.businesses] : [];
      const delivery = {
        eligibleBusinesses: async () => [],
        upload: async () => { throw new SyncFailure('unsupported'); },
        reconcile: async () => { throw new SyncFailure('unsupported'); },
        assertCurrent: () => { if (getAccountScope()?.generation !== account.generation) throw new Error('Account changed.'); },
      };
      if (accepted.length) {
        const [{ cloudAuth }, { createProductionDelivery }] = await Promise.all([import('@/cloud/runtime'), import('./productionDelivery')]);
        if (stopped || getAccountScope()?.generation !== account.generation) return null;
        const accountBinding = cloudAuth.captureAccount();
        if (accountBinding.userId !== scope.accountId || accountBinding.url !== scope.projectUrl) return null;
        worker = new SyncWorker(createOutboxStore(scope), createProductionDelivery({
          auth: cloudAuth, account: accountBinding, acceptedBusinesses: accepted,
        }), { now: Date.now, random: Math.random, leaseId: randomUUID });
      } else {
        worker = new SyncWorker(createOutboxStore(scope), delivery, { now: Date.now, random: Math.random, leaseId: randomUUID });
      }
      workspaceGeneration = account.generation;
    }
    if (!attachments) {
      // Same scheduler/lifetime as financial delivery. Gateway acceptance and
      // acknowledged entity mappings are still required before replacing this policy.
      const denied = () => { throw new TransferError('permission'); };
      const request: AuthorizedRequest = Object.assign(async () => denied(), { assertCurrent: denied });
      attachments = new AutomaticAttachmentSync({ scope: { accountId: account.userId, projectUrl: account.projectUrl }, request,
        policy: { attachmentsAccepted: false, assertCurrent: denied, eligibleScopes: async () => [],
          resolveEntity: async () => null, network: async () => ({ online: connected === true, wifi: false }) } });
    }
    let attachmentRetry: number | null = null;
    if (canTransfer()) {
      await worker!.run();
      if (stopped || getAccountScope()?.generation !== account.generation) return null;
      if (canTransfer() && attachments) attachmentRetry = await attachments.run();
    }
    const businessId = useAppStore.getState().activeBusinessId;
    const summary = await inReadTransaction(db => db.getFirstAsync<OutboxSummary>(`SELECT
      COUNT(*) FILTER(WHERE status<>'confirmed' AND parent_operation_id IS NULL) AS pending,
      COUNT(*) FILTER(WHERE status IN ('requires_review','authorization_required','dependency_blocked')) AS review,
      COUNT(*) FILTER(WHERE status='confirmed' AND parent_operation_id IS NULL) AS confirmed,
      COUNT(*) FILTER(WHERE status IN ('uploading','awaiting_confirmation')) AS active,
      COUNT(*) FILTER(WHERE account_id IS NULL OR project_url IS NULL) AS unbound,NULL AS nextRetryAt
      FROM sync_outbox WHERE business_id=?`, businessId));
    if (stopped || getAccountScope()?.generation !== account.generation || useAppStore.getState().activeBusinessId !== businessId) return null;
    useSyncStatus.setState({ businessId, summary: summary!, state: synchronizationState(summary!, connected, HOSTED_SYNC_ACCEPTED, false), connected, accepted: HOSTED_SYNC_ACCEPTED });
    // Gated scopes never create retry polling or authentication traffic.
    if (!HOSTED_SYNC_ACCEPTED) return null;
    if (worker?.needsAnotherBatch()) return 0;
    const numberRetry = worker?.nextNumberRetryDelay() ?? null;
    if (numberRetry === null) return attachmentRetry;
    return attachmentRetry === null ? numberRetry : Math.min(attachmentRetry, numberRetry);
  }, () => { if (!stopped) useSyncStatus.setState({ state: 'local' }); });
  const network = (state: Network.NetworkState) => {
    connected = state.isConnected === false || state.isInternetReachable === false ? false : state.isConnected === true ? true : null;
    useSyncStatus.setState({ connected });
    if (connected === false) { worker?.stop(); attachments?.stop(); attachments = null; }
    // Still refresh local durable status when offline. The worker itself performs no HTTP.
    scheduler.conditions(active, true);
  };
  const app = AppState.addEventListener('change', state => { active = state === 'active'; if (!active) { worker?.stop(); attachments?.stop(); attachments = null; } scheduler.conditions(active, true); });
  const net = Network.addNetworkStateListener(network);
  void Network.getNetworkStateAsync().then(state => { if (!stopped) network(state); }).catch(() => undefined);
  const commit = subscribeCommittedCommands(() => scheduler.trigger());
  const sessions = useAccountSessionStore.subscribe((state, previous) => {
    if (state.user?.id !== previous.user?.id || !['ready','authorized_offline','business_selection','no_businesses'].includes(state.phase)) reset();
    scheduler.trigger();
  });
  const business = useAppStore.subscribe((state, previous) => { if (state.activeBusinessId !== previous.activeBusinessId) scheduler.trigger(); });
  scheduler.trigger();
  const wake = () => scheduler.trigger();
  wakeRuntime = wake;
  const stop = () => { stopped = true; scheduler.stop(); reset(); app.remove(); net.remove(); commit(); sessions(); business(); if (stopRuntime === stop) stopRuntime = null; if (wakeRuntime === wake) wakeRuntime = null; };
  stopRuntime = stop;
  return stop;
}
