# Inventory and costing

## Costing policy

Initial policy: perpetual moving weighted-average per catalog item and warehouse. The inventory position is `(quantity_milli, inventory_value_minor)`. On receipt, add received quantity and its eligible acquisition value. On issue, release `round(current_value × issued_quantity / current_quantity)`; if all stock is issued, release the exact remaining value. This avoids recomputing historical invoice cost when product purchase price changes.

Draft documents must not affect stock. Finalized stock operations, movement rows, cached balance changes, COGS/inventory journal lines, audit, and operation metadata belong in one serialized transaction. A sale is rejected if stock is insufficient unless the business explicitly enables negative stock (default off; not yet wired).

## Returns and adjustments

Sales return quantity is capped by original quantity less earlier returns in SQL. A restockable returned item restores its original cost snapshot; damaged/non-restockable goods are posted to the configured loss/returns treatment. Purchase returns remove stock at current moving average; any difference from supplier credit at original purchase value is posted to purchase/price variance rather than silently changing prior COGS. Landed charges and discounts require deterministic line allocation before inventory posting.

## Current implementation boundary

Schema contains movement history and cached positions. The pure functions in `src/domain/inventory/costing.ts` implement weighted-average receipt/issue math. Repository workflows that atomically write purchase receipts, sales, returns, transfers, adjustments, and balance cache updates remain incomplete. No UI stock value should yet be treated as persisted local inventory.
