# Database ERD

Current schema: **6** (`catalog_variant_links`). Migration 4 adds enforced accounting periods, migration 5 adds managed attachments, and migration 6 adds product variant links. This diagram shows principal relations, not every column or constraint. `src/database/migrations.ts` and its imported schema modules are authoritative.

```mermaid
erDiagram
  BUSINESSES ||--o{ CUSTOMERS : owns
  BUSINESSES ||--o{ SUPPLIERS : owns
  BUSINESSES ||--o{ CATALOG_ITEMS : owns
  BUSINESSES ||--o{ WAREHOUSES : owns
  BUSINESSES ||--o{ CHART_OF_ACCOUNTS : owns
  BUSINESSES ||--o{ OPERATIONS : records
  BUSINESSES ||--o{ DOCUMENT_SEQUENCES : numbers
  BUSINESSES ||--o{ INVOICES : sells
  CUSTOMERS ||--o{ INVOICES : billed_to
  WAREHOUSES ||--o{ INVOICES : fulfilled_from
  INVOICES ||--|{ INVOICE_ITEMS : contains
  CATALOG_ITEMS ||--o{ INVOICE_ITEMS : snapshot_of
  BUSINESSES ||--o{ PURCHASES : buys
  SUPPLIERS ||--o{ PURCHASES : supplied_by
  PURCHASES ||--|{ PURCHASE_ITEMS : contains
  CATALOG_ITEMS ||--o{ PURCHASE_ITEMS : received_as
  INVOICES ||--o{ PAYMENT_ALLOCATIONS : settled_by
  PURCHASES ||--o{ PAYMENT_ALLOCATIONS : paid_by
  PAYMENTS ||--o{ PAYMENT_ALLOCATIONS : allocates
  FINANCIAL_ACCOUNTS ||--o{ PAYMENTS : cash_account
  CATALOG_ITEMS ||--o{ STOCK_MOVEMENTS : moves
  WAREHOUSES ||--o{ STOCK_MOVEMENTS : location
  CATALOG_ITEMS ||--o{ STOCK_BALANCES : cached_at
  WAREHOUSES ||--o{ STOCK_BALANCES : caches
  BUSINESSES ||--o{ JOURNAL_ENTRIES : posts
  JOURNAL_ENTRIES ||--|{ JOURNAL_LINES : balances
  CHART_OF_ACCOUNTS ||--o{ JOURNAL_LINES : classifies
  INVOICE_ITEMS ||--o{ SALES_RETURN_ITEMS : returned
  SALES_RETURNS ||--|{ SALES_RETURN_ITEMS : contains
  PURCHASE_ITEMS ||--o{ PURCHASE_RETURN_ITEMS : returned
  PURCHASE_RETURNS ||--|{ PURCHASE_RETURN_ITEMS : contains
  OPERATIONS ||--o{ AUDIT_LOGS : records
  OPERATIONS ||--o{ ACTIVITY_EVENTS : records
  BUSINESSES ||--o{ OPENING_BALANCES : carries_forward
  OPERATIONS ||--o{ OPENING_BALANCES : posts
  JOURNAL_ENTRIES o|--o{ OPENING_BALANCES : offsets_equity
  BUSINESSES ||--o{ TRANSACTION_CORRECTIONS : retains
  OPERATIONS ||--o{ TRANSACTION_CORRECTIONS : corrects
  JOURNAL_ENTRIES ||--o{ TRANSACTION_CORRECTIONS : offset_journal
  BUSINESSES ||--o| OPENING_MIGRATION_REVIEWS : reviewed_on_upgrade
  BUSINESSES ||--o{ ACCOUNTING_PERIODS : closes
  BUSINESSES ||--o{ ATTACHMENTS : owns
  BUSINESSES ||--o{ CATALOG_VARIANT_LINKS : owns
  CATALOG_ITEMS ||--o{ CATALOG_VARIANT_LINKS : parent_product
  CATALOG_ITEMS ||--o| CATALOG_VARIANT_LINKS : child_product
```

Business-scoped document, journal and stock relations generally use composite `business_id` foreign keys. Global `operations.id` is referenced directly by opening/correction rows; do not infer a composite constraint where the DDL has a single-column FK. Some polymorphic relations are validated in service logic.

`opening_balances.entity_type/entity_id` identify a customer, supplier, account or inventory item. `warehouse_id` is an empty string outside inventory openings. These entity/warehouse references are service-validated, not direct polymorphic foreign keys. A unique `(business_id,entity_type,entity_id,warehouse_id)` prevents duplicate setup entries. A zero-value opening may have no journal.

`transaction_corrections.original_type/original_id` identify the original document or owner journal. Their relation is polymorphic and service-validated. `correction_journal_id` identifies the first offset journal; additional allocation/receipt journals are tracked through operations and the stored correction result. `(business_id,original_type,original_id)` is unique. Originals and allocation rows remain as history.

`opening_migration_reviews` has one row for each business present during the schema 3 upgrade, documenting that supported schemas 1/2 had no legacy opening-balance fields and no invented carry-forward entries were created. `operation_id` is unique text corresponding to a recorded migration-review operation, but this table declares no FK to `operations`. New businesses do not automatically receive an upgrade-review row.

`accounting_periods` stores inclusive start/end dates, closed/reopened state, named authority, reasons and timestamps. Boundaries are immutable and periods cannot overlap within a business. Database triggers reject journal and stock posting into closed periods; supported close/reopen actions retain operations/audit history. This is not a year-end retained-earnings journal generator.

`attachments` owns metadata and polymorphic business/entity references; only its business relation has a direct foreign key. Entity existence/ownership, signatures, filename extensions, size and SHA-256 are service-validated, including during backup restore. Supported owners are business, invoice, purchase, expense, payment, catalog_item, customer and supplier. The immutable `storage_key` equals `sha256`. Bytes live in native Documents or web IndexedDB outside SQLite. Archiving retains both metadata and bytes. Complete workspace archives package those bytes with the database; an SQLite file alone is not a file backup.

`catalog_variant_links` links two catalog items in one business. Children are ordinary independently postable products, with their own IDs, prices, stock and transaction history. Composite foreign keys enforce ownership; links/labels are permanent, while the child catalog item can be archived/restored. Insert triggers require active products with matching units/tracking and reject nested links. Parent identity and tracking edits are guarded in services. Variant stock is not a percentage allocation of parent stock.

Opening advance consumption adds no new table: allocation uses an immutable opening balance ID and journals with `source_type='opening_advance_application'`; a refund uses the existing refund/payment engine. Positive debt settlements use `source_type='opening_settlement'`. Dated credit and remaining-balance calculations include contra journals and reject duplicate cash movement, overuse and unsafe backdating.

Recovery archives include the database and registered attachment bytes and live in platform files/IndexedDB outside the workspace schema. UI backup history uses the `app_settings` key `backup_history`; the separate schema table named `backup_history` is not the writer used by `backupService.ts`. Neither is a cloud outbox.
