# Database ERD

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
```

All financial and inventory edges that are directly represented in SQLite include `business_id` in their foreign key. Some polymorphic relations are validated in service logic.
