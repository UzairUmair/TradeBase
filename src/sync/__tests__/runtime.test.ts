/// <reference types="jest" />
import { startAutomaticSync, requestAutomaticSyncCheck } from '../runtime';
import { useAccountSessionStore } from '@/stores/accountSessionStore';
import { useAppStore } from '@/stores/appStore';
import { useSyncStatus } from '../status';
import * as Network from 'expo-network';
import { AppState } from 'react-native';
import { getAccountScope, inReadTransaction } from '@/database/client';
import { markCommandChanged, publishCommittedCommands } from '../events';
import { loadPilotDevices, nextPilotDeliveryDelay } from '../pilotEligibility';
import { createPilotDelivery } from '../pilotDelivery';
import { findPilotEnrollmentCandidates, prepareInitialPilot } from '../pilotProvisioning';
import { resumeOnlineAccount } from '@/services/accountCoordinator';
import { SyncFailure } from '../types';

jest.mock('expo-network', () => ({ getNetworkStateAsync: jest.fn().mockResolvedValue({ isConnected: true, isInternetReachable: true }), addNetworkStateListener: jest.fn(() => ({ remove: jest.fn() })) }));
jest.mock('expo-crypto', () => ({ randomUUID: () => 'synthetic-lease' }));
jest.mock('@/database/client', () => ({ getAccountScope: jest.fn(), requireAccountScope: jest.fn(), inReadTransaction: jest.fn(), inWriteTransaction: jest.fn() }));
jest.mock('@/cloud/runtime', () => ({ cloudAuth: { captureAccount: () => ({ userId: 'actor', url: 'https://synthetic.test', revision: 1 }) } }));
jest.mock('@/services/accountCoordinator', () => ({ resumeOnlineAccount: jest.fn() }));
jest.mock('../pilotEligibility', () => ({ loadPilotDevices: jest.fn(), nextPilotDeliveryDelay: jest.fn() }));
jest.mock('../pilotDelivery', () => ({ createPilotDelivery: jest.fn() }));
jest.mock('../pilotProvisioning', () => ({ findPilotEnrollmentCandidates: jest.fn(), prepareInitialPilot: jest.fn() }));
const scope = { generation: 1, userId: 'actor', projectUrl: 'https://synthetic.test' };
const summary = { pending: 3, review: 0, confirmed: 0, active: 0, unbound: 0, nextRetryAt: null };
let stop: (() => void) | undefined;
beforeEach(() => {
  jest.useFakeTimers(); jest.clearAllMocks();
  Object.defineProperty(AppState, 'currentState', { value: 'active', configurable: true, writable: true });
  jest.spyOn(AppState, 'addEventListener').mockReturnValue({ remove: jest.fn() });
  (getAccountScope as jest.Mock).mockReturnValue(scope);
  (loadPilotDevices as jest.Mock).mockResolvedValue([]);
  (nextPilotDeliveryDelay as jest.Mock).mockResolvedValue(null);
  (findPilotEnrollmentCandidates as jest.Mock).mockResolvedValue([]);
  (inReadTransaction as jest.Mock).mockResolvedValue(summary);
  jest.requireMock('@/database/client').requireAccountScope.mockReturnValue(scope);
  useAccountSessionStore.setState({ user: { id: 'actor' }, phase: 'ready', online: true, businesses: [] });
  useAppStore.setState({ activeBusinessId: 'business' });
});
afterEach(() => { stop?.(); stop = undefined; jest.restoreAllMocks(); jest.useRealTimers(); });

test('launch reads durable status with zero cloud or write calls; no timer polling follows', async () => {
  const http = jest.spyOn(globalThis, 'fetch');
  try {
    stop = startAutomaticSync(); await jest.advanceTimersByTimeAsync(350);
    expect(useSyncStatus.getState()).toMatchObject({ businessId: 'business', state: 'local', summary, accepted: false });
    const calls = (inReadTransaction as jest.Mock).mock.calls.length;
    await jest.advanceTimersByTimeAsync(60_000);
    expect(inReadTransaction).toHaveBeenCalledTimes(calls);
    expect(jest.requireMock('@/database/client').inWriteTransaction).not.toHaveBeenCalled();
    expect(http).not.toHaveBeenCalled();
  } finally { http.mockRestore(); }
});

