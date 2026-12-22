# Phase 4 capture and delivery coverage

December 10, 2026. **Hosted automatic delivery remains inactive.** Captured input
is durable evidence of local intent. The bounded subset below has been exercised
against isolated PostgreSQL. Migration 043 adds a separate financial-only
authorization boundary that stays closed until a specific pilot grant exists.
The [pilot record](HOSTED_SYNTHETIC_PILOT.md) describes its narrower command
scope and hosted approval prerequisites.

The 17 December hosted golden fixture confirms new expense details, duplicate receipt replay and fresh SQLite projection after financial-terms deployment. The [current recovery matrix](CLOUD_RECOVERY_LIVE.md) records remaining family and installed-app gaps. The earlier acceptance tables below describe their original checkpoint.

## Current workflow evidence

| Entry point | Account and connection | Executed evidence | Open acceptance |
| --- | --- | --- | --- |
| Sign in and register in `app/(auth)` | Initial online sign-in, expired or interrupted session, logout | Coordinator, Firebase provider and Firebase bridge regressions | Real Google and password flows on the reported physical phone |
| `/businesses`, `/account/workspace-restore` | Verified membership with or without a local SQLite workspace | Business-list routing, account-scoped backup restore, wrong-account and incomplete-history checks | Existing business's authoritative recovery source and installed-device restore |
| `/invoices`, `/purchases`, `/payments`, `/expenses`, `/reports` | Active synthetic scope, offline posting and online catch-up | SQLite-to-PostgreSQL pilot with reserved numbers, payments, expense, stock, and exact accounting totals | Hosted and Android process-restart evidence |
| `/customers`, `/suppliers`, `/products`, `/services`, `/settings/master-records`, `/warehouses` | Authorized local business | Local outbox and command parity checks described below | Strict revisions for remaining value-comparison updates and supported hosted surfaces |
| `/accounts`, `/inventory`, `/accounting-periods`, `/returns` | Authorized local business | File-backed financial, stock, lifecycle, and opening-balance scenarios | Installed-device and public-release acceptance |
| `/settings/business-edit`, `/settings/attachments`, `/backup/restore` | Account-scoped local data and managed files | File-backed logo backup integrity and controlled gateway boundary checks | Hosted automatic logo upload and retrieval on another device |
| `/security`, `/settings/synchronization` | Configured local lock and durable queue | Local receipt expiry, offline PIN ordering, and scheduler regressions | Physical biometric, secure database migration, and hosted confirmation UX |

| Local surface | Atomic new-operation capture | Delivery requirement |
| --- | --- | --- |
| Owner contribution, withdrawal, accounts and transfers | Shared/direct operation hooks | Seeded ledger/account mapping, funds and reversal parity |
| Invoice, purchase, payments, allocations, expenses | Shared/direct hooks; cash-sale child linked | Mapped document/item/account IDs, exact totals and snapshots |
| Opening balances/stock/settlement, advances, historical refunds | Shared posting hook | Opening source/reference mapping and capacity comparison; refund creation excluded from initial-release UI |
| Supported sales returns; historical purchase returns, stock count/adjustment/transfer | Shared posting hook | Item/warehouse dependency and carrying-cost parity; purchase-return creation excluded from initial-release UI |
| Corrections, journal reversal, period close/reopen | Shared/direct hooks; correction children linked | Pending cloud lifecycle migration, exact source/journal parity |
| Quotations and conversion | Shared hooks; converted invoice is a child | Quote lifecycle/snapshot parity and authoritative mapping |
| CSV customer/supplier/catalog imports | Shared posting hook | Stable generated entity IDs, bounded import adapter |
| Customer/supplier/catalog create/update/archive/restore | Master hooks | Master RPC mappings, versions and pending migration 012 |
| Categories, units, variant creation, document preferences | Generic master hook | Category/unit/variant model and numbering parity |
| Business initialization and settings update | Explicit operation hooks | Cloud creation receipt is separate; reconcile seeded child IDs |
| Existing operation completion without supplied intent | SQLite safety net: requires review | Never deliver missing input |
| Historical completed operations before migration 7 | Preserved; deliberately no synthetic intent | Separate reviewed history migration |
| Local business archive | Existing local mutation; no outbox added here | Retention/device/cloud archive workflow unfinished |
| Attachments add/archive and bytes | Durable scoped intent and after-commit wakeup; existing scheduler with disabled attachment policy | Accepted mapping/gateway policy and hosted/native acceptance remain open; local batch/backoff/cancel tests pass |
| Display/security/active-business preferences, backup events | Existing local settings | Device-local settings; do not upload credentials or security material |
| Cloud membership/business creation/authentication | Existing controlled identity flows | Remain separate from financial dispatch; Firebase remains sole interactive provider |

