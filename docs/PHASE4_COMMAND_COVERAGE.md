# Phase 4 capture and delivery coverage

December 9, 2026. **Hosted automatic delivery is disabled for every row.** Captured
input is durable evidence of local intent; only the bounded subset below has passed
the production adapter against isolated PostgreSQL.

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

## Isolated adapter acceptance subset

The loopback harness exercised synthetic business initialization, customer and
supplier creation, catalog creation, owner contribution, inventory purchase, supplier
payment, credit invoice, allocated customer payment, expense, a restocked sales
return, a cash-sale compound, historical customer refund and purchase return. It confirmed 15 outbox operations and 67 identity
mappings, compared receipts/effects, retained a tampered-effect discrepancy, and
recovered a lost response using the original operation ID. Local and PostgreSQL
financial reports matched for the baseline slice and cash-sale follow-up.
The additional load run confirmed 500 commands (100 each of catalog creation,
invoice, payment, expense and capital contribution) across 1,500 loopback RPCs in
about 270.6 seconds. It is a local PostgreSQL measurement, not a hosted or mobile
performance result.

| Command family | Adapter state | Explicit limitations |
| --- | --- | --- |
| Business initialization and master create | Exercised | Master update/archive is not mapped |
| Purchase/stock | Exercised | Duplicate catalog lines and two-line same-catalog purchase return have distinct identities, retained per-line costs, sequential stock valuation, and local/server report parity |
| Credit invoice | Exercised | Duplicate product lines now have distinct identities; cash-sale compound passed separately |
| Customer payment/allocation | Exercised | Broader allocation shapes unsupported; ordinary refund creation excluded from initial release |
| Expense | Exercised | Limited command schema and mapped account scope |
| Financial account creation and transfer | Exercised through `account.create` and `account.transfer` with migrations 023–024. A new bank account and the exact posted transfer journal reconcile | Transfer reversal and recovery projection remain pending |
| Owner deposit and withdrawal | Exercised through `owner.adjust` against both the seeded cash account and a newly mapped bank account in isolated runs. Historical `capital.contribute` still exercised | Fresh-device notes and drawings projection are pending |
| Sales returns and historical purchase returns | Exercised | Source-line identity compatibility retained; opening refund creation excluded from initial release |
| Corrections, opening entries | Not established end-to-end | SQL or unit coverage does not establish adapter parity |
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