test('connectivity, foreground and explicit retry trigger status refresh; logout clears visible queue immediately', async () => {
  const appListener = jest.spyOn(AppState, 'addEventListener');
  try {
    stop = startAutomaticSync(); await jest.advanceTimersByTimeAsync(350);
    const onNetwork = (Network.addNetworkStateListener as jest.Mock).mock.calls.at(-1)[0];
    onNetwork({ isConnected: false }); await jest.advanceTimersByTimeAsync(350);
    expect(useSyncStatus.getState().state).toBe('offline');
    const onApp = appListener.mock.calls.at(-1)![1];
    onApp('background'); const calls = (inReadTransaction as jest.Mock).mock.calls.length;
    requestAutomaticSyncCheck(); await jest.advanceTimersByTimeAsync(500);
    expect(inReadTransaction).toHaveBeenCalledTimes(calls);
    onApp('active'); await jest.advanceTimersByTimeAsync(350);
    expect((inReadTransaction as jest.Mock).mock.calls.length).toBeGreaterThan(calls);
    useAccountSessionStore.setState({ phase: 'auth_required', user: null });
    expect(useSyncStatus.getState()).toMatchObject({ businessId: '', summary: { pending: 0 } });
  } finally { appListener.mockRestore(); }
});

test('a late summary after account switch cannot repopulate another account status', async () => {
  let finish!: (value: typeof summary) => void;
  (inReadTransaction as jest.Mock).mockImplementationOnce(() => new Promise(done => { finish = done; }));
  stop = startAutomaticSync(); await jest.advanceTimersByTimeAsync(350);
  (getAccountScope as jest.Mock).mockReturnValue({ ...scope, generation: 2, userId: 'other' });
  useAccountSessionStore.setState({ user: { id: 'other' }, phase: 'checking_credentials' });
  finish(summary); await jest.advanceTimersByTimeAsync(0);
  expect(useSyncStatus.getState()).toMatchObject({ businessId: '', summary: { pending: 0 } });
});

test('attachment-only commits wake the gated runtime without HTTP or retry polling', async () => {
  const http = jest.spyOn(globalThis, 'fetch');
  try {
    stop = startAutomaticSync(); await jest.advanceTimersByTimeAsync(350);
    const calls = (inReadTransaction as jest.Mock).mock.calls.length;
    const tx = {}; markCommandChanged(tx); publishCommittedCommands(tx);
    await jest.advanceTimersByTimeAsync(350);
    expect(inReadTransaction).toHaveBeenCalledTimes(calls + 1);
    await jest.advanceTimersByTimeAsync(60_000);
    expect(inReadTransaction).toHaveBeenCalledTimes(calls + 1);
    expect(http).not.toHaveBeenCalled();
  } finally { http.mockRestore(); }
});

test('only an eligible pilot enables financial delivery and connectivity resumes it automatically', async () => {
  const device = { businessId: 'business', deviceId: 'device', generation: 1,
    hasInitialRanges: true, initializationOperationId: 'init', initialized: true };
  (loadPilotDevices as jest.Mock).mockResolvedValue([device]);
  const eligibleBusinesses = jest.fn().mockResolvedValue(['business']);
  const clearApproval = jest.fn();
  (createPilotDelivery as jest.Mock).mockReturnValue({
    delivery: { eligibleBusinesses, assertCurrent: jest.fn() },
    acceptedBusinesses: () => ['business'],
    eligibleBusinesses: () => ['business'],
    clearApproval,
    nextRetryDelay: () => null,
  });
  jest.requireMock('@/database/client').inWriteTransaction.mockResolvedValue(null);
  (Network.getNetworkStateAsync as jest.Mock).mockResolvedValue({ isConnected: true, isInternetReachable: true });
  stop = startAutomaticSync();
  await jest.advanceTimersByTimeAsync(350);
  expect(createPilotDelivery).toHaveBeenCalledWith(expect.objectContaining({ devices: [device] }));
  expect(eligibleBusinesses).toHaveBeenCalledTimes(1);
  expect(useSyncStatus.getState()).toMatchObject({ accepted: true, state: 'pending' });

  const onNetwork = (Network.addNetworkStateListener as jest.Mock).mock.calls.at(-1)[0];
  onNetwork({ isConnected: false });
  await jest.advanceTimersByTimeAsync(350);
  expect(eligibleBusinesses).toHaveBeenCalledTimes(1);
  expect(clearApproval).toHaveBeenCalledTimes(1);
  expect(useSyncStatus.getState().state).toBe('offline');

  onNetwork({ isConnected: true, isInternetReachable: true });
  await jest.advanceTimersByTimeAsync(350);
  expect(eligibleBusinesses).toHaveBeenCalledTimes(2);
});

