import type { Database } from './client';

export interface IntegrityReport {
  ok: boolean;
  sqlite: string;
  foreignKeyViolations: number;
  unbalancedJournals: number;
  stockBalanceMismatches: number;
}

/** Explicit health check used by support/backup workflows, not run on every screen. */
export async function checkDatabaseIntegrity(db: Database): Promise<IntegrityReport> {
  const integrity = await db.getFirstAsync<{ integrity_check: string }>('PRAGMA integrity_check');
  const foreignKeys = await db.getAllAsync<{ table: string; rowid: number | null; parent: string; fkid: number }>('PRAGMA foreign_key_check');
  const unbalanced = await db.getAllAsync<{ id: string }>(
    `SELECT e.id FROM journal_entries e
       LEFT JOIN journal_lines l ON l.business_id=e.business_id AND l.journal_entry_id=e.id
      WHERE e.state IN ('posted','reversed')
      GROUP BY e.business_id,e.id
     HAVING COUNT(l.id) < 2 OR SUM(COALESCE(l.debit_minor,0)) <> SUM(COALESCE(l.credit_minor,0))`,
  );
  const stockMismatches = await db.getAllAsync<{ business_id: string; catalog_item_id: string; warehouse_id: string }>(
    `WITH movement_totals AS (
       SELECT business_id,catalog_item_id,warehouse_id,
              SUM(quantity_delta_milli) AS quantity_milli,
              SUM(value_delta_minor) AS inventory_value_minor
         FROM stock_movements GROUP BY business_id,catalog_item_id,warehouse_id
     ), keys AS (
       SELECT business_id,catalog_item_id,warehouse_id FROM stock_balances
       UNION
       SELECT business_id,catalog_item_id,warehouse_id FROM movement_totals
     )
     SELECT k.business_id,k.catalog_item_id,k.warehouse_id
       FROM keys k
       LEFT JOIN stock_balances b USING(business_id,catalog_item_id,warehouse_id)
       LEFT JOIN movement_totals m USING(business_id,catalog_item_id,warehouse_id)
      WHERE COALESCE(b.quantity_milli,0) <> COALESCE(m.quantity_milli,0)
         OR COALESCE(b.inventory_value_minor,0) <> COALESCE(m.inventory_value_minor,0)`,
  );
  const sqlite = integrity?.integrity_check ?? 'unavailable';
  return {
    ok: sqlite === 'ok' && foreignKeys.length === 0 && unbalanced.length === 0 && stockMismatches.length === 0,
    sqlite,
    foreignKeyViolations: foreignKeys.length,
    unbalancedJournals: unbalanced.length,
    stockBalanceMismatches: stockMismatches.length,
  };
}
