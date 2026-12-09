/// <reference types="jest" />
import { startAutomaticSync, requestAutomaticSyncCheck } from '../runtime';
import { useAccountSessionStore } from '@/stores/accountSessionStore';
import { useAppStore } from '@/stores/appStore';
import { useSyncStatus } from '../status';
import * as Network from 'expo-network';
import { AppState } from 'react-native';
import { getAccountScope, inReadTransaction } from '@/database/client';
import { markCommandChanged, publishCommittedCommands } from '../events';

jest.mock('expo-network', () => ({ getNetworkStateAsync: jest.fn().mockResolvedValue({ isConnected: true, isInternetReachable: true }), addNetworkStateListener: jest.fn(() => ({ remove: jest.fn() })) }));
jest.mock('expo-crypto', () => ({ randomUUID: () => 'synthetic-lease' }));
jest.mock('@/database/client', () => ({ getAccountScope: jest.fn(), requireAccountScope: jest.fn(), inReadTransaction: jest.fn(), inWriteTransaction: jest.fn() }));
const scope = { generation: 1, userId: 'actor', projectUrl: 'https://synthetic.test' };
const summary = { pending: 3, review: 0, confirmed: 0, active: 0, unbound: 0, nextRetryAt: null };
let stop: (() => void) | undefined;
beforeEach(() => {
  jest.useFakeTimers(); jest.clearAllMocks();
  Object.defineProperty(AppState, 'currentState', { value: 'active', configurable: true, writable: true });
  jest.spyOn(AppState, 'addEventListener').mockReturnValue({ remove: jest.fn() });
  (getAccountScope as jest.Mock).mockReturnValue(scope);
  (inReadTransaction as jest.Mock).mockResolvedValue(summary);
  jest.requireMock('@/database/client').requireAccountScope.mockReturnValue(scope);
  useAccountSessionStore.setState({ user: { id: 'actor' }, phase: 'ready' });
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
