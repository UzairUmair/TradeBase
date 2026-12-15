# Cloud reporting API

Apply migrations through `202612040008_reporting.sql`. Reports use the cloud journal; local SQLite demo totals are not inputs. Both functions are `STABLE`, read-only `SECURITY DEFINER` functions with a fixed `pg_catalog,pg_temp` search path, qualified tables, explicit signed-in active membership checks, and authenticated-only execute grants. Definer execution does not substitute for authorization. No function repairs data.

```sql
public.cloud_report(
  p_business_id uuid,
  p_report text,
  p_start date default null,
  p_end date default null,
  p_party_id uuid default null
) returns jsonb

public.reconcile_business(p_business_id uuid) returns jsonb
```

For Supabase RPC, use these exact parameter names. `cloud_report` returns `{version:1,business_id,report,start,end,party_id,integer_encoding:"decimal_string",data}`. Dates are ISO strings; a null end becomes the database current date. A null start includes all history. Invalid/reversed/nonfinite ranges and unsupported report/filter names raise SQLSTATE `22023`. Unauthorized calls raise `42501`. Missing authoritative attribution or unavailable capabilities raise `0A000`.

All money, milli quantities, aggregate counts, and running totals are **signed base-10 integer strings**, including zero. Amounts are minor currency units; quantities are thousandths of a unit. PostgreSQL aggregates use `numeric`, avoiding bigint aggregate overflow and JavaScript precision loss. Clients must parse with `BigInt` or exact decimal handling. Never blindly apply `Number()` to a report amount. `version` is an ordinary small JSON number; UUIDs, boolean flags, arrays and nulls retain their normal JSON types.

| Report | Data | Access |
| --- | --- | --- |
| `sales_summary` | `sales_minor`, `returns_minor`, `net_sales_minor`; product and service sales, excluding tax | All active supported roles |
| `purchase_summary` | `purchase_minor`; net purchase/supplier-credit activity, excluding settlements and openings | Finance |
| `profit_loss` | `revenue_minor` (net sales plus other income), `cost_of_goods_sold_minor`, `gross_profit_minor`, `expense_minor` (includes inventory losses), `profit_minor` | Finance |
| `receivables` | `balances` for AR and customer advances; empty `ledger` | All active supported roles |
| `payables` | `balances` for AP and supplier advances; empty `ledger` | Finance |
| `inventory` | `stocks[{catalog_item_id,warehouse_id,quantity_milli,value_minor}]`, `value_minor` | Finance |
| `party_ledger` | `balances` and dated `ledger` with original/reversal IDs and running debit-minus-credit balances | All supported roles; customer entries only for member/salesperson |
| `financial_account_balances` | `accounts[{financial_account_id,name,opening_minor,debit_minor,credit_minor,balance_minor}]` | Finance |
| `trial_balance` | Cumulative `accounts`, period `period`, cumulative debit/credit totals and `difference_minor` | Finance |
| `balance_sheet` | Cumulative `accounts`, `assets_minor`, `liabilities_minor`, `equity_including_accumulated_profit_minor`, `difference_minor` | Finance |

Finance means active owner/admin (`can_manage`), manager, or accountant. Role names are accepted here only when the membership system enables them. Members and salespeople cannot invoke profit/cost reports or supplier reports. The raw table read policy is maintained by lifecycle/security migration 004; this migration adds no raw read grants. `reconcile_business` requires active owner/admin and exposes detailed diagnostics only to them. Archived masters do not erase history; archived businesses remain readable by authorized members.

`p_party_id` is supported only by `receivables`, `payables`, and `party_ledger`; it must identify an accessible party in the same business. Omitting it returns all accessible parties. Party balance rows are `{party_type,party_id,account_key,opening_minor,movement_debit_minus_credit_minor,balance_minor}`. AR and supplier advances are debit-normal; AP and customer advances are credit-normal. Opening and closing use that natural sign. Movement and ledger running balances explicitly use debit minus credit. Ledger rows are ordered deterministically by transaction date, journal creation time, journal UUID, and line UUID; ties do not imply an economic sequence within a journal.

Period movement uses inclusive `[start,end]`. Trial balances, balance sheets, party closing balances, account closing balances, and inventory include all history through `end`, regardless of `start`. Opening balances use dates strictly before `start`; without a start their opening is zero. Profit/loss uses period activity. Equity includes accumulated profit through the end date, not just profit within the requested period.

All financial totals join `journal_lines` to same-business `journal_entries` with `state='posted'`. Originals and reversals both remain in the result on their own posting dates. Document state, editable masters, operation results, and cached stock are never a substitute for posted accounting data. Atomic `cash_sale` is counted through its posted invoice/receipt children, so its parent result does not duplicate revenue or cash. Pricing discounts, shipping, and tax flow from the posted journal snapshots.

