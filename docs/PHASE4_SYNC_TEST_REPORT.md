# Phase 4 local validation and performance

December 8, 2026. Branch `feature/sync-foundation` starts from `6dbf4ad`.
Results apply to the Phase 4 source tree and retained tests; hosted financial
delivery is not activated. Publication records identify the reviewed commits.

## Executed checks

| Evidence | Result and limits |
| --- | --- |
| Existing baseline | 463 tests / 37 suites passed after initial capture integration |
| Expanded application regression | **499 tests / 41 suites passed** on the final implementation; no skipped tests |
| File-backed SQLite | 12 outbox cases: atomic rollback/events, restart, original-ID retry/collision, immutable history, interrupted leases, independent worker claims, dependency rejection, account switch/late response, exact compound reconciliation, additive upgrade, payload limits and queue scale |
| Worker/scheduler/status | 8 tests: timeout and stop, late response, integrity/Retry-After, one flight/20-operation bound, coalescing, background pause, retry deadline, exact canonical values and truthful readiness |
| Injected HTTP adapter | 10 tests: receipt-before-retry, missing receipt replay, altered/foreign receipt, 429, captive portal, account mismatch and 401/403 |
| Cloud client boundary | Existing Auth tests plus fixed sync endpoint/allowlist/unsafe-number/stale-account and response-body cancellation checks; mock transport, not live hosted evidence |
| Runtime | 3 tests: launch/idle zero HTTP or writes, connectivity/foreground/status triggers and immediate logout clearing, late summary after account switch |
| Backup | 10 existing/expanded real SQLite backup/rollback/attachment/encrypted archive tests; stale intent, retry/rejection state and confirmation regression refused |
| TypeScript and Expo lint | **Passed** for final implementation |
| Python SQLite schema | 6 checks passed with migration 7 included |
| Production web export | **Passed** with 4,162 modules after final production source changes |
| Browser | Exported loopback build, signed-out `/settings/synchronization` deep link redirects to `/sign-in`; ordinary email/password and Google buttons visible; zero captured console errors. No authenticated sync panel, credentials, email or ledger upload exercised |
| Secret scan | Gitleaks: zero findings across 870 final prospective source files including publication receipt; local environment files, databases and private captures excluded from publication |
| Hosted/Android/iOS | No new execution; not accepted |

Tests use production migrations/repositories/posting/worker/store. Only Expo native
SQLite transport and crypto are adapted to Node built-ins for the persisted
integration cases. Adapter tests inject HTTP/server responses and do not establish
hosted idempotency, billing-device security or real network byte counts.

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
