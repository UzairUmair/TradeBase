import type { Migration } from './migrations';

/** Several document lines for one item may each post a durable stock movement. */
export const stockMovementIdentityMigration: Migration = {
  version: 10,
  name: 'allow_multiple_document_line_stock_movements',
  sql: `
    CREATE TABLE stock_movements_v10 (
      id TEXT PRIMARY KEY NOT NULL,
      business_id TEXT NOT NULL,
      catalog_item_id TEXT NOT NULL,
      warehouse_id TEXT NOT NULL,
      operation_id TEXT NOT NULL,
      movement_type TEXT NOT NULL CHECK(movement_type IN ('opening','purchase','sale','sales_return','purchase_return','adjustment_in','adjustment_out','transfer_in','transfer_out','reconciliation','reversal')),
      quantity_delta_milli INTEGER NOT NULL CHECK(quantity_delta_milli <> 0),
      value_delta_minor INTEGER NOT NULL,
      unit_cost_snapshot_minor INTEGER NOT NULL DEFAULT 0 CHECK(unit_cost_snapshot_minor >= 0),
      source_type TEXT NOT NULL,
      source_id TEXT NOT NULL,
      transaction_date TEXT NOT NULL,
      created_at TEXT NOT NULL,
      reason TEXT NOT NULL DEFAULT '',
      FOREIGN KEY(business_id, catalog_item_id) REFERENCES catalog_items(business_id, id),
      FOREIGN KEY(business_id, warehouse_id) REFERENCES warehouses(business_id, id),
      FOREIGN KEY(business_id, operation_id) REFERENCES operations(business_id, id)
    );
    INSERT INTO stock_movements_v10 SELECT id,business_id,catalog_item_id,warehouse_id,operation_id,movement_type,
      quantity_delta_milli,value_delta_minor,unit_cost_snapshot_minor,source_type,source_id,transaction_date,created_at,reason
      FROM stock_movements;
    DROP TABLE stock_movements;
    ALTER TABLE stock_movements_v10 RENAME TO stock_movements;
    CREATE INDEX stock_movements_item_date ON stock_movements(business_id, catalog_item_id, transaction_date DESC, created_at DESC);
    CREATE TRIGGER stock_period_lock_insert BEFORE INSERT ON stock_movements
      WHEN EXISTS (SELECT 1 FROM accounting_periods p WHERE p.business_id=NEW.business_id AND p.status='closed' AND NEW.transaction_date BETWEEN p.start_date AND p.end_date)
      BEGIN SELECT RAISE(ABORT,'Accounting period is closed. Reopen it before posting.'); END;
    CREATE TRIGGER stock_period_lock_update BEFORE UPDATE ON stock_movements
      WHEN EXISTS (SELECT 1 FROM accounting_periods p WHERE p.business_id=OLD.business_id AND p.status='closed' AND OLD.transaction_date BETWEEN p.start_date AND p.end_date)
        OR EXISTS (SELECT 1 FROM accounting_periods p WHERE p.business_id=NEW.business_id AND p.status='closed' AND NEW.transaction_date BETWEEN p.start_date AND p.end_date)
      BEGIN SELECT RAISE(ABORT,'Accounting period is closed. Reopen it before posting.'); END;
    CREATE TRIGGER stock_period_lock_delete BEFORE DELETE ON stock_movements
      WHEN EXISTS (SELECT 1 FROM accounting_periods p WHERE p.business_id=OLD.business_id AND p.status='closed' AND OLD.transaction_date BETWEEN p.start_date AND p.end_date)
      BEGIN SELECT RAISE(ABORT,'Accounting period is closed. Reopen it before posting.'); END;
  `,
};
