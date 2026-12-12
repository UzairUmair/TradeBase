# Phase 4 A–O completion report

The [current checkpoint](CURRENT_CHECKPOINT.md) records the published
financial-account baseline and subsequent stock and opening-entry validation.
The original Phase 4 evidence below provides the historical comparison.
Hosted delivery remains disabled.

## December 10 pilot and recovery evidence

Migration 043 and the app scheduler enforce scoped pilot enrollment, exact
initialization, and confirmed invoice and purchase numbering authority before
normal delivery. Isolated PostgreSQL verified the grant, denied unapproved
access and excluded commands, detected an intervening legacy write, and denied
delivery after revocation. The app tests verified reconnect wakeups and
same-device backup compatibility. A fresh installation restoring an
account-bound backup enters review with writes blocked.

| Acceptance area | Current evidence |
| --- | --- |
| Local financial posting and replay | Locally verified in seven file-backed SQLite/PostgreSQL scenarios through 042 and one gated app worker scenario through 043. The 043 run matched both reserved numbers and essential financial totals after reopening SQLite |
| Hosted migration inventory | Hosted read-only catalog evidence in the [pilot record](HOSTED_SYNTHETIC_PILOT.md). Exact definition reconciliation and a verified restore are pending |
| Live online and reconnect delivery | Blocked on scoped activation authorization and verified session rotation. No hosted financial transaction was attempted |
| Incremental application and full writable recovery | Incomplete. Staging and partial read-only recovery are locally verified |
| Replacement device and private attachments | Incomplete. Neither is in the initial pilot |
| Remaining master revisions | Incomplete. Strict protection covers standalone document preferences |
| Android build and offline launch | Native-emulator smoke verified on Android 36, including an offline return to the sign-in screen after force-stop and guest reboot. The [native record](NATIVE_VERIFICATION.md) identifies the internal, debug-signed APK and build command |
| Firebase restart and full native acceptance | Incomplete. The existing billing binding needs verified possession across session rotation. Signed-in workflows, physical-device tests, iOS verification and live-storage encryption remain open |
| Local validation | 581 Jest tests in 49 suites, 40 SQL suites, eight file-backed integration scenarios across the two migration boundaries, six SQLite checks, typecheck, Expo lint and web export passed |

| Area | Implemented result | Remaining work / evidence |
| --- | --- | --- |
| A — Preservation | Feature branch from Phase 3F `6dbf4ad`; prior migrations and drafts retained | Publication receipt records final branch/PR |
| B — Architecture | Existing financial SQLite + immutable domain-command outbox; no PowerSync service | Production adapter is implemented for a bounded slice; hosted use remains gated |
| C — Local atomic durability | Migrations 7–9; posting-time row evidence and prepared requests; stable mappings and reconciliation issues | Historical operations remain without invented evidence; backup upgrade/version coverage |
| D — Identity and isolation | Project/account/business/generation binding, late-response denial, no email-based identity | Physical offline/revocation acceptance remains open |
| E — Command capture | Financial/master hooks, compound children, canonical input, immutable posting-time evidence | Full command/edge matrix remains unsupported outside the adapter slice |
| F — Worker | Single flight, SQLite leases, 20 operations/256 KiB payload bound, timeout/cancel, durable attempts | Hosted runtime eligibility intentionally empty; no native background task |
| G — Delivery and acknowledgment | Versioned command and receipt RPCs with exact effect comparison. The migration 024 fixture confirmed 19 operations and retained 76 mappings. Separate inventory and opening fixtures passed through 027 | Remaining command coverage and hosted traffic evidence are open. Ordinary refund and purchase-return creation are excluded |
| H — Dependencies/conflicts | Conservative per-business sequence, child coverage, durable discrepancy records | Full correction/reconciliation UI and cross-device conflict workflow unfinished |
| I — Billing device | Server registration, one active generation, transfer and release/feed routines; locally reviewed migrations 018 and 020 fence legacy writes only after owner-approved enrollment; isolated pre-enrollment/legacy-denial/versioned-write tests pass | Migrations are not deployed; device proof, offline expiry, native acceptance and hosted authorization remain open |
| J — Incremental downloads | Commit-ordered revisions, materialized bounded snapshots, scope/cursor validation and atomic shadow staging | Shadow rows do not hydrate the full local financial engine or confer write authority |
| K — Recovery | Strict staged snapshot and narrow master/capital projection; recovery always remains read-only | Invoices, purchases, items, payments, allocations, stock, expenses, document sequence authority and ready state unfinished |
| L — Attachments | Durable intent and after-commit wakeups; existing runtime scheduler owns a disabled attachment worker; accepted local policies test bounded batches, retry deadlines, idle, interruption and HTTP/body timeout/cancel | Accepted entity mapping/gateway policy and hosted/native traffic remain open |
| M — UX/localization | Passive save status; no ordinary synchronization page or manual sync action; encrypted recovery under Advanced | Authenticated UI and native device acceptance open; hosted delivery messaging remains explicit |
| N — Validation/performance | 556 Jest tests across 46 suites, TypeScript, lint, web export and 30 isolated PostgreSQL suites through migration 028. The earlier optimized 500-command run used 1,000 loopback RPCs | Hosted and installed-device acceptance are open |
| O — Delivery/gates | Existing feature branch and draft PR #6 | Hosted history reconciliation, security acceptance and specific pilot approval remain open |

