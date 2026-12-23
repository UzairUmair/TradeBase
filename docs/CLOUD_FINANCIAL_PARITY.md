# Phase 3A financial command contract

This document preserves the accepted Phase 3A contract and its historical evidence. Phase 3B adds lifecycle, account attribution, pricing, cash-sale, stock and return behavior through migrations 004–008. Consult [current command coverage](CLOUD_COMMAND_COVERAGE.md), [roles and lifecycle](CLOUD_ROLE_MATRIX.md), [master compatibility](CLOUD_MASTER_COMPATIBILITY.md) and [reporting](CLOUD_REPORTING.md) for the expanded boundary. Historical limitations below are not the current command allowlist. Actual service acceptance remains separate in [HTTP acceptance](CLOUD_HTTP_ACCEPTANCE.md).

Migration `202612040002_financial.sql` follows ownership migration 001 and targets PostgreSQL 15+ (native verification target: PostgreSQL 17). This is an independent cloud posting boundary. It does not connect or change the local SQLite engine, introduce sync, or claim complete local feature parity.

Call `public.post_command(business_id uuid, operation_id uuid, command text, payload jsonb)` using the authenticated Supabase session. UUIDs identify businesses, operations, documents, accounts, and items. The actor comes exclusively from `auth.uid()`. Every call requires active business membership; setup, openings, capital, corrections, and period changes additionally require owner/admin membership. Authority is checked before retry lookup. A business row lock serializes all financial commands in that business; the actor's membership row is share-locked for the transaction. This coarse lock is intentional for initial correctness and may limit throughput for large businesses. All RPC effects commit together or roll back together.

Use JSON numbers containing integers within JavaScript's safe integer range. Money is in native minor units, **not whole currency units**: PKR 100000 is `10000000`. Quantities use milli units: 100 units is `100000`. Totals, stock values, issued costs, credit, and allocations are computed/validated by the server. Storage uses BIGINT, with exact NUMERIC intermediate products and half-away-from-zero rounding. No floating-point costing is used. Date strings use `YYYY-MM-DD`.

An operation UUID belongs to one business and one exact command/JSONB payload. Retrying it returns the stored result without additional effects, even after period closure. Reusing it with a changed command or payload fails. JSON object key ordering does not affect JSONB equality; array order and supplied defaults do. A failed command leaves no operation marker. Preserve the entire payload and operation UUID across network retries. Fresh logical requests require fresh operation UUIDs. Setup also requires its original key for retry; a second setup under a new key fails because this phase supports one cash account per business.

All results contain `id`, `operation_id`, `command`, `journal_id`, `total_minor`, `cost_minor`, `allocated_minor`, and `item_ids`. `journal_id` is null for setup and periods. `id` is the financial account for setup, document for invoice/purchase/opening/return/expense, payment for payment commands, period for period commands, and journal for capital/correction. Invoice/purchase `item_ids` are returned in catalog UUID sort order; retain the invoice item IDs for returns. Credit-note and allocation amounts are positive; opening `total_minor` in the result is the absolute amount, while its document snapshot stores the signed opening.

The RPC rejects unknown fields at the top level and in item/allocation objects. Unsupported tax, discount, shipping, or correction contracts must be implemented explicitly before being accepted; clients must not infer success from silent omission. Any command not in the following table raises an error.

