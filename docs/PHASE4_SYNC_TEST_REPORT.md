# Phase 4 local validation and performance

December 9, 2026. Branch `feature/sync-foundation` starts from `6dbf4ad`.
The historical Phase 4C results below preserve the original test and
network baselines. The current checkpoint records validation through
migration 042, including app-side authoritative numbering, standalone
preference revision checks, and the essential ledger totals before returns.
Hosted financial delivery remains gated. Independent financial and
security reviews are retained under `docs/evidence/phase4b/`.

## December 10 offline reconnect validation

The local pilot through migration 044 used the application worker, an
account-scoped SQLite database, synthetic session attestations and a loopback
PostgreSQL adapter. It enrolled the reviewed device, reserved both numbering
ranges, posted a deposit, then recorded an invoice, purchase, two payments and
an expense offline. After reopening SQLite and rotating the bridged session,
it verified device possession before confirming the original queued operations.
Both document numbers matched PostgreSQL. Stock reconciled at 90 units and
PKR 72,000. Profit reconciled at PKR 2,500. The run used 36 requests, 19,327
request-body bytes and 71,403 response-body bytes.

The isolated SQL suite also verified enrollment and rebind authorization,
preserved receipts and reserved numbers, and rejected wrong scope, stale
session and unauthorized proof attempts. The Firebase bridge's 24 checks
passed. These checks use synthetic data and local transports. Installed
mobile and hosted acceptance are tracked in the release blockers.

## Executed checks

| Evidence | Result and limits |
| --- | --- |
| Existing baseline | 463 tests / 37 suites passed after initial capture integration |
| Expanded application regression | **538 tests / 43 suites passed** after review-correction and targeted fractional-cost/backfill regressions; no skipped tests |
| File-backed SQLite | 12 outbox cases: atomic rollback/events, restart, original-ID retry/collision, immutable history, interrupted leases, independent worker claims, dependency rejection, account switch/late response, exact compound reconciliation, additive upgrade, payload limits and queue scale |
| Worker/scheduler/status | 8 tests: timeout and stop, late response, integrity/Retry-After, one flight/20-operation bound, coalescing, background pause, retry deadline, exact canonical values and truthful readiness |
| Injected HTTP adapter | 10 tests: receipt-before-retry, missing receipt replay, altered/foreign receipt, 429, captive portal, account mismatch and 401/403 |
| Cloud client boundary | Existing Auth tests plus fixed sync endpoint/allowlist/unsafe-number/stale-account and response-body cancellation checks; mock transport, not live hosted evidence |
| Runtime | 4 tests: launch/idle zero HTTP or writes, connectivity/foreground/status triggers and immediate logout clearing, late summary after account switch, attachment-only commit wakeup with zero HTTP/polling |
| Automatic attachments | 15 file-backed SQLite tests: atomic capture/wakeup rollback, restart, byte integrity, lost-response backoff, permission and Wi-Fi/mapping gates, explicit downloads, archive/account/revocation races, two bounded scheduler batches then idle, interruption/resume, abort-ignoring HTTP stop and stalled-body timeout with late-completion rejection. Runtime policy remains disabled |
| Backup | 10 existing/expanded real SQLite backup/rollback/attachment/encrypted archive tests; stale intent, retry/rejection state and confirmation regression refused |
| TypeScript and Expo lint | **Passed** after initial-release scope and attachment scheduler integration |
| Python SQLite schema | 6 checks passed with migrations through 11 included |
| Production web export | **Passed** after initial-release scope and attachment scheduler/timeout changes; build evidence only, no new browser acceptance |
| Isolated PostgreSQL | 14 historical, 3 production receipt/device/feed/revocation and 13 post-upgrade financial/security suites passed on an isolated cluster with migrations through 020. Migrations remain undeployed; hosted schema was not changed |
| Adapter-to-PostgreSQL | Fifteen golden-slice operations confirmed through file-backed SQLite, worker, adapter and PostgreSQL RPCs; after restart, 15 confirmed operations, 67 mappings and one intentionally retained tampered-effect discrepancy. Duplicate purchase, invoice and return lines use distinct IDs; sequential costs for same-catalog purchase return lines, cash-sale compound, restocked sales return, customer refund from returned credit, exact local/PostgreSQL report parity and original-ID lost-response recovery passed |
| Loopback transport | 47 HTTP requests; 27,705 request-body + 4,517 request-header bytes and 221,944 response-body + 8,336 response-header bytes, ~8.0 seconds. Synthetic JWT claims over loopback HTTP; excludes TLS, hosted Auth and mobile conditions |
| Synthetic load | 500 commands across catalog, invoice, payment, expense and capital; 1,500 RPCs in 270.6 seconds; 770,184 request-body + 147,300 request-header bytes, 5,325,276 response-body + 271,500 response-header bytes. Local PostgreSQL/loopback only |
| Browser | Signed-out `/settings/synchronization` deep link redirects to `/sign-in` with no captured console errors. Supabase dashboard required login; no hosted operation occurred |
| Secret scan | Gitleaks 8.30.1 found zero findings in `app/`, `docs/`, `scripts/`, `src/` and `supabase/`. Full working-tree scan reported four public-client-config candidates in ignored `.env.local` and generated `dist/`; values are excluded from this report |
| Hosted/Android/iOS | No new execution; not accepted |