Inventory sums authoritative movement quantities and carrying values through the movement date. Attribution may be a same-business posted journal, or a completed journal-free stock operation from migration 005: `stock_transfer`, or zero-value `stock_adjust`, `stock_reconcile`, or `opening_stock`. The private attribution helper checks completed result identity/command, an explicit null journal ID, absence of any journal (including drafts), matching date/item/warehouse, and movement shape. Zero-value commands require one zero-value movement; transfers require both warehouse legs with matching quantities/carrying value and zero net quantity/value. No artificial money journal is required. Cash, profit, trial balance, and balance sheet continue to aggregate posted journals only; inventory ledger reconciliation compares their inventory control to the admitted movement carrying values. A valued opening credits capital through its posted journal, while a zero-value opening changes only quantity.

If an included movement has neither valid attribution path, inventory raises `0A000` instead of silently returning incomplete stock; reconciliation emits an `unposted_sources` issue with its operation ID and reason. Incomplete operation rows, arbitrary completed commands, nonzero adjustments missing their journal, and incomplete/nonconserving transfers are rejected. Financial account balances use `journal_lines.financial_account_id`, never the shared `cash` ledger key as an account identity; missing migration 005 raises `0A000`.

Reconciliation returns `{version:1,business_id,integer_encoding,status,ok,checks,issues,unsupported}`. Status is `passed`, `failed`, or `incomplete`; `ok` is true only if there are no issues and no unsupported checks. Each check has `{check,status,issue_count}`. Each issue has `{check,detail}` with relevant scoped IDs, expected/actual totals, and differences where applicable. Unsupported checks include a reason and cannot count as success.

Checks cover positive balanced posted journals, dangling drafts, party controls reconstructed independently from posted documents/payments/allocations/returns and signed openings/direct settlements, customer/supplier advances, stock movement versus cache totals, inventory ledger control, allocation parties/types/dates/caps, return references and aggregate quantities, party/account scope, unposted sources, and duplicate/invalid correction references. Financial account attribution is checked separately. Extended corrections that reverse party journals mark party control reconstruction unsupported until their document settlement semantics are supplied; base expense/owner corrections and account transfer reversals remain supported. Reconciliation is a consistent statement snapshot and makes no claim to detect every conceivable privileged database corruption.

After migration 011, supported invoice/purchase cancellations and payment reversals retain all original rows and journals. Reports continue to include both journal sides on their own dates; no original is hidden from historical revenue, account or party-ledger reports. Reconciliation reconstructs effective debt and advances using uncancelled documents and unreversed payments/allocations. A known correction relationship supplies these settlement semantics, so supported party reversals can pass independent party-control reconstruction. Unrecognized party reversals still report that reconstruction as unsupported; 011 does not suppress that diagnostic globally.

Migration 011 adds `lifecycle_correction_reference` (source entity/journal, operation/result identity and actor), `lifecycle_correction_stock` (original plus reversal quantities/value by item/warehouse), `lifecycle_cancelled_allocations` (effective settlements against cancelled documents), and `lifecycle_draft_link` (converted draft linked to a posted invoice/purchase of the saved total). These append to the existing checks/issues without replacing any failed or unsupported status. Draft/quotation saving, revising and discarding have no journals or stock movements and therefore contribute no financial report totals. Finalized drafts contribute through their existing-engine posting child only; parents do not duplicate totals. Draft and quotation lifecycle rows are separate from the `draft_journals` diagnostic, which still identifies unposted money journals.

The effective settlement reconstruction is current-state, while historical report balances always use dated journals. Migration 011 prevents new dependent settlements/returns/openings or document cancellations from predating an existing payment reversal for the same scoped party. Consequently a later reversal cannot release allocation capacity for a replacement receipt or cancellation on an earlier report date. Draft/quotation conversion separately requires saved/current currency equality; matching numeric totals alone do not establish currency parity.

Run `psql -v ON_ERROR_STOP=1 -f api/supabase/tests/financial-expansion.sql -f api/supabase/tests/reporting.sql` against a fresh disposable database with migrations 001 through 008. Both fixtures roll back. Reporting independently checks the 92-unit scenario: cash `8810000`, inventory `7360000`, AP `6000000`, profit `170000`, assets `16170000`, and equity `10170000`. It also checks dated reversals, openings/advances, account separation, permission denial, corrupted-cache diagnostics, completed journal-free stock transfers/zero-value commands, malicious missing attribution, and an actual priced cash sale (`20325` settled total, `17700` pretax revenue, `2000` cost, `15700` profit).

PostgreSQL references: [function security and volatility](https://www.postgresql.org/docs/17/sql-createfunction.html), [aggregate numeric return types](https://www.postgresql.org/docs/17/functions-aggregate.html), [row security](https://www.postgresql.org/docs/17/ddl-rowsecurity.html).
