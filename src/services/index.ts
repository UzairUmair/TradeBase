import { mockAuthService, mockDataRepository } from './mock';
import { automaticSyncService } from '@/sync/service';
import type { AuthService, DataRepository, SyncService } from './types';

export * from './types';
export { DEMO_FAIL_EMAIL } from './mock';

/**
 * Service registry. Screens import from here, never from `./mock`, so the
 * phase-two implementations are a one-line swap.
 */
export const authService: AuthService = mockAuthService;
export const dataRepository: DataRepository = mockDataRepository;
export const syncService: SyncService = automaticSyncService;