test('connectivity restores account access before discovering pilot devices and keeps the local status visible during retries', async () => {
  useAccountSessionStore.setState({ online: false });
  const resume = resumeOnlineAccount as jest.Mock;
  resume.mockRejectedValueOnce(new SyncFailure('network')).mockImplementationOnce(async () => {
    useAccountSessionStore.setState({ online: true });
  });
  stop = startAutomaticSync();
  await jest.advanceTimersByTimeAsync(350);
  expect(resume).toHaveBeenCalledWith({ accountId: scope.userId, projectUrl: scope.projectUrl });
  expect(loadPilotDevices).not.toHaveBeenCalled();
  expect(useSyncStatus.getState().summary).toEqual(summary);
  requestAutomaticSyncCheck();
  await jest.advanceTimersByTimeAsync(350);
  expect(resume).toHaveBeenCalledTimes(1);
  await jest.advanceTimersByTimeAsync(31_000);
  expect(resume).toHaveBeenCalledTimes(2);
  expect(loadPilotDevices).toHaveBeenCalled();
  expect(createPilotDelivery).not.toHaveBeenCalled();
});

test('checks server approval for a locally created owner business once and checks again on reconnect', async () => {
  useAccountSessionStore.setState({ businesses: [
    { id: 'business', name: 'Test', ownerUserId: 'actor', role: 'owner', currencyCode: 'PKR', archivedAt: null, version: 1, localAvailable: true },
  ] });
  (findPilotEnrollmentCandidates as jest.Mock).mockResolvedValue([{ businessId: 'business', operationId: 'initial' }]);
  (prepareInitialPilot as jest.Mock).mockResolvedValue(null);
  stop = startAutomaticSync();
  await jest.advanceTimersByTimeAsync(350);
  expect(findPilotEnrollmentCandidates).toHaveBeenCalledWith({ accountId: scope.userId, projectUrl: scope.projectUrl }, ['business']);
  expect(prepareInitialPilot).toHaveBeenCalledWith(expect.objectContaining({ approvedOnly: true, initializationOperationId: 'initial' }));
  requestAutomaticSyncCheck();
  await jest.advanceTimersByTimeAsync(60_000);
  expect(prepareInitialPilot).toHaveBeenCalledTimes(1);
  expect(createPilotDelivery).not.toHaveBeenCalled();
  const onNetwork = (Network.addNetworkStateListener as jest.Mock).mock.calls.at(-1)[0];
  onNetwork({ isConnected: false });
  onNetwork({ isConnected: true });
  await jest.advanceTimersByTimeAsync(350);
  expect(prepareInitialPilot).toHaveBeenCalledTimes(2);
});

test('an older initial network read cannot override a newer connectivity event', async () => {
  let resolveInitial!: (state: Network.NetworkState) => void;
  (Network.getNetworkStateAsync as jest.Mock).mockImplementationOnce(() => new Promise(resolve => { resolveInitial = resolve; }));
  stop = startAutomaticSync();
  const onNetwork = (Network.addNetworkStateListener as jest.Mock).mock.calls.at(-1)[0];
  onNetwork({ isConnected: false });
  resolveInitial({ isConnected: true, isInternetReachable: true });
  await jest.advanceTimersByTimeAsync(350);
  expect(useSyncStatus.getState()).toMatchObject({ connected: false, state: 'offline' });
  expect(loadPilotDevices).not.toHaveBeenCalled();
});
