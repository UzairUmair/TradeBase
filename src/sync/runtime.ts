import { AppState, Platform } from 'react-native';
import * as Network from 'expo-network';
import { randomUUID } from 'expo-crypto';
import { getAccountScope, inReadTransaction } from '@/database/client';
import { useAccountSessionStore } from '@/stores/accountSessionStore';
import { useAppStore } from '@/stores/appStore';
import { subscribeCommittedCommands } from './events';
import { SyncScheduler } from './scheduler';
import { createOutboxStore } from './store';
import { EMPTY_SUMMARY, synchronizationState, useSyncStatus } from './status';
import { SyncFailure, type OutboxSummary } from './types';
import { bounded, retryDelay, SyncWorker } from './worker';
import { loadPilotDevices, nextPilotDeliveryDelay } from './pilotEligibility';
import { createPilotDelivery } from './pilotDelivery';
import { findPilotEnrollmentCandidates, prepareInitialPilot } from './pilotProvisioning';
import { cloudAuth } from '@/cloud/runtime';
import { resumeOnlineAccount } from '@/services/accountCoordinator';
import { AutomaticAttachmentSync } from './attachments';
import { TransferError, type EntityType } from '@/cloud/attachments/types';
import type { AttachmentEntity } from '@/services/attachmentValidation';
import { resolveConfirmedEntity } from './productionPersistence';
import { createAttachmentTransport } from '@/cloud/attachments/authTransport';
import { subscribeInvoiceDefaultWake } from '@/services/invoiceDefaultStore';
import { createInvoiceTemplateSync } from './invoiceTemplateSync';

let stopRuntime: (() => void) | null = null;
let wakeRuntime: (() => void) | null = null;
export function requestAutomaticSyncCheck() { wakeRuntime?.(); }

const attachmentEntityTypes: Record<AttachmentEntity, EntityType> = {
  business: 'businesses', customer: 'customers', supplier: 'suppliers', catalog_item: 'catalog_items',
  invoice: 'financial_documents', purchase: 'financial_documents', expense: 'financial_documents', payment: 'payments',
};

