import { inReadTransaction } from '@/database/client';
import { assertDate } from './postingSupport';

export interface AccountBalance {
  id: string; key: string; name: string; type: 'asset' | 'liability' | 'equity' | 'income' | 'expense';
  debitMinor: number; creditMinor: number; balanceMinor: number;
}

/** Reports read posted journal snapshots; reversal entries offset originals naturally. */
export async function getFinancialReport(businessId: string, from: string, to: string) {
  assertDate(from); assertDate(to);
  if (from > to) throw new Error('Report start must not follow its end date.');
  return inReadTransaction(async (db) => {
    if (!await db.getFirstAsync('SELECT id FROM businesses WHERE id=? AND archived_at IS NULL', businessId)) throw new Error('Business is unavailable.');
    // Aggregate only this business before the outer join. A compound outer join
    // can materialize every business's lines and repeatedly scan that result.
    const query = `SELECT a.id,a.system_key AS key,a.name,a.account_type AS type,COALESCE(t.debitMinor,0) AS debitMinor,COALESCE(t.creditMinor,0) AS creditMinor
      FROM chart_of_accounts a LEFT JOIN (
        SELECT l.account_id,SUM(l.debit_minor) AS debitMinor,SUM(l.credit_minor) AS creditMinor
        FROM journal_lines l JOIN journal_entries j ON j.business_id=l.business_id AND j.id=l.journal_entry_id
        WHERE l.business_id=? AND j.state='posted' AND j.transaction_date BETWEEN ? AND ?
        GROUP BY l.account_id
      ) t ON t.account_id=a.id WHERE a.business_id=? ORDER BY a.code`;
    type Row = Omit<AccountBalance, 'balanceMinor'>;
    const toBalances = (rows: Row[]): AccountBalance[] => rows.map((row) => ({ ...row, balanceMinor: row.debitMinor - row.creditMinor }));
    const trialBalance = toBalances(await db.getAllAsync<Row>(query, businessId, '0001-01-01', to, businessId));
    const period = toBalances(await db.getAllAsync<Row>(query, businessId, from, to, businessId));
    const sum = (rows: AccountBalance[], type: AccountBalance['type']) => rows.filter((row) => row.type === type).reduce((total, row) => total + row.balanceMinor, 0);
    const revenueMinor = 0 - sum(period, 'income');
    const expenseMinor = sum(period, 'expense');
    const accumulatedProfitMinor = 0 - sum(trialBalance, 'income') - sum(trialBalance, 'expense');
    const assetsMinor = sum(trialBalance, 'asset');
    const liabilitiesMinor = 0 - sum(trialBalance, 'liability');
    const equityMinor = 0 - sum(trialBalance, 'equity') + accumulatedProfitMinor;
    const stocks = await db.getAllAsync<{ productId: string; warehouseId: string; quantityMilli: number; valueMinor: number }>('SELECT catalog_item_id AS productId,warehouse_id AS warehouseId,SUM(quantity_delta_milli) AS quantityMilli,SUM(value_delta_minor) AS valueMinor FROM stock_movements WHERE business_id=? AND transaction_date<=? GROUP BY catalog_item_id,warehouse_id', businessId, to);
    const partyBalances = await db.getAllAsync<{ partyType: string; partyId: string; accountKey: string; balanceMinor: number }>(`SELECT l.party_type AS partyType,l.party_id AS partyId,a.system_key AS accountKey,SUM(l.debit_minor-l.credit_minor) AS balanceMinor FROM journal_lines l JOIN journal_entries j ON j.business_id=l.business_id AND j.id=l.journal_entry_id JOIN chart_of_accounts a ON a.business_id=l.business_id AND a.id=l.account_id WHERE l.business_id=? AND j.state='posted' AND j.transaction_date<=? AND l.party_id IS NOT NULL GROUP BY l.party_type,l.party_id,a.system_key`, businessId, to);
    const ledger = await db.getAllAsync<{ id: string; journalId: string; number: string; date: string; description: string; accountKey: string; accountName: string; debitMinor: number; creditMinor: number }>(`SELECT l.id,j.id AS journalId,j.entry_number AS number,j.transaction_date AS date,j.description,a.system_key AS accountKey,a.name AS accountName,l.debit_minor AS debitMinor,l.credit_minor AS creditMinor FROM journal_lines l JOIN journal_entries j ON j.business_id=l.business_id AND j.id=l.journal_entry_id JOIN chart_of_accounts a ON a.business_id=l.business_id AND a.id=l.account_id WHERE l.business_id=? AND j.state='posted' AND j.transaction_date BETWEEN ? AND ? ORDER BY j.transaction_date,j.created_at,j.rowid,l.rowid`, businessId, from, to);
    const cashRows = await db.getAllAsync<{ sourceType: string; beforePeriod: number; debitMinor: number; creditMinor: number }>(`SELECT j.source_type AS sourceType,CASE WHEN j.transaction_date<? THEN 1 ELSE 0 END AS beforePeriod,SUM(l.debit_minor) AS debitMinor,SUM(l.credit_minor) AS creditMinor FROM journal_lines l JOIN journal_entries j ON j.business_id=l.business_id AND j.id=l.journal_entry_id WHERE l.business_id=? AND j.state='posted' AND j.transaction_date<=? AND EXISTS (SELECT 1 FROM financial_accounts f WHERE f.business_id=l.business_id AND f.ledger_account_id=l.account_id) GROUP BY j.source_type,beforePeriod`, from, businessId, to);
    const openingCashMinor = cashRows.filter((row) => row.beforePeriod === 1).reduce((sum, row) => sum + row.debitMinor - row.creditMinor, 0);
    const cashMovements = cashRows.filter((row) => row.beforePeriod === 0);
    const result = {
      from, to, trialBalance, period, partyBalances, stocks, ledger, cashMovements, openingCashMinor,
      closingCashMinor: cashRows.reduce((sum, row) => sum + row.debitMinor - row.creditMinor, 0),
      debitMinor: trialBalance.reduce((sum, row) => sum + row.debitMinor, 0),
      creditMinor: trialBalance.reduce((sum, row) => sum + row.creditMinor, 0),
      revenueMinor, expenseMinor, profitMinor: revenueMinor - expenseMinor,
      assetsMinor, liabilitiesMinor, equityMinor,
      inventoryValueMinor: stocks.reduce((sum, row) => sum + row.valueMinor, 0),
    };
    for (const value of Object.values(result)) if (typeof value === 'number' && !Number.isSafeInteger(value)) throw new Error('Report total exceeds the supported safe integer range.');
    return result;
  });
}
