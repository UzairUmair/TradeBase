import { create } from 'zustand';
import type { SyncState } from '@/types';
import type { OutboxSummary } from './types';

export const EMPTY_SUMMARY: OutboxSummary = { pending: 0, review: 0, confirmed: 0, active: 0, unbound: 0, nextRetryAt: null };
export const useSyncStatus = create<{ businessId: string; state: SyncState; summary: OutboxSummary; accepted: boolean; connected: boolean | null }>(() => ({ businessId: '', state: 'local', summary: EMPTY_SUMMARY, accepted: false, connected: null }));
export function synchronizationState(summary: OutboxSummary, connected: boolean | null, accepted: boolean, initialRecoveryComplete: boolean, financialPilot = false): SyncState {
  if (summary.review) return 'conflicts';
  if (connected === false) return 'offline';
  if (!accepted || (!initialRecoveryComplete && !financialPilot) || summary.unbound || connected === null) return 'local';
  if (summary.active) return 'syncing';
  return summary.pending ? 'pending' : financialPilot && !summary.confirmed ? 'local' : 'synced';
}
