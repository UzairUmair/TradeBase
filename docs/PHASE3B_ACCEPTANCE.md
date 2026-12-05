# Phase 3B acceptance and release gates

Phase 3B remains historical evidence. Continue from the [Phase 3C checkpoint](PHASE3C_ACCEPTANCE.md) for the newer gateway, recovery, role containment, financial/master candidates and validation. Gate A remains open; no PowerSync start boundary has been accepted.

This report separates implemented behavior, PostgreSQL evidence, actual hosted service evidence, and unexecuted work. It does not authorize production deployment or a PowerSync connection.

## A — Repository

Work continues on `feature/cloud-infrastructure` from preserved cloud checkpoint `954a8ad81716b5e3abf4f387c7cb015c74c4224a`, descended from accepted local checkpoint `6320bf3534afe49c02c0d5916a842be90862d56f`. Draft PR [#1](https://github.com/UzairUmair/TradeBase/pull/1) remains open against `feature/tradebase-ui-v1`; draft PR [#2](https://github.com/UzairUmair/TradeBase/pull/2) remains open against `feature/local-functionality`. Both draft states and bases were verified through GitHub's API during this phase. No default-branch push, reset, force-push, merge, or local accounting-engine replacement is part of this work.

The reviewed Phase 3B application/SQL implementation is committed at `525e3a7`. Subsequent acceptance evidence is recorded separately on the same branch. This implementation checkpoint is not an accepted Gate A boundary and must not be used to start Phase 4A.

## B — Environment

The owner explicitly authorized the existing Free-plan **TradeBase** Supabase project, reference `rkwkthhdjbxkmypsvbic`, as disposable development with no real business records. Chrome preflight found PostgreSQL 17.12, no public tables, no Auth users, no Storage buckets/objects, and no migration-history schema. See [development environment](CLOUD_DEVELOPMENT.md) for hosted application status. The test-only native bootstrap was never deployed to Supabase. Docker/Podman remain unavailable; independent SQL acceptance uses isolated native PostgreSQL databases on loopback.

## C — Auth

Both owner-authorized synthetic email aliases completed confirmation. Actual hosted HTTP checks independently established successful password sign-in, server-verified identity with `email_confirmed_at`, wrong-password rejection, refresh-token rotation, logout and rejection of the logged-out refresh token for both users. The owner's expired-link screenshot did not establish a failed account: database counts and subsequent real sign-ins confirmed both accounts. The default link redirect points to `localhost:3000`, where no app server was listening.

The application retains one Auth REST client, native refresh credentials in SecureStore, web sessions in memory, generation/logout guards, and default-disabled configuration. Durable synthetic business-creation operation IDs now survive device metadata reload and preserve account/project/payload scope. Email-code recovery is implemented and tested through controlled transport, but actual recovery completion remains unaccepted: the dashboard requires custom SMTP before the default link-only email template can expose a manual code. A genuine signed 60-second token was rejected after actual expiry with Auth HTTP 403; the original 3,600-second lifetime was restored and verified in Chrome. [HTTP acceptance](CLOUD_HTTP_ACCEPTANCE.md) contains exact live results.

## D — Cloud functionality

Additive migrations introduce archive/restore with expected versions and immutable lifecycle audit records, history-protected catalog semantics, expanded masters, separate financial-account attribution, transfers and reversals, atomic cash sales, inclusive/exclusive pricing, fixed/percentage/document discounts, landed purchase charges, purchase returns, stock adjustment/count/transfer/opening, and controlled financial reports. Private attachment transfers persist explicit synthetic upload/download state, verify bytes and SHA-256 before local activation, and reconcile lost responses. Nothing scans or uploads an existing local workspace. See [command coverage](CLOUD_COMMAND_COVERAGE.md), [master compatibility](CLOUD_MASTER_COMPATIBILITY.md), and [Storage](CLOUD_STORAGE.md) for exact supported fields and remaining gaps.

## E — Security and lifecycle

Current membership precedes retry results; payload-bound committed retries remain available after archival, while new business activity is denied. Tenant references, dated funds, stock, periods, private object paths, immutable financial journals, and server-derived amounts remain database boundaries. Only the existing owner/admin/member roles are enabled; `member` is a trusted financial operator with cost visibility. Manager/salesperson/accountant roles are not assignable. Do not represent that role subset as a completed restricted-salesperson implementation. [Role matrix](CLOUD_ROLE_MATRIX.md) specifies the boundary. An independent security-review subagent was automatically rejected and did not run; it supplies no review evidence.

Actual hosted HTTP checks passed PostgREST revocation, financial authorization, raw-write denial, retry/rollback and lifecycle controls, plus private Storage bytes/hash and immutable-object negatives. **Immediate Storage revocation failed:** the same JWT and previously used authenticated object URL still returned HTTP 200 after membership deactivation, while a fresh unique-query request and new signed-URL creation were denied. The bounded diagnostic reported `cf-cache-status: HIT` on exact-URL downloads, including explicit no-cache headers, fetch `cache: 'no-store'`, and both together; all returned the original bytes despite `cache-control: private, no-cache`. The unique-query request returned HTTP 400 / `DYNAMIC`. No-cache client options are not an accepted fix. The strict assertion remains failed and the full HTTP runner exits nonzero. Already issued signed URLs also retain their capability until expiry. Neither case establishes instant file revocation.

## F — Financial and master parity

The original golden fixture passed through actual hosted financial RPCs and reports: stock 92 units, inventory 73,600, cash 88,100, AR 0, AP 60,000, profit 1,700, assets 161,700 and equity including profit 101,700 in major currency units, with balanced journals and server reconciliation `ok=true`. SQL expansion vectors independently cover pricing, account, stock and supplier-credit totals; their broader HTTP equivalents remain unaccepted. Passing the selected vectors is not full local feature parity. Field and command omissions remain explicit in the coverage documents. There is no tested importer for all 43 local tables and no authority to upload a real workspace.

## G — Sync

PowerSync runtime, publication, streams, connector and outbox integration are inactive. No Phase 4A branch has been created. [Architecture](POWERSYNC_ARCHITECTURE.md), [stream security](SYNC_STREAM_SECURITY.md), [command protocol](SYNC_COMMAND_PROTOCOL.md), and [conflicts](SYNC_CONFLICT_POLICY.md) define future acceptance contracts. The separate projection database is a proposed pilot boundary, not a connected implementation.

## H — Migration and recovery

[Local-to-cloud migration](LOCAL_TO_CLOUD_MIGRATION.md) and [replacement-device recovery](DEVICE_RECOVERY.md) are gated contracts. Neither rehearsal has run. Existing encrypted portable local backups are preserved. Account sign-in does not attach, migrate, upload or replace a local business.

## I — Native

No installed Android/iOS acceptance ran. Read-only investigation found no usable JDK/Android SDK/device tools in this environment. No cloud build, signing access or paid resource was requested. See [native verification](NATIVE_VERIFICATION.md).

## J — Encryption

Portable recovery-key backups retain AES-256-GCM. Live SQLite, managed local attachment files and automatic recovery artifacts have no completed encryption migration. Expo 58 / Expo SQLite / PowerSync / SQLCipher compatibility and native key/recovery behavior are unverified. These remain separate release blockers, regardless of cloud acceptance.

## K — Validation

The preserved baseline passed 179 tests, lint and typecheck. The final integrated application passed **223 tests across 18 suites**, clean lint/typecheck, and production web export. All eight migrations and all nine SQL suites passed twice in fresh databases; the full historical upgrade and both independent-session concurrency runners passed. The exported cloud screen showed cloud disabled and zero cloud requests. See [test report](TEST_REPORT.md) and [PostgreSQL acceptance](POSTGRESQL_PHASE3B_ACCEPTANCE.md) for exact evidence. [HTTP acceptance](CLOUD_HTTP_ACCEPTANCE.md) explicitly distinguishes actual services from controlled adapters and native SQL.

## L — Owner actions

Provide an approved development email delivery/template configuration for manual confirmation/recovery codes, or approve and supply a compatible callback environment. Do not paste SMTP secrets, session tokens or recovery links into public frontend configuration. A specific PowerSync development environment still requires explicit owner authorization after Gate A. Native acceptance needs suitable devices/build environments and a separately reviewed encryption plan.

## M — Blockers

Actual recovery completion, failed immediate Storage revocation, complete restricted-role surfaces, remaining documented parity gaps and broader hosted expansion/concurrency acceptance prevent claiming full Gate A. PowerSync authorization/integration/rehearsals and installed native/encryption acceptance remain independent blockers. No production or pilot readiness should be inferred from passing PostgreSQL suites or selected HTTP vectors.

## N — Separate gates

| Gate | Status | Acceptance boundary |
| --- | --- | --- |
| Local software | Previously passed at `6320bf3` | Existing local tests and browser backup/restore evidence; native release remains separate |
| A — Cloud | Not passed | Actual Auth/PostgREST/Storage and required supported financial/lifecycle/security/parity acceptance |
| B — Synthetic offline sync pilot | Not started | Gate A plus specific owner-authorized PowerSync development; durable atomic command delivery, reconnect reconciliation, migration/recovery rehearsal; one active billing device per business |
| C — Native production | Blocked | Installed Android/iOS verification and live database/file/recovery encryption acceptance |
