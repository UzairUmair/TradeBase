# Current development checkpoint

## Phase 4 local foundation — December 8, 2026

Current branch: `feature/sync-foundation`, based on Phase 3F `6dbf4ad`. Prior
draft PRs #1–#5 remain preserved. The SQLite outbox, atomic posting/master capture,
bounded worker, controlled transport boundary, event scheduler and durable
English/Urdu status are implemented. All hosted financial sync eligibility is
empty. This is not completed automatic cross-device sync.

Published [draft PR #6](https://github.com/UzairUmair/TradeBase/pull/6), targeting
`feature/supabase-readiness`. Implementation commits: `4a901d5`, `2b0060b`,
`d674446`; reports/evidence: `e627cb6`. See
[publication receipt](evidence/phase4/publication-receipt.json). All six PRs remain
drafts/unmerged; no default branch or hosted definitions were changed.

Read [Phase 4 A–O status](PHASE4_COMPLETION_REPORT.md),
[architecture](AUTOMATIC_SYNC_ARCHITECTURE.md),
[coverage](PHASE4_COMMAND_COVERAGE.md) and
[local test/performance evidence](PHASE4_SYNC_TEST_REPORT.md).
Next engineering: production command/child-ID mapping and reconciliation, server
billing-device enrollment/transfer, monotonic incremental downloads and authorized
fresh-device hydration. Preserve unfinished local/archive/attachment/backup-version
coverage and hosted Auth/history/gateway/native blockers as separate open items.

Final implementation validation: **499 tests / 41 suites**, TypeScript, Expo lint,
production web export, six Python SQLite schema checks and whitespace checks pass.
The browser smoke check verified only signed-out deep-link protection. No hosted,
Android or iOS synchronization acceptance is claimed.

The remaining sections preserve the Phase 3F publication and recovery evidence.

Historical Phase 3F checkpoint, December 8, 2026: `feature/supabase-readiness`, created
from clean authentication checkpoint `447863c`. Preserve stacked draft PRs #1–#4.
No merge, default-branch push, reset, real-ledger upload or destructive cleanup is
authorized. The exact destructive manifest is empty; no deletion approval is needed
or requested for this audit-only result.

## Phase 3F current state

Published [draft PR #5](https://github.com/UzairUmair/TradeBase/pull/5) targets
`feature/account-multi-business`. Tooling commit `4cfb05d` and report/evidence commit
`faa8ef8` are pushed to `origin/feature/supabase-readiness`; this publication receipt
follows separately. PRs #1–#4 remain open drafts/unmerged. The final prospective
source scan includes 844 files and zero Gitleaks findings. No default branch was
changed. See [publication receipt](evidence/phase3f/publication-receipt.json).

Read [resource inventory](SUPABASE_RESOURCE_INVENTORY.md),
[cleanup/recovery report and A–O matrix](SUPABASE_CLEANUP_REPORT.md), and
[pre-sync readiness](PRE_SYNC_READINESS.md). Hosted Chrome inspection found 32
application tables, 65 routines, 207 constraints, 76 indexes, 42 application
triggers, 47 policies, 187 selected table grants and 890 dependency edges. Managed
objects are separately enumerated. All 25 public tables have RLS; the audit found
zero anonymous application-table privileges, direct client financial-write grants,
invalid indexes, unvalidated constraints or aggregate financial/ownership violations.

Retain all seven Auth accounts, four Firebase mappings/reservations, 15 businesses,
17 memberships, historical migrations, the private bucket and sole 68-byte object.
Four businesses have exact regression-fixture provenance; eleven lack equivalent
fixture provenance and remain protected. No safe cleanup candidate was established.
No hosted definitions, application records, memberships or Storage bytes changed.
Ordinary supported-API audit logins/downloads/reports and session logout occurred;
zero emails were sent. No new project, paid feature or billing change occurred.

Exact catalog and all 484 application records across 32 tables were encrypted with
current-user Windows DPAPI outside Git. All 65 routine digests verify against the
server; source comparison allows only reviewed indentation in nine 001 routines
and line endings. Recovery into new local PostgreSQL verified every row/field and
all application FKs. A second local rehearsal applied 009–012 to restored hosted
records and preserved every original field/FK: `tradebase_test_recovery_c0512d0e2171`.
The sole Storage object was downloaded through its API, encrypted and independently
decrypted/hash-checked. These are not full hosted Auth/Storage disaster recovery:
Auth consists only of ID/email stubs, Storage restore is unexecuted, configuration/
secret recreation and portable DPAPI recovery remain unverified. Keep the local
restored plaintext working databases behind the retained cluster's ACL/password.

Private folder: approved `Temp/opencode/phase3f-private`, protected ACL. Scripts
under `scripts/phase3f/` contain no captures. The owned loopback capture sink was
stopped and all five owned Chrome audit tabs closed. Restart only when needed. Capture exact result-cell
`textContent`, never `innerText` (which collapses definition whitespace).

Hosted migrations remain 001–008 + Firebase definitions with only the two
dashboard-generated history records described below. 009–012 and the gateway
remain undeployed. Do not blindly replay history. Historical 014 directly deletes
managed `auth.sessions`; it is now an explicit supported-API compliance blocker.
Preserve 014/tests; replace it in a new reviewed migration plus supported Auth
administrative orchestration before hosted revocation acceptance. No such managed
mutation was invoked during this audit.

Legacy Storage reused-URL revocation still has retained `strictRawFailure=true`;
the fixture/regression was preserved and not rerun through membership mutations.
The prospective protected-object gateway does not revoke previously downloaded
bytes. Restricted roles and PowerSync remain inactive. No sync implementation,
Gate A, native acceptance or pilot acceptance is claimed.

Fresh Phase 3F baseline checks: 463 tests/37 suites, TypeScript, Expo lint, web
export, all 14 native SQL suites (`tradebase_test_firebase_ce07459a3a35`), upgrade
runner, bridge/header checks and 36 gateway handler checks passed. Six fresh hosted
bridge denial/preflight checks passed. Fresh hosted golden report checks passed
exact financial constants, server reconciliation and account/anonymous denial;
see `docs/evidence/phase3f/hosted-financial-checks.json`. No financial command was
posted for that run. Native/Google/recovery acceptance remains open. Firebase
Console still denies current Google-account project access; recovery needs a
specifically authorized recipient/inbox before any email request.

Supabase usage shows Free, no exceeded quotas: dashboard 28.68 MB versus SQL
14,644,915 bytes (different scope/timing), application relations 1,835,008 bytes.
No exact duplicate indexes; 28 strict FK-index diagnostics need measured plans.
Zero disk released and zero cost savings claimed. Next work is supported Auth
recovery/revocation, reviewed history/gateway rollout, parity/transport contract
closure and genuine Google/native/device evidence within their existing gates.

## Phase 3E retained implementation and acceptance

Firebase is now the sole active interactive provider. Missing config fails closed.
Ordinary signup/login/restoration accepts unverified email, sends no automatic
verification email and never presents verification/manual-link/callback-paste gates.
The real verification flag is preserved. Protected legacy linking requires verified
email and recent proof of both identities; no email-based ownership lookup exists.
Supabase remains the UUID/RLS financial backend, SQLite holds local workspaces, and
PowerSync remains inactive. Cloud metadata does not hydrate historical financial
data on a new device.

The connected Chrome Supabase dashboard was used to deploy the reviewed
`firebase-session` update to existing Free project `rkwkthhdjbxkmypsvbic`. Bundle
SHA-256: `6f990b438d1d51ed5babb4c5f3adad72da1e8b16fd44c24b3c7bdfec7c60d61e`.
Firebase project stays `tradebase-5a52c`; no paid resources were enabled.
Hosted catalog markers show Firebase identity/revocation functions and a migration
history schema; gateway/009–012 markers remain absent and zero public tables lack
RLS. Do not blindly replay migration history or claim gateway deployment.
The live history has exactly `20261207150513 firebase_identity_bridge` and
`20261207152128 firebase_session_revocation`; reconcile these dashboard-generated
versions with local `202612070013`/`202612070014` before a CLI push.

Actual live evidence: fresh unverified Firebase signup and password login → stable
canonical UUID → My Businesses → durable cloud business → rendered local dashboard
→ PKR 15 SQLite expense. Also passed reload restoration, second business isolation,
switch-back expense persistence, logout and signed-out deep links. An independent
Firebase account receives a different UUID, sees none of the first account's
businesses through hosted RLS and cannot open its SQLite workspace. Twelve final
browser checks passed with zero JavaScript errors and zero email requests. See
`docs/evidence/phase3e/verification-free/signup-report.json` and `live-report.json`.

Email incident: the first live run reached a stale Metro bundle and made one
unintended verification-email request to a synthetic address. It remains recorded
in `stale-server-report.json`. Metro was stopped and replaced with the current
export. The live runner now aborts all email-action requests; all corrected-build
runs made zero requests. Firebase recovery still needs a specifically authorized
recipient and inbox workflow; do not send test emails to resolve that gate.

Validation: 463 application tests / 37 suites; TypeScript; Expo lint; production web
export; 24 bridge/header checks; 36 gateway handler checks; six hosted bridge
negative/preflight checks; six synthetic Google browser checks with the real return
iframe. All pass. All 14 SQL suites with migrations 001–014 passed in isolated retained
database `tradebase_test_firebase_482872fd307d`; the retained local cluster restarted
on port 5432 (its former launch used 55441).

The production SQLite golden fixture passes reopen/account isolation and exact PKR
balances: stock 92, inventory 73,600, net sales 9,600, COGS 6,400, gross profit 3,200,
expenses 1,500, net profit 1,700, cash 88,100, receivables 0, payables 60,000, assets
161,700, liabilities 60,000 and equity 101,700. Browser expense acceptance is separate
and must not be described as the complete golden fixture's UI acceptance.

Preview: `http://localhost:8081` serves the current production export. Restart with
`npm run export:web`, then `node scripts/serve-web.mjs 8081` after stopping only the
existing TradeBase listener. Development: `npm start -- --port 8081`; omit `CI=1`
when editing because Metro otherwise disables reloads. Auth documents permit the
Firebase popup/iframe; full navigation to isolated `/businesses` precedes SQLite.
Ignored `.env.local` contains public config only; private fixtures stay in the
approved `Temp/opencode` directory outside Git.

Remaining gates: actual Google selection/consent-to-dashboard; specifically
authorized Firebase recovery delivery/reset; native Google/platform/device/offline
acceptance; hosted 009–012/history/gateway reconciliation and HTTP acceptance.
Native offline policy has unit/service coverage but no device proof. Encrypted
backup and protected legacy workspace policies retain their existing limitations.
No real financial history upload, billing change, signing-key rotation, database
replacement, restricted-role activation or native release was performed.

Published implementation commit `b0b4934` to `origin/feature/account-multi-business`.
Separate authentication [draft PR #4](https://github.com/UzairUmair/TradeBase/pull/4)
targets `feature/beginner-ux-v2`. Existing PRs #1/#2/#3 remain open drafts and unmerged.
The PR describes the current behavior, live versus synthetic evidence, outstanding
release gates, hosted migration history and stale-server email incident. This
checkpoint/publication receipt follows in a separate documentation commit.
Full prospective tracked-file Gitleaks 8.30.1 scan passed with zero leaks; only the
two exact deliberately unsigned role-test JWT fixture lines have inline allowances.
The post-review client test rerun passed 77 tests, plus TypeScript, lint and whitespace
checks. See `docs/PHASE3E_DELIVERY_STATUS.md` for the A–M delivery matrix and
`docs/evidence/phase3e/verification-free/validation-receipt.json` for check counts.