## Eight acceptance gates

| Gate | Status | Remaining proof |
| --- | --- | --- |
| 1. Preserve current SQLite/outbox history | Partial | Historical upgrade and backup archive version matrix |
| 2. Atomic local intent and evidence | Implemented for new captured operations | Full service/child coverage audit |
| 3. Authoritative first financial slice | Native PostgreSQL + file-backed SQLite harness passed 15 golden operations; duplicate purchase/invoice/return lines, cash-sale compound, restocked sales return, historical refund, response-loss recovery, tamper discrepancy and exact report parity included | Broader supported-command coverage remains open; excluded creation workflows are compatibility-only |
| 4. Single writable billing device | Migrations 018 and 020 plus isolated SQL checks allow pre-approval legacy compatibility, then block legacy financial/master RPC and direct-table writes after owner approval while versioned commands pass | Hosted rollout, device possession proof, local/offline authority and native device transfer remain open |
| 5. Incremental download ordering | Feed and frozen snapshot SQL plus staged SQLite tests pass | Authenticated runtime cursor/apply and complete feed semantics |
| 6. Fresh-device financial recovery | Blocked/read-only | Project full document/payment/stock history and sequences; prove totals and open only after reconciliation |
| 7. Private attachments | Intent/transfer modules, disabled scheduler integration, after-commit wakeups and local byte-integrity/batch/backoff/HTTP-cancel tests pass | Authorized entity mappings, real traffic and hosted gateway/native acceptance |
| 8. Hosted synthetic pilot | **Not eligible** | Security review clearance, hosted migration reconciliation, pilot identifier and explicit pilot approval |

Unsupported scope includes all command families the production adapter rejects,
full document discount/shipping/charge and custom-ledger parity, full financial
recovery, document sequence authority, device
possession proof, native background scheduling, and hosted authentication, TLS,
quotas or bandwidth. No unsupported operation is discarded or acknowledged.

Next owners/tasks: synchronization/server owner retains migrations 018–020 locally until
an explicitly accepted hosted rollout; financial owner defines stable per-line
identity across local evidence, server pricing/storage and receipt mappings, then
completes supported-command coverage while preserving historical return/refund compatibility;
recovery owner adds document sequences and full financial projections with a fresh
SQLite database; attachment owner supplies accepted mappings and gateway policy to
the existing scheduler; release owner reconciles hosted migration history and records an
explicit synthetic pilot scope only after the security gate is cleared.

The independent migration-018 review and fixes are documented in
[device-fence-review.md](evidence/phase4c/device-fence-review.md). Its isolated SQL
suite, historical/post-upgrade suites, lint and typecheck passed. The migrations remain
undeployed. The Phase 3F hosted blockers also remain: supported replacement for historical 014
managed-session deletion, stable Auth recovery/key custody, migration-history
reconciliation and pending 009–012 rollout, private gateway acceptance, legacy
Storage reused-URL revocation failure and genuine Firebase Google/recovery/native
evidence. These do not excuse unfinished local engineering and were not used to
mark it complete. No destructive resource manifest has been added.

