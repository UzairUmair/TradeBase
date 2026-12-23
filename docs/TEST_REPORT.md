# Test report

## Phase 3B application and actual Auth evidence

On 2026-12-04 the integrated application passed **223 tests across 18 suites** in **50.770 seconds**, clean Expo lint, TypeScript checking, and production web export. These include durable business-creation metadata across actual disk SQLite close/reopen, lost responses, account/project isolation, email-code confirmation/recovery guards, and attachment transfer state and the real Auth-client transport binding with controlled network adapters. Adapter tests do not establish hosted service completion. A fresh Chrome read of the exported `/cloud/account` route showed cloud disabled and **zero Supabase/Auth/PostgREST/Storage resource requests**.

The owner authorized two synthetic email aliases and confirmed them through the actual hosted Supabase email flow. Actual HTTP acceptance then passed sign-in, server identity and `email_confirmed_at`, wrong-password rejection, refresh rotation, refreshed identity, logout, and logged-out refresh rejection for both users. Anonymous business SELECT and create-business RPC returned HTTP 401. The expired-link screenshot was separately investigated: a read-only hosted query showed two confirmed users and zero pending users, followed by those successful HTTP sign-ins. No confirmation bypass was used. A genuine signed token was later rejected after actual expiry with HTTP 403; the original 3,600-second Auth lifetime was restored and verified. Password recovery completion remains unaccepted.

The bounded hosted ready run also passed the original financial golden fixture through real RPCs/reports, balanced journals/server reconciliation, atomic rejection, tenant/role and raw-write negatives, lifecycle/period/version/retry checks, and private Storage byte/SHA-256/immutability checks. **The full runner exited 1:** immediate reuse of an authenticated Storage URL with the same JWT still returned HTTP 200 after membership revocation. A fresh unique-query/no-cache download and new signed-URL creation were denied. Issued signed capabilities remained usable until expiry. The strict failure remains visible; full HTTP acceptance and Gate A did not pass. [CLOUD_HTTP_ACCEPTANCE.md](CLOUD_HTTP_ACCEPTANCE.md) records exact results, cleanup and unresolved cases.

Phase 3B SQL, incremental upgrade and concurrency results are maintained in [POSTGRESQL_PHASE3B_ACCEPTANCE.md](POSTGRESQL_PHASE3B_ACCEPTANCE.md). Full gates, scope and owner actions are in the [A–N acceptance report](PHASE3B_ACCEPTANCE.md). PowerSync, migration/replacement-device rehearsal, installed Android/iOS acceptance, and live database/file/recovery encryption are unexecuted.

A further Chrome smoke check served the current production export on a fresh loopback origin, `127.0.0.1:8174`, and opened `/cloud/recovery`. It rendered “Recover cloud password”, the local-PIN explanation and cloud-disabled message, with **zero inputs and zero cloud requests**. An initial check on occupied port 8084 reached an older export and was excluded; the current-export check used the newly started repository server.

## Phase 3A development evidence

The following records the preserved `954a8ad` checkpoint. Its pending-service and lifecycle limitations describe that historical boundary; the Phase 3B section above and linked acceptance records describe the additive implementation.

Cloud work starts from the committed and pushed local acceptance baseline `6320bf3`, reviewed separately in draft PR #1. On 2026-12-04, the combined branch passed **179 tests across 13 suites** in **23.028 seconds**, TypeScript, lint and production web export. The additional 14 tests exercise the optional Auth client's disabled/configuration boundaries, verified sessions, credential handling and logout/refresh races using controlled transport/storage adapters. They do not establish live Supabase Auth success. Browser verification of the disabled account route reported zero Auth/PostgREST requests.

The lead ran `api/scripts/check-cloud.ps1` against checksum-verified native PostgreSQL **17.12**, SCRAM-authenticated and bound only to loopback port 55432. All three cloud migrations and all four SQL suites (`ownership`, `financial`, `storage`, `security-catalog`) passed in **two fresh databases**, `tradebase_test_539ad774053b_1` and `tradebase_test_539ad774053b_2`. These checks exercise actual PostgreSQL client roles, membership RLS, atomic ownership creation and transfer, escalation/inactive/anonymous rejection, private Storage object policies, financial raw-write denial, balanced/immutable journals, rollback, operation retries/collisions, openings, advances, periods and the exact mandatory financial fixture. The independent catalog check verifies scoped-table RLS, controlled-table write grants and hardened definer privileges.