export function startAutomaticSync(): () => void {
  stopRuntime?.();
  let stopped = false;
  let connected: boolean | null = null;
  let active = AppState.currentState === 'active';
  let worker: SyncWorker | null = null;
  let pilot: ReturnType<typeof createPilotDelivery> | null = null;
  let workerKey = '';
  let attachments: AutomaticAttachmentSync | null = null;
  let attachmentRevision: number | null = null;
  let workspaceGeneration: number | null = null;
  let accountRetryAt = 0;
  let enrollment: AbortController | null = null;
  const enrollmentChecks = new Map<string, { attempts: number; retryAt: number }>();
  const canTransfer = () => active && connected === true;
  const templates = createInvoiceTemplateSync(canTransfer);
  const settingsScheduler = new SyncScheduler(() => templates.run(), () => undefined);
  settingsScheduler.conditions(active, false);
  const clearWorker = () => { worker?.stop(); worker = null; pilot = null; workerKey = ''; };
  const clearEnrollment = () => { enrollment?.abort(); enrollmentChecks.clear(); };
  const reset = () => { templates.cancel(); clearWorker(); clearEnrollment(); attachments?.stop(); attachments = null; workspaceGeneration = null; accountRetryAt = 0; useSyncStatus.setState({ businessId: '', state: 'local', summary: EMPTY_SUMMARY, accepted: false, connected }); };
  const scheduler = new SyncScheduler(async () => {
    const account = getAccountScope();
    const session = useAccountSessionStore.getState();
    if (!account || session.user?.id !== account.userId || !['ready','authorized_offline','business_selection','no_businesses'].includes(session.phase)) { reset(); return null; }
    if (workspaceGeneration !== account.generation) {
      reset();
      workspaceGeneration = account.generation;
    }
    const scope = { accountId: account.userId, projectUrl: account.projectUrl };
    const isCurrent = () => !stopped && getAccountScope()?.generation === account.generation &&
      useAccountSessionStore.getState().user?.id === scope.accountId;
    const readDevices = () => loadPilotDevices(scope, account.generation, useAccountSessionStore.getState().businesses);
    if (!session.online) {
      if (worker) clearWorker();
      if (canTransfer() && accountRetryAt <= Date.now()) {
        try { await resumeOnlineAccount(scope); accountRetryAt = 0; }
        catch (error) {
          if (!isCurrent()) return null;
          if (error instanceof SyncFailure && error.code === 'network') {
            accountRetryAt = Date.now() + 30_000;
          }
        }
        if (!isCurrent()) return null;
      }
    } else if (canTransfer()) {
      const devices = await readDevices();
      if (!isCurrent()) return null;
      if (!devices.length) {
        clearWorker();
      } else {
        if (!isCurrent() || !canTransfer()) return null;
        const accountBinding = cloudAuth.captureAccount();
        if (accountBinding.userId !== scope.accountId || accountBinding.url !== scope.projectUrl) return null;
        const key = JSON.stringify([accountBinding.revision, devices.map(device => [device.businessId, device.deviceId, device.generation])]);
        if (key !== workerKey) {
          clearWorker();
          pilot = createPilotDelivery({ auth: cloudAuth, account: accountBinding, devices, readDevices,
            assertCurrent: () => {
              if (!isCurrent() || !canTransfer() || !useAccountSessionStore.getState().online) throw new SyncFailure('authorization');
            },
          });
          worker = new SyncWorker(createOutboxStore(scope), pilot.delivery, { now: Date.now, random: Math.random, leaseId: randomUUID });
          workerKey = key;
        }
      }
    }
    if (process.env.EXPO_PUBLIC_TRADEBASE_RECOVERY_FIELDS_V1 === 'true' &&
        canTransfer() && useAccountSessionStore.getState().online) {
      const binding = cloudAuth.captureAccount();
      if (!attachments || attachmentRevision !== binding.revision) {
        attachments?.stop();
        attachmentRevision = binding.revision;
        const assertCurrent = () => {
          if (!isCurrent() || !canTransfer() || !useAccountSessionStore.getState().online ||
              binding.userId !== scope.accountId || binding.url !== scope.projectUrl) throw new TransferError('permission');
          cloudAuth.assertAccount(binding);
        };
        const request = createAttachmentTransport(cloudAuth, binding);
        attachments = new AutomaticAttachmentSync({ scope, request,
          policy: { attachmentsAccepted: true, uploadsAccepted: true, assertCurrent,
            eligibleScopes: async () => {
              const devices = await readDevices();
              const accepted = new Set(pilot?.acceptedBusinesses());
              return useAccountSessionStore.getState().businesses
                .filter(row => row.localAvailable && !row.archivedAt)
                .map(row => {
                  const device = devices.find(device => device.businessId === row.id && device.initialized && accepted.has(row.id));
                  return { businessId: row.id, cloudBusinessId: row.id,
                    device: device && { id: device.deviceId, generation: device.generation } };
                });
            },
            resolveEntity: async (file, grant) => {
              if (!grant.device) return null;
              try {
                const entityId = file.entity_type === 'business' && file.entity_id === grant.businessId
                  ? grant.cloudBusinessId
                  : await resolveConfirmedEntity({ ...scope, businessId: grant.businessId }, file.entity_type, file.entity_id);
                return { entityType: attachmentEntityTypes[file.entity_type], entityId };
              } catch (error) {
                if (error instanceof SyncFailure && error.code === 'unsupported') return null;
                throw error;
              }
            }, network: async () => ({ online: connected === true, wifi: false }) } });
      }
    }
    let attachmentRetry: number | null = null;
    let enrollmentDelay: number | null = null;
    if (canTransfer()) {
      try { await worker?.run(); }
      catch (error) {
        if (!isCurrent() || !canTransfer()) return null;
        if (!(error instanceof SyncFailure) || error.code !== 'network') throw error;
        pilot?.deferNetworkRetry();
      }
      if (!isCurrent()) return null;
      if (canTransfer() && attachments && useAccountSessionStore.getState().online) attachmentRetry = await attachments.run();
    }
    if (Platform.OS !== 'web' && canTransfer() && useAccountSessionStore.getState().online) {
      const owned = useAccountSessionStore.getState().businesses.filter(row =>
        row.ownerUserId === scope.accountId && row.role === 'owner' && row.localAvailable && !row.archivedAt,
      ).map(row => row.id);
      const candidates = await findPilotEnrollmentCandidates(scope, owned);
      if (!isCurrent() || !canTransfer()) return null;
      const ready = candidates.find(row => (enrollmentChecks.get(row.operationId)?.retryAt ?? 0) <= Date.now());
      if (ready) {
        const controller = new AbortController();
        enrollment = controller;
        try {
          const approved = await bounded(controller.signal, 25_000, signal => prepareInitialPilot({
            ...scope, auth: cloudAuth, businessId: ready.businessId, initializationOperationId: ready.operationId, signal, approvedOnly: true,
          }));
          if (approved?.active) scheduler.trigger();
          if (!controller.signal.aborted) enrollmentChecks.set(ready.operationId, { attempts: 0, retryAt: Infinity });
        } catch (error) {
          if (!isCurrent() || !canTransfer() || controller.signal.aborted) return null;
          const attempts = (enrollmentChecks.get(ready.operationId)?.attempts ?? 0) + 1;
          const retryAt = error instanceof SyncFailure && ['network', 'server', 'rate_limited'].includes(error.code)
            ? Date.now() + Math.max(10_000, retryDelay(attempts, Math.random(), error.retryAfterMs))
            : Infinity;
          enrollmentChecks.set(ready.operationId, { attempts, retryAt });
        } finally {
          if (enrollment === controller) enrollment = null;
        }
      }
      const deadlines = candidates.flatMap(row => {
        const next = enrollmentChecks.get(row.operationId)?.retryAt ?? Date.now();
        return Number.isFinite(next) ? [next] : [];
      });
      if (deadlines.length) enrollmentDelay = Math.max(0, Math.min(...deadlines) - Date.now());
    }
    const businessId = useAppStore.getState().activeBusinessId;
    const summary = await inReadTransaction(db => db.getFirstAsync<OutboxSummary>(`SELECT
      COUNT(*) FILTER(WHERE status<>'confirmed' AND parent_operation_id IS NULL) AS pending,
      COUNT(*) FILTER(WHERE status IN ('requires_review','authorization_required','dependency_blocked')) AS review,
      COUNT(*) FILTER(WHERE status='confirmed' AND parent_operation_id IS NULL) AS confirmed,
      COUNT(*) FILTER(WHERE status IN ('uploading','awaiting_confirmation')) AS active,
      COUNT(*) FILTER(WHERE account_id IS NULL OR project_url IS NULL) AS unbound,NULL AS nextRetryAt,
      (SELECT command_type FROM sync_outbox WHERE business_id=? AND parent_operation_id IS NULL AND status<>'confirmed' ORDER BY local_sequence LIMIT 1) AS firstKind,
      (SELECT last_error_code FROM sync_outbox WHERE business_id=? AND parent_operation_id IS NULL AND status<>'confirmed' ORDER BY local_sequence LIMIT 1) AS firstError
      FROM sync_outbox WHERE business_id=?`, businessId,businessId,businessId));
    if (!isCurrent() || useAppStore.getState().activeBusinessId !== businessId) return null;
    const accepted = pilot?.acceptedBusinesses().includes(businessId) ?? false;
    useSyncStatus.setState({ businessId, summary: summary ?? EMPTY_SUMMARY,
      state: synchronizationState(summary ?? EMPTY_SUMMARY, connected, accepted, false, accepted), connected, accepted });
    if (!canTransfer()) return null;
    if (!useAccountSessionStore.getState().online) return accountRetryAt > Date.now() ? accountRetryAt - Date.now() : null;
    if (!pilot) return attachmentRetry === null ? enrollmentDelay
      : enrollmentDelay === null ? attachmentRetry : Math.min(attachmentRetry, enrollmentDelay);
    if (worker?.needsAnotherBatch()) return 0;
    const deliveryRetry = await nextPilotDeliveryDelay(scope, pilot.eligibleBusinesses(), Date.now());
    const wakeups = [attachmentRetry, deliveryRetry, enrollmentDelay, worker?.nextNumberRetryDelay() ?? null, pilot.nextRetryDelay()]
      .filter((delay): delay is number => delay !== null);
    return wakeups.length ? Math.min(...wakeups) : null;
  }, () => { if (!stopped) useSyncStatus.setState({ state: 'local', accepted: false }); });
  const network = (state: Network.NetworkState) => {
    const previous = connected;
    connected = state.isConnected === false || state.isInternetReachable === false ? false : state.isConnected === true ? true : null;
    if (connected === true && previous !== true) { accountRetryAt = 0; enrollmentChecks.clear(); }
    useSyncStatus.setState({ connected });
    if (connected !== true) { templates.cancel(); worker?.stop(); clearEnrollment(); pilot?.clearApproval(); attachments?.stop(); attachments = null; }
    // Still refresh local durable status when offline. The worker itself performs no HTTP.
    scheduler.conditions(active, true);
    settingsScheduler.conditions(active, connected === true);
  };
  const app = AppState.addEventListener('change', state => { active = state === 'active'; if (!active) templates.cancel(); settingsScheduler.conditions(active, connected === true); if (!active) { worker?.stop(); clearEnrollment(); pilot?.clearApproval(); attachments?.stop(); attachments = null; } scheduler.conditions(active, true); });
  let receivedNetworkEvent = false;
  const net = Network.addNetworkStateListener(state => {
    receivedNetworkEvent = true;
    if (!stopped) network(state);
  });
  void Network.getNetworkStateAsync().then(state => { if (!stopped && !receivedNetworkEvent) network(state); }).catch(() => undefined);
  const commit = subscribeCommittedCommands(() => scheduler.trigger());
  const settingsCommit = subscribeInvoiceDefaultWake(() => settingsScheduler.trigger());
  const sessions = useAccountSessionStore.subscribe((state, previous) => {
    if (state.user?.id !== previous.user?.id || !['ready','authorized_offline','business_selection','no_businesses'].includes(state.phase)) reset();
    scheduler.trigger();
    settingsScheduler.trigger();
  });
  const business = useAppStore.subscribe((state, previous) => { if (state.activeBusinessId !== previous.activeBusinessId) scheduler.trigger(); });
  scheduler.trigger();
  const wake = () => scheduler.trigger();
  wakeRuntime = wake;
  const stop = () => { stopped = true; settingsScheduler.stop(); settingsCommit(); scheduler.stop(); reset(); app.remove(); net.remove(); commit(); sessions(); business(); if (stopRuntime === stop) stopRuntime = null; if (wakeRuntime === wake) wakeRuntime = null; };
  stopRuntime = stop;
  return stop;
}
