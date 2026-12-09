# Pre-synchronization readiness — Phase 3F

The later read-only Chrome inspection of the existing Free project
`rkwkthhdjbxkmypsvbic` showed these recorded migrations:

- `20261207150513` Firebase identity bridge.
- `20261207152128` Firebase session revocation.

The public function inventory included the existing financial and Firebase
functions. The versioned sync, receipt, device, feed, snapshot, and private
attachment reservation functions were absent from that inventory. Edge Functions
listed only `firebase-session` version 4. This is dashboard inventory evidence.
Migration history must be reconciled against actual deployed definitions and
privileges before an authorized pilot.
[Migration history](https://supabase.com/dashboard/project/rkwkthhdjbxkmypsvbic/database/migrations) ·
[Database functions](https://supabase.com/dashboard/project/rkwkthhdjbxkmypsvbic/database/functions) ·
[Edge Functions](https://supabase.com/dashboard/project/rkwkthhdjbxkmypsvbic/functions).

> Phase 4 update, December 8: the historical findings below remain Phase 3F
> evidence. An additive local outbox/worker/status foundation is now implemented;
> see [current architecture](AUTOMATIC_SYNC_ARCHITECTURE.md) and
> [A–O report](PHASE4_COMPLETION_REPORT.md). Local implementation is authorized.
> Hosted automatic delivery, the specific pilot and remaining engineering are not
> accepted. Earlier statements that no outbox exists describe the old checkpoint.

December 8, 2026. **NOT READY for synchronization, Gate A or pilot acceptance.**
This phase adds audit/recovery tooling and evidence. It does not implement an
outbox, connect PowerSync, replace SQLite, upload a real business ledger or create
new infrastructure. Existing Firebase/Supabase Free and GitHub arrangements remain.

## Execution boundary

SQLite local services remain the financial write engine. `src/services/index.ts`
still selects `localOnlySyncService`; there is no financial delivery worker or
incremental cursor implementation. `src/services/postingSupport.ts` atomically
records local operation results/audits, but these records do not constitute the
future immutable transport envelope. The cloud `post_command` RPC separately
enforces server-side financial transactions and retry identity. Matching command
names or passing local SQL is not an implemented local-to-cloud adapter.

Use the existing [command protocol](SYNC_COMMAND_PROTOCOL.md),
[offline lifecycle](OFFLINE_COMMAND_LIFECYCLE.md),
[conflict policy](SYNC_CONFLICT_POLICY.md) and
[stream security contract](SYNC_STREAM_SECURITY.md) as requirements. Their
unimplemented/unaccepted status remains in force.

## Command parity audit

Source basis: `src/services/*Service.ts`, `postingSupport.ts`, database migrations,
repositories, cloud migrations/tests, [financial coverage](CLOUD_COMMAND_COVERAGE.md),
[master mapping](CLOUD_MASTER_COMPATIBILITY.md),
[schema mapping](CLOUD_SCHEMA_MAPPING.md), and the live routine inventory.
"Hosted" below means observed definitions for 001–008 + 013–014; "local SQL" means
isolated execution of 001–014. All rows still require a reviewed transport adapter.

| Local capability | Cloud contract / observed scope | Remaining parity or delivery requirement |
| --- | --- | --- |
| Account/business identity and creation | Firebase bridge; stable reservations/mappings; separate user-scoped `create_business` retry | Persist environment/account binding; business creation is not a financial command |
| Master creation/edit/archive/restore | Hosted 006/lifecycle RPCs; local SQL 012 idempotent create receipts/audit/account lifecycle | 012 not hosted; field/default/UUID mapping, versions, code allocation and audit differences |
| Categories, units, settings, variants | Hosted storage/RPC contract, empty tables retained | Local unit/category rules and untracked-product variants differ; reject unsupported inputs |
| Cash/bank/wallet and owner changes | Hosted `setup`, `account_create`, `owner_contribution`, `owner_withdrawal` | Preserve account dimension; account archival needs pending 012; no raw journal uploads |
| Account transfers/reversals | Hosted `account_transfer`, `account_transfer_reverse` | Date/funds/order dependencies and immutable original transfer reference |
| Expense and correction | Hosted expense and narrow `correct`; expanded source corrections in local 011 | Exact source/account mapping; pending 011 and unsupported correction types |
| Invoice/purchase/atomic cash sale | Hosted `invoice`, `purchase`, `cash_sale` with pricing, snapshots and deterministic children | Local-to-cloud UUID/tie-break mapping, walk-in adaptation, taxes/rounding and linked receipts |
| Receipts/supplier payments | Hosted `receipt`, `supplier_payment` | Resolve document and account dependencies; enforce original allocations and safe integers |
| Openings/advance application/refund | Hosted `opening`, `opening_stock`, `opening_settlement`, `advance_application`, `refund` | Different local storage model; opening-source identity and cumulative settlement/capacity |
| Sales/purchase returns | Hosted `sales_return`, `purchase_return` | Original item IDs and snapshots; cumulative rounding, current carrying cost vs original supplier credit |
| Stock adjustment/count/transfer | Hosted `stock_adjust`, `stock_reconcile`, `stock_transfer` | Product/warehouse dependencies; dated/backdated invariants and quantity/value order |
| Period close/reopen | Hosted guarded commands | Rejections block dependent delivery; no timestamp-based replay ordering |
| Cancellation/payment reversal | Expanded local SQL 011, not hosted | Partial/multi-receipt/walk-in/returns/opening/stock correction gaps documented; never invent supported commands |
| Drafts/quotations/finalization | Local SQL 011 commands, not hosted | Due dates, terms, supplier refs, quote status and printed-document parity incomplete; drafts reserve no stock |
| Numbering and historical snapshots | Hosted counters/snapshots; local 011 ordering token | Configurable prefix/width/seed differences; legacy unknown snapshots/order must stay unknown |
| Financial/master/lifecycle audit | Hosted financial/lifecycle; local SQL 012 master audit | No invented historical audit; original actor, before/after values and receipt retention |
| Reports and effective balances | Hosted 008 reports; local 011 correction-aware projections | Include corrections/payment reversals, scope/date filters and exact units; no complete report parity claim |
| Private attachments | Hosted legacy reservation/finalize; local 009 gateway contract | Deploy/accept protected gateway before enabling new flow; bytes and metadata are separate dependencies |
| Backup/restore and device workspace | Local portable backup and identity/isolation policies | No complete cross-service Auth/Storage restore or new-device ledger hydration |

Money uses integer minor units, quantities integer thousandths and rates basis
points. Cloud report numerics often arrive as decimal strings. No fractional or
unsafe-number coercion, automatic conflicting upsert, regenerated operation UUID,
or direct financial-table CRUD is an acceptable adapter.

## Incremental, authorization and recovery gates

| Concern | Current evidence | Required before implementation/acceptance |
| --- | --- | --- |
| Atomic local intent capture | Local operation/audit transaction exists; no outbox found | Commit immutable versioned command, dependencies and provisional effects together in SQLite |
| Durable dispatch outcomes | Cloud receipts exist for financial commands; master receipts only in pending 012 | Accepted/unknown/retry/rejected states, response-loss reconciliation, bounded backoff, restart persistence |
| Incremental read tracking | No app publication tables, slots, subscriptions, cursor or change-log implementation | Reviewed monotonic change/cursor and deletion/tombstone strategy, initial snapshot handoff, gap recovery and retention |
| Financial ordering | Business lock, dated invariants, immutable command IDs | Dependency ordering for masters/documents/allocations, per-business posting serialization; timestamps/UUID sort never substitute |
| Corrections/order tokens | 011 preserves unknown old order; not deployed | Migration acceptance and effective projections; unknown old order must conservatively reject ambiguous reversal |
| Concurrency | Local SQL blocker/waiter/rollback checks; historical API contention outcomes | Transport response-loss/concurrent retry tests; API parallel dispatch does not prove hosted backend lock overlap |
| Identity/account isolation | Canonical Firebase mapping; prior genuine browser account/business isolation | Bind queue/cursor/storage to project, canonical UUID, business and authorized device; no email identity joins |
| Revoked/disabled access | Bridge checks current Firebase provider/token state; raw RLS current membership | Supported API replacement for historical direct session deletion; expiry/current session checks; immediate revoked-read acceptance |
| Restricted roles | Remain disabled; hosted baseline lacks 010 | Prove role-safe stream/RPC/report surfaces before enabling; broad row replication can expose financial data |
| Device authorization | Offline policies have local tests; no physical-device acceptance | Approved-device enrollment/removal, credential storage, restart/offline expiry, logout/revocation and protected retained intent |
| Cross-service restore | 484 application records/fields and FKs restored; sole object backup verified | Supported Auth recreation with stable UUIDs, secret/key custody, portable recovery, actual Storage restoration and device rehydration |
| Schema/history | Function baseline established; two hosted history versions differ from local | Reconcile verified definitions/history, review 009–012 hosted rollout; no blind `db push` |
| Legacy Storage revocation | Existing exact-URL cache regression still fails | Prospective protected identities/gateway accepted on real HTTP; separate legacy retention/copy plan |
| Capacity/retention | Free quotas have room at current tiny footprint; no replication load | Measure WAL/lag/outbox/receipt/change-log growth, attachment ingress/egress and recovery traffic under a representative bounded cohort |
| Monitoring and stop conditions | Audit aggregates, no production sync monitors | Report pending/rejected commands and lag without secrets; stop on drift, integrity error, quota approach or authorization failure |

Supabase RLS is not automatically the security policy of an external replication
service. Review its actual stream rules, credentials and device entitlements before
any connection. Never expose service credentials in the client or use raw
PostgREST writes to bypass the financial command boundary.

## Financial and validation evidence

Fresh December 8 hosted report-only checks on the retained synthetic golden
business passed: stock **92**, inventory **PKR 73,600**, net sales **9,600**, COGS
**6,400**, gross profit **3,200**, expenses **1,500**, net profit **1,700**, cash
**88,100**, assets **161,700**, liabilities **60,000**, equity **101,700**, and zero
trial/balance-sheet difference. Server reconciliation passed; the captured
journal graph also retains AR **0** and AP **60,000**. Foreign and anonymous report
requests were denied. See [fresh hosted receipt](evidence/phase3f/hosted-financial-checks.json).
This run posted no financial command and changed no membership.

Fresh phase baseline: 463 application tests across 37 suites, TypeScript, Expo
lint and production web export passed; all 14 native PostgreSQL suites with
001–014 and the committed-data upgrade runner passed. Bridge/header checks (24),
gateway handler checks (36) and hosted bridge denial/preflight probes (6) passed.
Recovery additionally compared 65 function definitions and every field of 484
records, then verified preservation through local 009–012 upgrade. These are
different evidence classes; none proves native/Google/recovery/sync acceptance.

## Next authorized work and owner dependencies

Continue isolated contract/adaptor design, read-only hosted verification and local
regression/recovery preparation. Resolve supported Auth revocation and recreation,
hosted history/missing migrations, gateway deployment/HTTP acceptance, genuine
Google consent-to-dashboard and native/device/offline acceptance before clearing
their gates. Firebase Console needs an account with project access. Firebase
recovery delivery/reset requires a specifically authorized recipient and inbox;
do not send verification/recovery email merely to close a checklist.

No cleanup approval is requested because the [manifest is empty](SUPABASE_CLEANUP_REPORT.md).
Any future destructive manifest requires its exact review and approval after
recovery prerequisites. PowerSync implementation/connection and real ledger
import remain subject to the separate Phase 4A owner/environment authorization
and cloud service gate in [production blockers](PRODUCTION_RELEASE_BLOCKERS.md).