The native harness supplies service-owned `auth` and `storage` interfaces; it does not implement their HTTP services or JWT signature verification. CLI 3.5.0 configuration parsed, but full Supabase startup was blocked by missing Docker/Podman. Live signup, confirmation, refresh rotation, PostgREST and Storage byte transfers remain pending. See [cloud development](CLOUD_DEVELOPMENT.md), [financial contract](CLOUD_FINANCIAL_PARITY.md), [security](CLOUD_SECURITY.md) and [Auth](CLOUD_AUTH.md). No local workspace import or PowerSync runtime is implemented.

After removing redundant nested migration transaction flags, the complete SQL runner passed again without those warnings in fresh databases `tradebase_test_475f7fcf4a1c_1` and `tradebase_test_475f7fcf4a1c_2`. A separate read-only integration security review found no material authorization/RLS/accounting or Auth-race blocker. Its master-lifecycle findings are recorded as explicit limits in the financial contract: archival does not prohibit posting, and catalog kind remains editable. This review is additional inspection evidence, not live-service testing.

The lead independently ran the committed-source concurrency runner `api/scripts/check-cloud-concurrency.ps1` against the second final database. Two independent backends demonstrably overlapped: inventory workers produced one commit and one `P0001: Insufficient stock` rejection; identical-operation workers both succeeded with equal JSON results. SQL verified operation/journal/document counts, rejection rollback, exact stock reconciliation, authenticated actor identity, balanced journals and exactly-once cash. Synthetic fixtures are retained for inspection. This provides native PostgreSQL contention evidence; HTTP retries and full service behavior remain separate.

## Current local evidence

Evidence updated on **2026-12-04** during Phase 2D integration. The current registered database schema is **6**: migration 4 adds enforced accounting periods, migration 5 managed attachments and migration 6 product variant links. An independent full local rerun passed **165 tests across 12 suites** in **22.653 seconds**, along with typecheck and lint. The Phase 2D local software gate passed after the completed browser recovery run and final checks below. Native acceptance and live-storage encryption remain separate release blockers.

- `npm test -- --runInBand`: independent full local rerun passes 165 tests across 12 suites in 22.653 seconds.
- `npm run typecheck`: passes, including a local rerun for this documentation update.
- `npm run lint`: passes, including a local rerun for this documentation update that emitted no diagnostics. The lead's earlier baseline recorded zero errors and three existing localization/fixture warnings.
- `python scripts/check_local_schema.py`: all six checks pass in a local rerun.
- `npm run export:web`: current production export passes, as reported by the lead.
- Expo dependency compatibility check passes; Expo Doctor passes **20/20** checks, as reported by the lead. These are configuration/dependency checks, not native acceptance.

Production service integration runs migrations and real SQL against Node's built-in `node:sqlite` behind an Expo connection adapter. Backup tests adapt binary snapshot transport using real Node SQLite files and durable attachment-file adapters. Encryption tests execute the installed Expo AES wrapper/WebCrypto and independently check the envelope with Node AES-GCM. Security service tests mock SecureStore and biometric APIs. None of these adapters proves native Expo API or hardware behavior.

The Python script concatenates the registered migration SQL into a fresh in-memory CPython SQLite database for each test. Its six tests check integrity/foreign keys, cross-business customer-reference rejection, business-scoped SKU uniqueness, balanced/immutable posted journals, rejection of already-posted journal insertion, and return quantity limits. It does not exercise TypeScript services, the migration runner's upgrade history, browser persistence, attachment storage, portable encryption or native APIs.

Automated coverage includes business isolation, master/variant records, opening balances and upgrade review, opening debt/advance settlement, corrections and retained history, posting/retry/rollback, allocations/refunds, stock/date guards, reports and accounting controls, enforced periods, CSV handling, security service behavior, encrypted archive validation and attachment round trips. Backup coverage includes missing/hash/ownership/format rejection, archived files, failed recovery persistence, staging failure, post-activation failure and rollback preserving live state. Recovery persistence transport in that suite is mocked. These failure-path assertions are distinct from browser observations below.

## Financial service acceptance

The original Phase 2C acceptance fixture is now available in the posting and backup integration suites; the earlier representative-only scenario is no longer the sole evidence. In PKR: contribute 100,000; purchase 100 units at 800; sell 10 at 1,200; receive/allocate 5,000 then 7,000; pay/allocate supplier 20,000; pay expense 1,500; restock 2 returned units and refund 2,400.

