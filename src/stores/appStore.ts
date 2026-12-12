import { create } from 'zustand';

import type { DateFormatKey, DateRange, ID, LanguageCode, PeriodKey, SyncState } from '@/types';

interface AppState {
  activeBusinessId: ID;
  language: LanguageCode;
  dateFormat: DateFormatKey;
  decimals: 0 | 2;
  /** Privacy toggle: masks monetary amounts everywhere `FinancialAmount` is used. */
  hideAmounts: boolean;
  period: PeriodKey;
  /** Used when `period` is `custom`. */
  customRange: DateRange;
  /** Legacy showcase state. Production sync indicators use the durable sync store. */
  syncState: SyncState;
  pinEnabled: boolean;
  biometricEnabled: boolean;
  autoLockMinutes: number;
  startupState: 'loading' | 'ready' | 'needs_business' | 'failed';
  setActiveBusiness: (id: ID) => void;
  setLanguage: (language: LanguageCode) => void;
  setDateFormat: (format: DateFormatKey) => void;
  setDecimals: (decimals: 0 | 2) => void;
  toggleHideAmounts: () => void;
  setPeriod: (period: PeriodKey) => void;
  setCustomRange: (range: DateRange) => void;
  setSyncState: (state: SyncState) => void;
  setSecurity: (patch: Partial<Pick<AppState, 'pinEnabled' | 'biometricEnabled' | 'autoLockMinutes'>>) => void;
  setStartupState: (startupState: AppState['startupState']) => void;
}

export const DEFAULT_BUSINESS_ID: ID = 'biz-royal';

export const useAppStore = create<AppState>((set) => ({
  activeBusinessId: DEFAULT_BUSINESS_ID,
  language: 'en',
  dateFormat: 'DD MMM YYYY',
  decimals: 0,
  hideAmounts: false,
  period: 'month',
  customRange: { from: '2026-11-01', to: '2026-11-28' },
  syncState: 'local',
  pinEnabled: false,
  biometricEnabled: false,
  autoLockMinutes: 5,
  startupState: 'loading',
  setActiveBusiness: (activeBusinessId) => set({ activeBusinessId }),
  setLanguage: (language) => set({ language }),
  setDateFormat: (dateFormat) => set({ dateFormat }),
  setDecimals: (decimals) => set({ decimals }),
  toggleHideAmounts: () => set((s) => ({ hideAmounts: !s.hideAmounts })),
  setPeriod: (period) => set({ period }),
  setCustomRange: (customRange) => set({ customRange, period: 'custom' }),
  setSyncState: (syncState) => set({ syncState }),
  setSecurity: (patch) => set(patch),
  setStartupState: (startupState) => set({ startupState }),
}));

export const useIsRTL = (): boolean => useAppStore((s) => s.language === 'ur');
