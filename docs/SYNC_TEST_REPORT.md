# Sync acceptance execution report

> December 8 Phase 4 addendum: local persisted outbox/worker tests now execute.
> Their exact scope is recorded in [Phase 4 validation](PHASE4_SYNC_TEST_REPORT.md).
> Hosted/native acceptance below remains unaccepted; historical “outbox not
> implemented” statements are superseded only for the new local foundation.

Record date: 2026-12-04, Phase 3B documentation scope. **PowerSync implementation/connection, all sync acceptance cases, native device verification, migration rehearsal and cloud/sync device recovery are UNEXECUTED / NOT ACCEPTED.** No service or device pass is claimed from research, SQL tests, configuration or local tests.

## Evidence collected in this documentation task

| Check | Observed result | Scope |
| --- | --- | --- |
| Package/config inspection | Expo `~58.1.1`, RN `0.88.1`, Expo SQLite `~58.0.18`; no PowerSync/OP-SQLite dependency or SQLCipher flag in inspected manifest/config | Static evidence only; no dependency/config changes |
| Official documentation | Expo 58; PowerSync RN/Expo, Sync Streams, Supabase Auth/RLS/write path, encryption and OP-SQLite conflicts reviewed | Research; exact combined native compatibility unproven |
| Read-only native prerequisites | Node v26.13.0; JDK/Android executables unavailable on PATH; standard Android SDK/JBR absent; SDK/JDK environment variables unset | Local native run blocked; [details](NATIVE_VERIFICATION.md) |
| Lint | `node node_modules/eslint/bin/eslint.js . --no-cache`: 0 errors, 3 warnings | Whole concurrent working-tree snapshot; generated router declaration and two Puppeteer import warnings |
| Typecheck | `node node_modules/typescript/bin/tsc --noEmit --incremental false`: failed, TS2345 in `src/cloud/CloudAccountScreen.tsx:57`, `/cloud/recovery` absent from generated route union | Concurrent cloud route work outside this docs-only ownership; no runtime/generated-file fix attempted |

Checks above are an observation of a shared working tree during parallel implementation, not final validation of the lead's eventual revision. The lead must rerun lint/typecheck after integration and record final results. No cloud service acceptance is certified by this task; the cloud implementer owns that evidence separately.

## Outstanding executable acceptance

| ID | Contract / scenarios | Execution / acceptance |
| --- | --- | --- |
| S1 | [Streams](SYNC_STREAM_SECURITY.md): two tenants/users, forged parameters, anonymous/expired JWT, key rotation, revocation, logout/cache isolation, retained-byte limits | Unexecuted / not accepted |
| S2 | [Commands](SYNC_COMMAND_PROTOCOL.md): response loss, duplicate/colliding retries, concurrent actors, current roles, exact integer transport, transactional rollback | Unexecuted / not accepted |
| S3 | [Lifecycle](OFFLINE_COMMAND_LIFECYCLE.md): crash at capture/send/commit/receipt/reconciliation boundaries, restart leases, parent dependencies, no dropped commands/double counts | Unexecuted / not accepted; outbox not implemented |
| S4 | [Conflicts](SYNC_CONFLICT_POLICY.md): two-device stock/allocation/return/period/master races and rejected provisional-state reconciliation | Unexecuted / not accepted |
| S5 | [Migration](LOCAL_TO_CLOUD_MIGRATION.md): synthetic source/target identity, counts, integer balances, sequences, archives, attachment bytes, rollback/restart | Unexecuted / not accepted; history importer not implemented here |
| S6 | [Recovery](DEVICE_RECOVERY.md): fresh-device accepted history, unsent-intent loss, response loss, cache corruption, revoked user, backup/native restore | Unexecuted / not accepted |
| N1 | [Native](NATIVE_VERIFICATION.md): Android/iOS binary, adapter coexistence, cipher availability/key behavior, lock, OS backup, encrypted portable restore | Unexecuted / not accepted |

## Gate and recording rules

Before Phase 4A implementation or connection, record actual cloud service acceptance and explicit owner approval for the specific PowerSync environment/scope in the [blocker register](PRODUCTION_RELEASE_BLOCKERS.md). Current authorization does not supply either result. No endpoint was connected, source replication configured, stream deployed, signing credential read or cloud build requested in this documentation task.

Each later result needs tested Git revision and dirty-tree scope, platform/device/binary or service versions, synthetic fixture identity, expected/actual behavior, sanitized logs/invariant differences, failures and reviewer disposition. Partial/SQL-only/Node-only results keep their scope labels. Leave an unexecuted case unaccepted; do not overwrite it with a proposed command or a passing unrelated suite.