Its final asserted values are cash **88,100**, inventory **73,600** / **92 units**, receivable **0**, payable **60,000**, revenue **9,600**, cost of goods sold **6,400**, operating expense **1,500**, profit **1,700**, assets **161,700**, liabilities **60,000** and equity **101,700**. The backup suite compares reports after modification, restore and database close/reopen. This service fixture differs from the Phase 2D browser scenario below.

## Completed browser observations

Earlier evidence from `Phase 2 Browser Verification` established onboarding, catalog/full-load persistence, a stock adjustment, customer CSV validation/import/reload, a completed 174-byte CSV download and a 647,168-byte legacy raw SQLite download. Independent Python inspection of that older download found integrity `ok`, zero foreign-key violations and schema 2. That historical artifact does not describe the current archive format or schema.

The latest production browser run uses **port 8083** and business **Phase2D Restore Acceptance**. The lead observed cash opening **100,000**, inventory opening **10 units at 800**, credit purchase **20 units at 800 = 16,000**, invoice **5 units at 1,200 = 6,000**, allocated receipt **5,000** and rent expense **1,500**. A **747-byte favicon image** was registered as a managed attachment.

Completed encrypted export/restore evidence:

1. An encrypted **750,756-byte** archive was downloaded. A separate **234** expense was posted afterward to distinguish the live workspace from the exported snapshot.
2. A wrong, valid-format recovery key failed authentication. The correct key produced a preview showing **schema 6**, **one business** and **one attachment**.
3. Replacement without typed `RESTORE` was rejected, and the post-export 234 expense remained present.
4. Replacement with typed `RESTORE` completed. A hard navigation/reload showed that the 234 expense was gone and only the **1,500** expense remained.
5. The restored accounting view showed assets **124,500**, liabilities **16,000**, equity **108,500** and accounting delta **0**. The health check passed SQLite integrity and reported **0 foreign-key issues, 0 journal issues, 0 stock issues and 0 additional issues**.
6. The restored managed image opened and downloaded. Its SHA-256 matched the source: `142e8a9b5389f9854c4f595a531efd4d4ed95ac7566094e5395210797f216829`.
7. A single-byte ciphertext tamper was rejected by authentication with the correct recovery key.
8. **Preview latest local recovery snapshot** showed **schema 6**, **one business**, **one attachment** and **758,803 bytes**. Restoring that snapshot with typed `RESTORE` completed. A hard navigation to expenses showed the post-export **234** expense restored alongside rent **1,500**: **two expenses totaling 1,734**. This verifies recovery of the original pre-replacement state through the browser recovery workflow.

This establishes a completed browser encrypted download, wrong-key and tamper rejection, authenticated preview, typed-confirmation guard, workspace replacement, persistence across a hard navigation/reload, byte-preserving attachment recovery and restoration from the latest local recovery snapshot for this scenario. The portable baseline was restored again after the recovery trial, and a fresh health page load again reported all checks passed with zero issues. Automated staging/activation failures and interruption scenarios remain distinct from these completed browser trials.

## Remaining verification boundaries

No installed Android/iOS build or physical-device acceptance run is available. Native SQLite/AES execution, restart/app-kill recovery, airplane-mode execution, file picking/sharing/PDF, SecureStore persistence, biometrics, lifecycle masking/auto-lock and interrupted-restore recovery remain unverified. No Maestro run was performed. SQLCipher is not configured; live SQLite, managed files and automatic local recovery archives remain plaintext. A successful portable encrypted browser backup does not verify native encryption or encryption of live storage. Web build success and a hard reload do not prove offline loading of a cold browser session.

`bed4568` preserves the integrated implementation; the following local acceptance commit records the picker fix, managed-image presentation and this evidence. Cloud work may begin only from that committed local baseline. Local acceptance does not imply native release readiness or cloud authorization/security verification.
# Phase 3C validation entry

See [PHASE3C_ACCEPTANCE.md](PHASE3C_ACCEPTANCE.md) for the current evidence ledger: preserved 223-test baseline, expanded application/gateway/native SQL acceptance, historical upgrade, observed database contention, and actual hosted financial/API checks. Hosted overall acceptance still exits nonzero on the original legacy Storage revocation assertion. New gateway HTTP, actual recovery email and installed native acceptance remain unexecuted. Earlier sections below are historical evidence, not acceptance of those outstanding gates.