The current run validates local migrations 018–020, including pending-registration
fencing, duplicate-line receipt replay, purchase-return source-line ordering and
conservative historical return-cost backfill. The SQL receipt suite also confirms that
replaying a duplicate-line purchase after a newer purchase preserves the original
receipt and newer catalog price. Tests use production migrations/repositories/posting/worker/store. Only Expo native
SQLite transport and crypto are adapted to Node built-ins for the persisted
integration cases. Earlier adapter unit tests inject HTTP/server responses. The
loopback integration uses native PostgreSQL but does not establish hosted
idempotency or device security. Local migrations 018 and 020 block legacy writes only
after owner-approved enrollment; the SQL tests cover pending registration and the
approved fence. These migrations are not deployed. The independent
financial review's duplicate-line finding is addressed for purchases and invoices by
client line IDs across pricing, storage and receipt mappings. Sales and purchase
return lines now have source-line identities; same-catalog purchase return lines also
retain sequential carrying-cost snapshots. Cash-sale and restocked-return adapter
cases pass. Customer refunds from returned customer credit reconcile with exact
local/PostgreSQL report totals. Refunds sourced from opening balances remain unsupported.

## Measured local queue costs

One Windows Node run, real file-backed SQLite, tiny synthetic commands. Counts
exclude one business initialization envelope; database bytes include its seeded
workspace. Insert durations are incremental: 100, then 900, then 9,000 commands.
No thresholds or percentage-savings claim are inferred from one run.

| Synthetic commands | Incremental capture ms | Summary ms | Total original payload bytes | SQLite allocated bytes |
| ---: | ---: | ---: | ---: | ---: |
| 100 | 64 | 0.31 | 5,303 | 937,984 |
| 1,000 | 566 | 0.99 | 51,203 | 2,080,768 |
| 10,000 | 7,135 | 11.94 | 519,203 | 13,717,504 |

An injected delivery pass processed exactly 20 operations in 533 ms and retained
9,981 pending parents (including initial business setup). **Actual cloud requests:
zero.** These are local processing costs; headers, TLS, Auth, actual server receipts,
attachments, WAL growth/compaction, battery and weak-network latency remain
unmeasured. The partial unconfirmed-head index avoids scanning every queued
candidate's predecessors; it does not imply mobile performance acceptance.

Reproduce with `npm test -- --runInBand src/sync`. Set
`TRADEBASE_SYNC_METRICS_FILE` to an approved local output file to retain sanitized
measurements. No private account or project fixture is needed.

## Unexecuted acceptance

The production adapter, device protocol, monotonic downloads, initial recovery and
conflict reconciliation are unfinished engineering. Hosted revocation/history and
gateway gates additionally remain open. Android/iOS binary linking, native
background behavior, airplane-mode reconnection, physical process kill, device
transfer and live-data encryption remain unverified. Earlier Phase 3F hosted SQL,
Auth and recovery evidence remains separately scoped and unchanged.