| Command | Payload fields (required unless marked optional) |
| --- | --- |
| `setup` | Optional `name`; creates ledger keys and one cash account. Call once after business creation; use result `id` as `financial_account_id`. Core masters/warehouse must be created separately. |
| `owner_contribution`, `owner_withdrawal`, `expense` | `transaction_date`, `financial_account_id`, positive `amount_minor`; optional `reason`. |
| `purchase`, `invoice` | `transaction_date`, `party_id` (supplier/customer respectively), `warehouse_id`, nonempty `items`. Each item: `catalog_item_id`, positive `quantity_milli`, nonnegative `unit_price_minor`; optional fixed `discount_minor`, `tax_rate_bps` (0–10000), boolean `tax_inclusive` (invoice only). Duplicate catalog items fail. Purchase requires products; invoices support products/services. |
| `receipt`, `supplier_payment` | `transaction_date`, `party_id`, `financial_account_id`, positive `amount_minor`; optional matching `party_type`, `reason`, `allocations`. Allocation: `document_id`, positive `amount_minor`. Allocations cannot exceed payment or document outstanding amount. Remainder becomes customer/supplier advance. Duplicate document allocation fails. |
| `advance_application` | `transaction_date`, `party_type` (`customer`/`supplier`), `party_id`, positive `amount_minor`, nonempty `allocations` totaling exactly that amount; optional negative `opening_id`, `reason`. Has no cash movement and accepts no financial account. Consumes existing pooled party credit. |
| `refund` | `transaction_date`, `party_type`, `party_id`, `financial_account_id`, positive `amount_minor`; optional negative `opening_id`, `reason`. Customer refund pays cash; supplier refund receives cash. Consumes existing advance credit, independently of document return. |
| `sales_return` | `transaction_date`, `invoice_id`, nonempty `items`. Each item: `invoice_item_id`, positive `quantity_milli`, required boolean `restock`. Returns cannot exceed original quantity including previous returns. |
| `opening` | Owner/admin only. `transaction_date`, `party_type`, `party_id`, nonzero signed `amount_minor`. Positive means historical AR/AP debt; negative means existing advance. Must precede recorded party document/payment activity. Offset posts to owner equity; there is no cash movement. One opening per party. |
| `opening_settlement` | `transaction_date`, `party_type`, `party_id`, positive `opening_id`, `financial_account_id`, positive `amount_minor`; optional `reason`. Directly settles historical AR/AP without a document allocation or creating advance credit. |
| `period_close`, `period_reopen` | Owner/admin only. `start_date`, `end_date`, nonblank `reason`, exact `confirmation` (`CLOSE YYYY-MM-DD YYYY-MM-DD` / `REOPEN YYYY-MM-DD YYYY-MM-DD`). Boundaries are retained across reopen/reclose. Even reopened period ranges cannot overlap. |
| `correct` | Owner/admin only. `transaction_date`, original `journal_id`, nonblank `reason`. Only expense/contribution/withdrawal journals are currently supported. Appends an exact reversed journal, with a unique reversal link. Original journal remains posted. |

Example credit purchase:

```json
{
  "transaction_date": "2026-12-04",
  "party_id": "<supplier UUID>",
  "warehouse_id": "<warehouse UUID>",
  "items": [{
    "catalog_item_id": "<product UUID>",
    "quantity_milli": 100000,
    "unit_price_minor": 80000
  }]
}
```

Storage is normalized into shared `financial_documents` (`kind`: invoice, purchase, opening, sales_return, expense) and `financial_document_items`, rather than separate tables per document type. Payments, allocations, stock balances/movements, journals, periods, operations, and ledger/financial accounts have their own tables. Every financial relation has membership-scoped SELECT RLS; authenticated and anonymous callers have no raw write grants, and only authenticated callers can execute the public posting function. Private financial helpers have no PUBLIC/anon/authenticated execution grant. No authoritative financial columns are added to core master tables. Core catalog `kind` is read when posting; this phase treats all products as inventory tracked and services as untracked.

Journal entries begin as drafts inside the RPC and transition to posted only after balanced, positive lines exist. Deferred constraint triggers prevent committing drafts. Independent triggers reject posted entry changes/deletion and any line update/deletion or append to a posted entry. Payment, allocation, stock movement, and item snapshots reject update/delete. Stock caches have nonnegative quantity/value constraints and zero quantity implies zero value. As usual, the database owner can alter/disable database constraints; API roles cannot.

The reference semantics were read from `purchaseService.ts`, `invoiceService.ts`, `paymentService.ts`, `postingSupport.ts`, `salesReturnService.ts`, `refundService.ts`, `openingSettlementService.ts`, `accountingPeriodService.ts`, `correctionService.ts`, and `domain/inventory/costing.ts` / `domain/money/index.ts`:

- Purchase totals include fixed discount and exclusive tax in inventory value, matching local purchase capitalization.
- Sale cost is rounded `current_inventory_value * issued_quantity / current_quantity`; issuing all stock consumes the exact remaining value.
- Returns use cumulative differences from original line subtotal/tax/issue cost, so multiple partial returns round back to the original snapshots. Restocking adds original issued cost, independently of current moving average. Service restocking has no inventory effect.
- Original stock movements, rather than the catalog's current kind, determine whether a return may restock. Changing a master after sale cannot retroactively turn a service into a stocked sale or suppress the original product restock.
- A return first reduces outstanding AR; its paid portion becomes customer advance. A separate refund consumes the advance. Sales tax is reversed separately from revenue.
- Cash and party advance reductions check the transaction-date balance and all later daily balances. Stock commands reject dates preceding later movements. Payment allocation dates cannot precede documents. Opening settlements cannot precede their source. Source-tagged negative openings additionally cap remaining historical credit; subsequent receipts cannot replenish it, because applications/refunds consume opening credit first.
- Period closure blocks new financial postings, while a committed idempotent retry still returns its prior result. Cloud owner/admin membership replaces the local typed authority name; exact typed confirmation and reason remain required.
- Supported corrections append inverse journals and preserve original posted entries in reports. Contribution reversal checks dated cash availability. Document/payment corrections, including local retained-customer-advance cancellation, are explicitly unsupported.