See [architecture](AUTOMATIC_SYNC_ARCHITECTURE.md),
[command coverage](PHASE4_COMMAND_COVERAGE.md),
[test report](PHASE4_SYNC_TEST_REPORT.md) and
[retained Phase 3F readiness](PRE_SYNC_READINESS.md).

## December 9 initial-release, scheduler and review-correction validation

The current application regression passes **538 tests / 43 suites**, TypeScript,
Expo lint and production web export. New evidence covers compatible entry consolidation, fixed-discount review,
sales-return balance/customer-credit outcomes, restart parity, attachment after-commit
wakeups and rollback silence, durable retry delay, bounded batch continuation and
interruption/resume and bounded HTTP/body cancellation despite abort-ignoring
transports. Review-correction tests cover pending device registration, approved-write
fencing, immutable duplicate-purchase receipt replay, fractional invoice cost ordering
and conservative historical purchase-return cost backfill. All 30 isolated PostgreSQL
historical/production/post-upgrade suites pass through migration 020. The automatic
runtime's financial eligibility and attachment policy remain disabled; hosted changes
remain unauthorized.

## Earlier Phase 4C local validation

`npm test -- --runInBand`: **526 passed, 43 suites**, no skipped tests. The separate
isolated PostgreSQL adapter harness passed 13 confirmations, 59 mappings and one
retained integrity discrepancy after restart; it asserted duplicate-line identity,
first-slice totals, cash-sale compound and a restocked return. The baseline golden totals were cash
8,810,000; revenue 960,000; expenses 790,000; profit 170,000; assets 16,170,000;
liabilities 6,000,000; equity 10,170,000; inventory 7,360,000; and balanced debits
and credits of 23,510,000. The cash-sale follow-up report also matched local and
PostgreSQL summaries.
TypeScript, Expo lint and `git diff --check` passed in this run. The isolated native
PostgreSQL runner passed its historical, production and post-upgrade suites with
migrations 015–019. Migration 018 checks legacy writes after initial
activation, release and transfer, including financial/master RPCs, direct table DML,
business archive and Storage-object insertion; the versioned command path remains
usable. Migration 019's duplicate-line receipt path passed through the adapter harness;
both migrations remain undeployed. The earlier separate load confirmed 500 commands
in 1,500 RPCs over about 270.6 seconds. Load-body traffic was 770,184
request bytes and 5,325,276 response bytes; including headers it was 917,484 request
bytes and 5,596,776 response bytes. Across the full harness, 513 operations were
confirmed, 1 tampered-effect discrepancy remained under review, and 1,557 mappings
persisted after restart. The server received 513 receipts, with 205 documents, 103
payments and 409 journals.
The baseline and cash-sale financial reports matched local to PostgreSQL. In the
latest 41-request golden slice, request-body bytes were 24,313, request-header bytes
3,927, response-body bytes 186,612, and response-header bytes 7,248, over about 12.8
seconds. The server received synthetic JWT claims over loopback HTTP; these are not TLS or hosted
traffic measurements. See [financial review](evidence/phase4b/financial-review.md)
and [security review](evidence/phase4b/security-review.md); the legacy write bypass
is blocked by local migrations 018 and 020 and tested in isolation. Migrations 018,
019 and 020 have not been deployed to the hosted project. The newer review-correction run is
summarized in [local validation evidence](evidence/phase4c/review-corrections-validation.json).
The signed-out browser route returned to `/sign-in` with no console errors. The
Supabase dashboard requested login; no hosted action was performed. Android/iOS and
authenticated browser/device acceptance remain unexecuted.

The earlier 10,000-command measurement used synthetic local records and injected
delivery. The 500-command run used local PostgreSQL and loopback HTTP only. No TLS,
hosted bandwidth, mobile performance or hosted quota claim is made.

Published [draft PR #6](https://github.com/UzairUmair/TradeBase/pull/6), stacked on
`feature/supabase-readiness`. Local implementation commits are `4a901d5`, `2b0060b`
and `d674446`; report/evidence commit is `e627cb6`. All prior drafts remain open and
unmerged. Gitleaks 8.30.1 found zero findings in `app/`, `docs/`, `scripts/`, `src/`
and `supabase/`. A full working-tree scan reported four candidates in ignored
`.env.local` and generated `dist/`, which contain public client configuration; those
values are excluded from this report. See
[publication record](evidence/phase4/publication-receipt.json).