Stable `operationId` inputs remain available on the existing posting and many master
entry points. A few UI wrappers generate a fresh ID for each separate call; this
foundation does not prove crash-safe user-intent deduplication before a UI has
retained that ID. Delivery retries always retain the saved ID. Capture now persists
frozen posting evidence for new supported operations; unsupported commands still
cannot become eligible.

Local reports continue to read local committed financial effects. A rejected cloud
command is retained; its provisional effects are not silently undone. A complete
explicit conflict/reconciliation workflow remains an engineering gap. Reports are
not certified as shared authoritative cloud reports by this change.

## Snapshot recovery matrix (December 14, 2026)

**Projected does not mean writable.** `src/sync/download.ts` (`DOWNLOAD_TABLES`, `pinSnapshot`) requires exactly these 23 table names, even for empty families. `src/sync/snapshotRecovery.ts` checks the page frontier before staging. The matrix describes the SQLite plan in `src/sync/recovery.ts`, not command delivery or hosted acceptance. A rejected row blocks the plan; it is not silently dropped.

| Raw snapshot tables | Fields recovered or derived | Limits and blockers |
| --- | --- | --- |
| `businesses`, `business_settings` | ID, name, currency, timestamps, archive, version; profile contact, registration, locale, fiscal and logo fields; invoice prefix, notes, terms and default tax. Stores canonical settings JSON including warehouse/account defaults, negative stock, payment default and purchase prefix. | One business; profile name/currency must agree. Unknown settings, invalid purchase prefix or tax outside 0–10,000 bps block. Prefixes are not sequence state. |
| `business_members` | Staged evidence only; no local membership insert. | Does not reconcile cloud identity or confer write authority. |
| `categories`, `units`, `warehouses` | Category name/kind and timestamps; unit name/short name; warehouse name, address, city, default flag and creation time. Category and warehouse archive retained. | Archived units block rather than become active. |
| `customers`, `suppliers` | Code, name, contact, phone, email, address, city, notes, category, timestamps, archive and version; customer credit limit/days or supplier payment terms. | At most one walk-in customer; used for linkage, not inserted as a named customer. |
| `catalog_items`, `catalog_variant_links` | Kind → item type, unit, SKU (null → empty), barcode, name, description, category, image URI, purchase/retail/wholesale/minimum prices, tax, tracking, low-stock threshold, version and timestamps; parent, child, label and creation time. | URI is not file recovery. Captured line kind and product tracking must agree with catalog. |
| `ledger_accounts`, `financial_accounts` | Known ledger key → derived chart ID, code, type and normal side. Financial ID, name, type, timestamps and archive; business currency, derived account ledger and default from setting. | Unique recognized keys; cash/bank/wallet require the cash ledger. |
| `accounting_periods` | Date bounds, status, reason, actor UUID → authority name, created/updated/closed/reopened times. | Closed or reopened only; missing history, inconsistent chronology or overlapping periods block. |
| `financial_documents` | Supported invoices and purchases preserve the original header, due date, number, dates and totals. Credit notes and supplier returns preserve the original document and line links and posted totals. Party opening balances preserve the original entity and signed amount. | A return must reconcile with the original, the stock ledger and its journal. Unsupported source shapes and incomplete capture remain gated. |
| `financial_document_items` | Original item IDs and captured descriptions, quantities, prices, tax, discount and inventory values. Return lines preserve source IDs, prorated values and applicable restock status. | Missing or incompatible original lines, stock or journal evidence block publication. |
| `payments`, `payment_allocations` | Original payment ID, number, date, amount, account and allocations. Recognizes refunds, positive opening settlements, noncash advance applications and reversed payments with retained allocation history. | An unrecorded historical tender stays explicitly unknown. Opening links must match party, date and balance. The noncash application uses a local account reference and has no cash journal effect. |
| `stock_movements`, `stock_balances` | Original signed quantity and carrying value by operation, product and warehouse, including trades, returns, cancellations and reviewed standalone movements. | The per-operation effects and final stock positions must match. |
| `journal_entries`, `journal_lines` | Original IDs, entry numbers, operation, account and party links, debit and credit values. Corrections retain the original and reversal journals. | A reversal must mirror the original amounts and references. Missing, orphaned or unbalanced records block publication. |
| `financial_corrections`, `attachment_metadata` | Supported trade cancellations and payment, expense and owner-capital reversals preserve correction IDs and the original journal link. Verified private attachments stage local downloads. | The projection preserves history without enqueueing historical operations. Attachment availability follows metadata and byte verification. |

`createBusinessRecovery` requires a completed scoped download, matching device generation and checkpoint at the snapshot cursor. An advanced incremental cursor is not a consistent snapshot. Pending local operations block projection. `verifyPlan` checks planned fields and counts, foreign keys and posted journal balance; a failed new projection rolls back. Even a verified plan retains `full_financial_document_projection_required`, `server_document_sequences_required` and `cloud_identity_reconciliation_required`. Neither document numbers nor membership evidence clears these gates: `ready` and `writable` remain false.

