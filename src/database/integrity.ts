import type { Database } from './client';

export interface IntegrityReport {
  ok: boolean;
  sqlite: string;
  foreignKeyViolations: number;
  unbalancedJournals: number;
  stockBalanceMismatches: number;
  issues: { code: string; businessId: string; recordId: string; message: string }[];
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
  const issues: IntegrityReport['issues'] = [];
  const inventoryControls = await db.getAllAsync<{ businessId: string; stock: number; ledger: number }>(`
    SELECT b.id AS businessId,
      (SELECT COALESCE(SUM(inventory_value_minor),0) FROM stock_balances s WHERE s.business_id=b.id) AS stock,
      (SELECT COALESCE(SUM(l.debit_minor-l.credit_minor),0) FROM journal_lines l JOIN chart_of_accounts a ON a.business_id=l.business_id AND a.id=l.account_id JOIN journal_entries j ON j.business_id=l.business_id AND j.id=l.journal_entry_id WHERE l.business_id=b.id AND a.system_key='inventory' AND j.state='posted') AS ledger
    FROM businesses b`);
  for (const row of inventoryControls) if (row.stock !== row.ledger) issues.push({ code: 'INVENTORY_CONTROL', businessId: row.businessId, recordId: row.businessId, message: `Inventory ledger ${row.ledger} differs from stock valuation ${row.stock}. Review stock journals; do not edit balances directly.` });
  const allocations = await db.getAllAsync<{ businessId: string; id: string }>(`SELECT p.business_id AS businessId,p.id FROM payments p JOIN payment_allocations a ON a.business_id=p.business_id AND a.payment_id=p.id WHERE p.state='posted' GROUP BY p.business_id,p.id HAVING SUM(a.amount_minor)>p.amount_minor`);
  for (const row of allocations) issues.push({ code: 'PAYMENT_ALLOCATION', businessId: row.businessId, recordId: row.id, message: 'Allocations exceed the posted payment. Review its allocation history.' });
  for (const customer of [true, false]) {
    const table = customer ? 'invoices' : 'purchases';
    const returns = customer ? 'sales_returns' : 'purchase_returns';
    const docKey = customer ? 'invoice_id' : 'purchase_id';
    const partyKey = customer ? 'customer_id' : 'supplier_id';
    const party = customer ? 'customer' : 'supplier';
    const control = customer ? 'accounts_receivable' : 'accounts_payable';
    const rows = await db.getAllAsync<{ businessId: string; id: string; expected: number; actual: number }>(`
      WITH allocated AS (
        SELECT a.business_id,a.${docKey} AS document_id,SUM(a.amount_minor) AS amount
        FROM payment_allocations a JOIN payments p ON p.business_id=a.business_id AND p.id=a.payment_id
        WHERE p.state='posted' AND a.${docKey} IS NOT NULL GROUP BY a.business_id,a.${docKey}
      ), returned AS (
        SELECT business_id,${docKey} AS document_id,SUM(total_minor) AS amount
        FROM ${returns} GROUP BY business_id,${docKey}
      ), documents AS (
        SELECT d.business_id,d.${partyKey} AS party_id,SUM(MAX(0,d.total_minor-COALESCE(p.amount,0)-COALESCE(r.amount,0))) AS amount
        FROM ${table} d LEFT JOIN allocated p ON p.business_id=d.business_id AND p.document_id=d.id
        LEFT JOIN returned r ON r.business_id=d.business_id AND r.document_id=d.id
        WHERE d.state='finalized' GROUP BY d.business_id,d.${partyKey}
      ), openings AS (
        SELECT business_id,entity_id AS party_id,SUM(amount_minor) AS amount FROM opening_balances
        WHERE entity_type='${party}' AND amount_minor>0 GROUP BY business_id,entity_id
      ), controls AS (
        SELECT l.business_id,l.party_id,
          SUM(${customer ? 'l.debit_minor-l.credit_minor' : 'l.credit_minor-l.debit_minor'}) AS amount,
          SUM(CASE WHEN j.source_type='opening_settlement' OR original.source_type='opening_settlement'
            THEN ${customer ? 'l.debit_minor-l.credit_minor' : 'l.credit_minor-l.debit_minor'} ELSE 0 END) AS opening_effect
        FROM journal_lines l JOIN journal_entries j ON j.business_id=l.business_id AND j.id=l.journal_entry_id
        JOIN chart_of_accounts a ON a.business_id=l.business_id AND a.id=l.account_id
        LEFT JOIN journal_entries original ON original.business_id=j.business_id AND original.id=j.reversal_of_id
        WHERE l.party_type='${party}' AND a.system_key='${control}' AND j.state='posted'
        GROUP BY l.business_id,l.party_id
      )
      SELECT k.business_id AS businessId,k.id,
        COALESCE(d.amount,0)+COALESCE(o.amount,0)+COALESCE(c.opening_effect,0) AS expected,
        COALESCE(c.amount,0) AS actual
      FROM ${customer ? 'customers' : 'suppliers'} k
      LEFT JOIN documents d ON d.business_id=k.business_id AND d.party_id=k.id
      LEFT JOIN openings o ON o.business_id=k.business_id AND o.party_id=k.id
      LEFT JOIN controls c ON c.business_id=k.business_id AND c.party_id=k.id`);
    for (const row of rows) if (row.expected !== row.actual) issues.push({ code: 'PARTY_CONTROL', businessId: row.businessId, recordId: row.id, message: `${party} document balance ${row.expected} differs from control ledger ${row.actual}. Review returns, openings and allocations.` });
  }
  const untagged = await db.getAllAsync<{ businessId: string; id: string }>(`SELECT l.business_id AS businessId,a.system_key AS id FROM journal_lines l JOIN chart_of_accounts a ON a.business_id=l.business_id AND a.id=l.account_id JOIN journal_entries j ON j.business_id=l.business_id AND j.id=l.journal_entry_id WHERE j.state='posted' AND a.system_key IN ('accounts_receivable','accounts_payable','customer_advances','supplier_advances') AND (l.party_id IS NULL OR l.party_type IS NULL) GROUP BY l.business_id,a.system_key HAVING SUM(l.debit_minor-l.credit_minor)<>0`);
  for (const row of untagged) issues.push({ code: 'UNTAGGED_CONTROL', businessId: row.businessId, recordId: row.id, message: 'A party control posting has no party reference. Review the source document.' });
  return {
    ok: sqlite === 'ok' && foreignKeys.length === 0 && unbalanced.length === 0 && stockMismatches.length === 0 && issues.length === 0,
    sqlite,
    foreignKeyViolations: foreignKeys.length,
    unbalancedJournals: unbalanced.length,
    stockBalanceMismatches: stockMismatches.length,
    issues,
  };
}
