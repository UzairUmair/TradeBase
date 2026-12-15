import type { Migration } from './migrations';

/** Retain the carrying cost assigned to each immutable supplier return line. */
export const purchaseReturnLineCostMigration: Migration = {
  version: 11,
  name: 'purchase_return_line_cost_snapshots',
  sql: `
    ALTER TABLE purchase_return_items ADD COLUMN cost_minor INTEGER CHECK(cost_minor>=0);
    -- Old stock movements identify the return/catalog/quantity, but not its
    -- source purchase line. Backfill only one-to-one matches; NULL is unknown.
    UPDATE purchase_return_items AS line SET cost_minor=(
      SELECT -movement.value_delta_minor FROM stock_movements movement
      JOIN purchase_items original ON original.business_id=line.business_id AND original.id=line.purchase_item_id
      JOIN purchase_returns document ON document.business_id=line.business_id AND document.id=line.return_id
      WHERE movement.business_id=line.business_id AND movement.source_type='purchase_return'
        AND movement.source_id=line.return_id AND movement.operation_id=document.operation_id
        AND movement.movement_type='purchase_return' AND movement.catalog_item_id=original.catalog_item_id
        AND movement.quantity_delta_milli=-line.quantity_milli AND movement.value_delta_minor<=0
      GROUP BY movement.business_id,movement.source_id,movement.catalog_item_id,movement.quantity_delta_milli
      HAVING COUNT(*)=1 AND (
        SELECT COUNT(*) FROM purchase_return_items candidate
        JOIN purchase_items source ON source.business_id=candidate.business_id AND source.id=candidate.purchase_item_id
        WHERE candidate.business_id=line.business_id AND candidate.return_id=line.return_id
          AND candidate.quantity_milli=line.quantity_milli AND source.catalog_item_id=original.catalog_item_id
      )=1
    );
  `,
};