## Isolated adapter acceptance subset

The original loopback fixture exercised synthetic business initialization, customer and
supplier creation, catalog creation, owner contribution, inventory purchase, supplier
payment, credit invoice, allocated customer payment, expense, a restocked sales
return, a cash-sale compound, historical customer refund and purchase return. It confirmed 15 outbox operations and 67 identity
mappings, compared receipts/effects, retained a tampered-effect discrepancy, and
recovered a lost response using the original operation ID. Local and PostgreSQL
financial reports matched for the baseline slice and cash-sale follow-up.
The migration 024 checkpoint confirmed 19 operations with 76 persisted mappings.
The optimized 500-command load used 1,000 loopback RPCs. See the current
checkpoint for the stock and opening fixtures and the limits of the measurements.

| Command family | Adapter state | Explicit limitations |
| --- | --- | --- |
| Business initialization and master create | Exercised | Some master lifecycle commands remain pending |
| Customer and supplier profiles and lifecycle | Mapped edits, archive and restore, and standalone category assignment and clearing through 036 | Older operations without original profile evidence require review |
| Category, unit and catalog profile edits | Frozen profile checks for mapped records | Images, catalog tracking changes and strict revision checks remain pending |
| Warehouse profile, default and lifecycle | Mapped update, default switch, archive and restore through 033 | Managed history preserves warehouse IDs. Profile comparison cannot see a change that returned to identical values |
| Category and catalog lifecycle | Mapped archive and restore through 034 | Image-bearing catalog records require attachment integration |
| Shared business profile and document preferences | Business contact fields through 035. Migration 040 adds standalone invoice and purchase prefixes, default tax and default payment method. Migration 042 adds strict per-setting revision checks for new standalone edits | Logos, strict business-profile revision checks, and verified historical numbering cutover remain open |
| Purchase/stock | Exercised | Duplicate catalog lines and two-line same-catalog purchase return have distinct identities, retained per-line costs, sequential stock valuation, and local/server report parity |
| Credit invoice | Exercised | Duplicate product lines now have distinct identities; cash-sale compound passed separately |
| Authoritative invoice and purchase numbers | Versioned authenticated reservation and posting through 039, with SQLite issuance and exact claim and receipt validation for an explicitly approved empty-history workspace | Historical cutover, replacement-device recovery activation and hosted acceptance remain open |
| Customer payment/allocation | Exercised | Broader allocation shapes unsupported; ordinary refund creation excluded from initial release |
| Expense | Exercised | Limited command schema and mapped account scope |
| Financial account creation and transfer | Exercised through `account.create` and `account.transfer` with migrations 023–024. A new bank account and the exact posted transfer journal reconcile | Transfer reversal and recovery projection remain pending |
| Owner deposit and withdrawal | Exercised through `owner.adjust` against both the seeded cash account and a newly mapped bank account in isolated runs. Historical `capital.contribute` still exercised | Fresh-device notes and drawings projection are pending |
| Sales returns and historical purchase returns | Exercised | Source-line identity compatibility retained; opening refund creation excluded from initial release |
| Stock and lookup creation | Opening inventory, increases, decreases, physical count, warehouse transfers, and separate variant stock through migrations 025 and 027 | Historical variant creates without frozen child and link evidence still require review. Zero-quantity opening inventory has no movement to deliver |
| Opening balances and settlements | Migration 026 covers cash and bank balances, party debts and advances, cash settlements, and noncash advance application | Full fresh-device projection remains pending |
| Corrections | Incomplete | Broader correction and reversal delivery remain pending |
| Accounting periods | Close, reopen and re-close verified through 028. Migration 041 records canonical event times for read-only snapshot projection | Historical rows without known event times, incremental application and hosted acceptance remain pending |
| Fresh-device recovery | Not supported as writable | Full documents, payments, inventory and sequence state are missing |

Independent reviews are retained in [financial review](evidence/phase4b/financial-review.md)
and [security review](evidence/phase4b/security-review.md). The security review
identified legacy write APIs that bypassed device generation. Local migration 018
now fences legacy RPCs, business archive, direct public-table writes and Storage-object
writes after owner-approved enrollment. Isolated SQL checks cover pending registration,
activation, release and transfer;
hosted rollout, device possession and native lifecycle acceptance remain open.
The second-party review found and fixed membership/ownership, Storage read-policy,
enrollment-race, helper-ACL, and transaction-context issues; see the
[device-fence review](evidence/phase4c/device-fence-review.md). Duplicate-line support
is implemented for purchase, invoice, and return lines across local evidence,
PostgreSQL storage, and receipt mapping in local migration 019. Customer refunds from
returned credit and purchase-return synchronization pass the isolated harness. Opening
balance refund creation is excluded from the initial release; historical service and
receipt compatibility remain. Migrations 018–020 are not deployed.
