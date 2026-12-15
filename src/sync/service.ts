import type { SyncService } from '@/services/types';
import { requestAutomaticSyncCheck } from './runtime';

export const automaticSyncService: SyncService = {
  async syncNow() {
    requestAutomaticSyncCheck();
    // Refresh local queue status without claiming that gated uploads succeeded.
    return { ok: false, synced: 0, error: 'not_configured' };
  },
};
