# Database schema (v6)

The ordered registry is `src/database/migrations.ts`. It includes the core DDL (v1), journal protection (v2), opening balances/corrections (v3), accounting periods (v4), `attachmentMigration.ts` (v5), and `catalogVariantsSchema.ts` (v6). `CURRENT_SCHEMA_VERSION` is derived from the last registry entry.

## Main entity groups

| Group | Tables | Key rules |
|---|---|---|
| Device/local | `local_profiles`, `devices`, `app_settings`, `schema_migrations` | Device preferences are local; business setting values are separate. |
| Business | `businesses`, `business_settings`, `document_sequences`, `operations` | UUID business IDs; sequences and idempotency keys are business-scoped. |
| Parties/catalog | `customers`, `suppliers`, `categories`, `units`, `catalog_items` | Category/unit FKs include business ID; SKU and barcode uniqueness is business-scoped for active records. |
| Product variants | `catalog_variant_links` | Permanent same-business parent/child catalog links. Each child is a separate product with independent prices, identifiers, stock and document history. Inserts require active products with matching units/tracking and reject nested variants. |
| Inventory | `warehouses`, `stock_balances`, `stock_movements` | Balance is a cache; movement history is the source for reconciliation. Quantity is milli-units, cost/value is minor currency units. |
| Commerce | `invoices`, `invoice_items`, `quotations`, `quotation_items`, `purchases`, `purchase_items`, `sales_returns`, `sales_return_items`, `purchase_returns`, `purchase_return_items` | Snapshot prices/taxes/costs; document number unique per business; returns reference original lines. |
| Payments | `financial_accounts`, `payments`, `payment_allocations`, `account_transfers` | Account currency matches the business currency; allocation rows distinguish invoice vs purchase and enforce document totals. |
| Accounting | `chart_of_accounts`, `journal_entries`, `journal_lines` | Composite business FKs; posting trigger refuses an unbalanced entry; posted journal content is immutable. |
| Opening/corrections | `opening_balances`, `opening_migration_reviews`, `transaction_corrections` | One opening per business/entity/warehouse; signed party amounts distinguish debt from advances. One correction per original type/ID. Polymorphic entity ownership requires service validation. |
| Period locks | `accounting_periods` | Valid inclusive dates, non-overlapping periods, immutable boundaries and no deletion. Closed dates block journal insertion/update and stock movement insertion/update/deletion. Reopening retains the period record. |
| Attachments | `attachments` | Metadata, MIME, size and SHA-256 storage key in SQLite; bytes live outside SQLite. Entity ownership, file signatures and byte hashes are validated by services. Archived bytes remain in inclusive workspace backups. |
| Support | `expenses`, `audit_logs`, `activity_events`, `backup_history` | Important writes should append history in the same transaction. |

## Stored money policy

Money is stored in SQLite INTEGER columns and validated within JavaScript's safe-integer range. Prices, ordinary document amounts, and journal debit/credit columns are non-negative. Direction is expressed by separate journal sides, signed stock value deltas, and signed opening amounts. Negative customer/supplier openings represent advances; negative opening cash/bank balances are rejected by the service. No database REAL columns are used for money.

`quantity_milli=1000` represents one base unit. Unit price is in minor units per whole unit; line extensions use integer ratio rounding. Rates are stored as basis points (for example 1500 = 15%).

## Constraints and remaining enforcement

SQL enforces core non-negative values, unique business document numbers, same-business customer/item/warehouse/account references, payment allocation upper bounds, original return line linkage/quantity bounds, and journal balance on posting. Services must additionally validate party subtype IDs, valid workflow transitions, stock balance/value updates, operation ownership, item type restrictions, customer credit rules, and that financial snapshots agree with pure calculations. SQLite alone cannot aggregate-check a journal at initial insert, so journal service must insert draft lines and transition to posted inside one transaction.

Category kinds are `product`, `service`, `expense`, `customer`, and `supplier`. Same-business FKs do not themselves enforce a category's kind or active status; master/expense services do. Variant unit/tracking edits are restricted by the catalog repository. Attachment entities are polymorphic and have no per-entity SQL FK, so file validation and backup integrity checks are part of the persistence contract.

Period close/reopen records include a supplied authority name and reason. These are local acknowledgements, not authenticated roles. Closing does not post year-end journals or certify accounts; operation/audit history records the change.