Mandatory fixture (PKR whole units below, tests use integer minor units): contribution 100000; credit purchase 100 × 800; invoice 10 × 1200; receipts 5000 + 7000 allocated to invoice; supplier payment 20000 allocated to purchase; expense 1500; return 2 units and restock; customer refund 2400.

| Final measure | Expected |
| --- | ---: |
| Product quantity | 92 (`92000` milli) |
| Inventory | 73600 (`7360000` minor) |
| Cash | 88100 (`8810000` minor) |
| AR | 0 |
| AP / liabilities | 60000 (`6000000` minor) |
| Assets | 161700 (`16170000` minor) |
| Equity including profit | 101700 (`10170000` minor) |
| Profit | 1700 (`170000` minor) |

`api/supabase/tests/financial.sql` executes this fixture under `SET LOCAL ROLE authenticated`, then tests stable retries/collisions, cross-business reads/references, rollback after stock mutation, insufficient stock/cash/advance, excess returns, fractional money, opening settlement, noncash advance application/refund, append-only correction, close/reopen, private helper denial, raw writes, membership revocation before retries, and privileged unbalanced/immutable/dangling-draft journal checks. All fixtures run within a rolled-back transaction. Two-session contention additionally requires a native integration runner; a single SQL connection cannot prove blocking behavior.

Current limits: one cash account/currency per business; no walk-in or atomic cash-sale shortcut (post an invoice then receipt separately), percentage/document discounts, shipping/additional charges, inventory adjustment/transfer/reconciliation, purchase returns, source-specific ordinary receipt allocation, custom journals, bank transfers, tax-inclusive purchases, full document/payment cancellation, draft documents, audit/event feed integration, or sync. Unknown commands/fields reject. For a pooled advance application clients specify party and document allocations rather than a source payment; an opening source can optionally be supplied for its additional historical cap. Ledger joins must include all posted originals and reversals. Corrected expenses remain source snapshots; use journals for authoritative totals.

Master lifecycle limits: cloud `archived_at` is a visibility marker and does not block new postings or attachment access. Catalog kind remains editable after activity; changing a stocked product to a service leaves its existing stock on hand while future service invoices omit inventory movements. Each posted line uses one observed kind consistently; returns use original issue movements. Cloud clients must not assume the stronger local master-edit/archive restrictions are enforced here. A future operational cloud interface requires those lifecycle rules before real-data use.

Official security/function references: [PostgreSQL CREATE FUNCTION](https://www.postgresql.org/docs/17/sql-createfunction.html#SQL-CREATEFUNCTION-SECURITY) and [Supabase database functions](https://supabase.com/docs/guides/database/functions). The definer RPC pins `search_path=pg_catalog`, explicitly schema-qualifies application/auth relations and helpers, and revokes default function execution before granting the public RPC to authenticated users.

Validation evidence (2026-12-04): repository lint and TypeScript typecheck passed. On isolated native PostgreSQL **17.12**, bootstrap + ownership 001 + financial 002 + the rolled-back financial suite passed from scratch in two fresh databases (`tradebase_test_financial_c` and `tradebase_test_financial_d`), with `ON_ERROR_STOP=1`. The fixture's exact mandatory totals, weighted-average and split-return rounding, real authenticated role/RLS behavior, failure rollback, openings, corrections, and periods all passed. This includes checking the ownership migration's deferred constraints at the end of the test transaction.

Two independent native `psql` sessions were also run against synthetic committed fixtures in the disposable second database. Competing invoices each requesting 4 units from a 5-unit position produced one committed sale and one `Insufficient stock` rejection; SQL verified exactly one committed operation and a final quantity/value of 1000 milli / 1 minor. Concurrent identical contribution calls using the same operation UUID returned byte-equivalent parsed result objects, and SQL verified exactly one operation and journal. These race runners use temporary files outside the repository; the lead's permanent integration runner should repeat them. The temporary financial-agent cluster binds only `127.0.0.1:55433` and is stopped after verification. Production Supabase/PostgREST authentication and hosted deployment are outside the native harness's evidence.

The permanent `api/scripts/check-cloud-concurrency.ps1` and `api/supabase/tests/concurrency-*.sql` now preserve those race scenarios. They passed twice during implementation, and the lead independently repeated them on `tradebase_test_475f7fcf4a1c_2` after all three migrations and four SQL suites passed. Backend blocking was observed before releasing the leading transaction. The permanent runner also checks source actor identity, rejected-write rollback, balanced journals and exact counts; see `CLOUD_DEVELOPMENT.md` for invocation.
