# Database schema (v1)

Canonical DDL is `src/database/migrations.ts`, migration `local_business_financial_core`.

## Main entity groups

| Group | Tables | Key rules |
|---|---|---|
| Device/local | `local_profiles`, `devices`, `app_settings`, `schema_migrations` | Device preferences are local; business setting values are separate. |
| Business | `businesses`, `business_settings`, `document_sequences`, `operations` | UUID business IDs; sequences and idempotency keys are business-scoped. |
| Parties/catalog | `customers`, `suppliers`, `categories`, `units`, `catalog_items` | Category/unit FKs include business ID; SKU and barcode uniqueness is business-scoped for active records. |
| Inventory | `warehouses`, `stock_balances`, `stock_movements` | Balance is a cache; movement history is the source for reconciliation. Quantity is milli-units, cost/value is minor currency units. |
| Commerce | `invoices`, `invoice_items`, `quotations`, `quotation_items`, `purchases`, `purchase_items`, `sales_returns`, `sales_return_items`, `purchase_returns`, `purchase_return_items` | Snapshot prices/taxes/costs; document number unique per business; returns reference original lines. |
| Payments | `financial_accounts`, `payments`, `payment_allocations`, `account_transfers` | Account currency matches the business currency; allocation rows distinguish invoice vs purchase and enforce document totals. |
| Accounting | `chart_of_accounts`, `journal_entries`, `journal_lines` | Composite business FKs; posting trigger refuses an unbalanced entry; posted journal content is immutable. |
| Support | `expenses`, `audit_logs`, `activity_events`, `backup_history` | Important writes should append history in the same transaction. |

## Stored money policy

All `*_minor` values are signed SQLite integers but monetary inputs are required non-negative except `stock_movements.value_delta_minor` and journal sides, which express direction in separate columns. In application services, amounts must stay within `Number.MAX_SAFE_INTEGER`. No database REAL columns are used for money.

`quantity_milli=1000` represents one base unit. Unit price is in minor units per whole unit; line extensions use integer ratio rounding. Rates are stored as basis points (for example 1500 = 15%).

## Constraints and remaining enforcement

SQL enforces core non-negative values, unique business document numbers, same-business customer/item/warehouse/account references, payment allocation upper bounds, original return line linkage/quantity bounds, and journal balance on posting. Services must additionally validate party subtype IDs, valid workflow transitions, stock balance/value updates, operation ownership, item type restrictions, customer credit rules, and that financial snapshots agree with pure calculations. SQLite alone cannot aggregate-check a journal at initial insert, so journal service must insert draft lines and transition to posted inside one transaction.
