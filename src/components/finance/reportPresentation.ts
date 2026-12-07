import type { AccountBalance } from '@/services/reportService';
import type { PeriodKey } from '@/types';

export function parseReportPeriod(value: string | string[] | undefined): PeriodKey {
  return value === 'today' || value === 'week' || value === 'month' || value === 'year' ? value : 'month';
}

// A trial balance presents closing account balances, not accumulated turnover.
export function trialBalanceRows(accounts: readonly AccountBalance[]) {
  return accounts.map(account => ({
    id: account.id, name: account.name,
    debitMinor: Math.max(account.balanceMinor, 0),
    creditMinor: Math.max(-account.balanceMinor, 0),
  }));
}
