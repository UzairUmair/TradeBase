import { create } from 'zustand';
import type { SecurityConfig } from '@/services/securityService';

export const useSecurityStore = create<{ config: SecurityConfig | null; status: 'loading' | 'locked' | 'unlocked' }>(() => ({ config: null, status: 'loading' }));
