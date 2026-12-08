# Phase 4 capture and delivery coverage

December 8, 2026. All rows have **hosted automatic delivery disabled**. Captured
input is durable evidence of local intent; it is not a ready-to-send cloud schema.

| Local surface | Atomic new-operation capture | Delivery requirement |
| --- | --- | --- |
| Owner contribution, withdrawal, accounts and transfers | Shared/direct operation hooks | Seeded ledger/account mapping, funds and reversal parity |
| Invoice, purchase, payments, allocations, expenses | Shared/direct hooks; cash-sale child linked | Mapped document/item/account IDs, exact totals and snapshots |
| Opening balances/stock/settlement, advances, refunds | Shared posting hook | Opening source/reference mapping and capacity comparison |
| Sales/purchase return, stock count/adjustment/transfer | Shared posting hook | Item/warehouse dependency and carrying-cost parity |
| Corrections, journal reversal, period close/reopen | Shared/direct hooks; correction children linked | Pending cloud lifecycle migration, exact source/journal parity |
| Quotations and conversion | Shared hooks; converted invoice is a child | Quote lifecycle/snapshot parity and authoritative mapping |
| CSV customer/supplier/catalog imports | Shared posting hook | Stable generated entity IDs, bounded import adapter |
| Customer/supplier/catalog create/update/archive/restore | Master hooks | Master RPC mappings, versions and pending migration 012 |
| Categories, units, variant creation, document preferences | Generic master hook | Category/unit/variant model and numbering parity |
| Business initialization and settings update | Explicit operation hooks | Cloud creation receipt is separate; reconcile seeded child IDs |
| Existing operation completion without supplied intent | SQLite safety net: requires review | Never deliver missing input |
| Historical completed operations before migration 7 | Preserved; deliberately no synthetic intent | Separate reviewed history migration |
| Local business archive | Existing local mutation; no outbox added here | Retention/device/cloud archive workflow unfinished |
| Attachments add/archive and bytes | Existing local SQLite/file storage; separate transfer store | Automatic metadata/byte queue integration unfinished |
| Display/security/active-business preferences, backup events | Existing local settings | Device-local settings; do not upload credentials or security material |
| Cloud membership/business creation/authentication | Existing controlled identity flows | Remain separate from financial dispatch; Firebase remains sole interactive provider |

Stable `operationId` inputs remain available on the existing posting and many master
entry points. A few UI wrappers generate a fresh ID for each separate call; this
foundation does not prove crash-safe user-intent deduplication before a UI has
retained that ID. Delivery retries always retain the saved ID. Capture includes
requested values and the existing operation result, not a complete normalized
after-image of every inserted child row. Production adapters must supply that
mapping/reconciliation before eligibility can change.

Local reports continue to read local committed financial effects. A rejected cloud
command is retained; its provisional effects are not silently undone. A complete
explicit conflict/reconciliation workflow remains an engineering gap. Reports are
not certified as shared authoritative cloud reports by this change.
