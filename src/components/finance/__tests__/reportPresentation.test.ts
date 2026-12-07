import { parseReportPeriod, trialBalanceRows } from '../reportPresentation';
import type { AccountBalance } from '@/services/reportService';
import en from '@/localization/en/financeV2';
import ur from '@/localization/ur/financeV2';

const account = (id: string, debitMinor: number, creditMinor: number): AccountBalance => ({
  id, key: id, name: id, type: 'asset', debitMinor, creditMinor, balanceMinor: debitMinor - creditMinor,
});

describe('report period links', () => {
  it.each(['today', 'week', 'month', 'year'])('accepts the supported period %s', period => {
    expect(parseReportPeriod(period)).toBe(period);
  });

  it.each([undefined, '', 'TODAY', 'all', 'yesterday', ['today'], ['today', 'year']])('defaults missing, invalid or repeated parameters to month (%j)', value => {
    expect(parseReportPeriod(value)).toBe('month');
  });
});

describe('trial balance presentation', () => {
  it('shows closing debit and credit balances rather than gross movement totals', () => {
    const source = [account('cash', 20000, 12000), account('payable', 1000, 9000), account('settled', 500, 500)];
    const rows = trialBalanceRows(source);
    expect(rows).toEqual([
      { id: 'cash', name: 'cash', debitMinor: 8000, creditMinor: 0 },
      { id: 'payable', name: 'payable', debitMinor: 0, creditMinor: 8000 },
      { id: 'settled', name: 'settled', debitMinor: 0, creditMinor: 0 },
    ]);
    expect(rows.reduce((sum, row) => sum + row.debitMinor - row.creditMinor, 0)).toBe(0);
    expect(source[0].debitMinor).toBe(20000);
  });

  it('preserves an imbalance so the screen can disclose it', () => {
    const rows = trialBalanceRows([account('cash', 10001, 0), account('capital', 0, 10000)]);
    expect(rows.reduce((sum, row) => sum + row.debitMinor - row.creditMinor, 0)).toBe(1);
    expect(trialBalanceRows([])).toEqual([]);
  });
});

function keys(value: object, prefix = ''): string[] {
  return Object.entries(value).flatMap(([key, item]) => typeof item === 'object' ? keys(item, `${prefix}${key}.`) : [`${prefix}${key}`]);
}

it('provides matching English and Urdu copy, including cash/profit and payment guidance', () => {
  expect(keys(ur).sort()).toEqual(keys(en).sort());
  for (const locale of [en, ur]) {
    expect(locale.profitWarning.length).toBeGreaterThan(20);
    expect(locale.allocationHelp.length).toBeGreaterThan(20);
    expect(locale.settings.experienceHelp.length).toBeGreaterThan(20);
  }
});
