# Production release blockers

## Current Android and hosted acceptance

| User-visible workflow | Reproduction and change | Acceptance |
| --- | --- | --- |
| Sign-in appeared to close the app once | The reported phone and failing binary are unavailable. The coordinator regressions exercise interrupted startup, membership failures, retry, and late logout. | **Blocked** on a physical-device reproduction or genuine provider acceptance. |
| Cold startup after connectivity drops during membership verification | Simulated a restored Firebase session followed by a failed membership request. Startup now offers the same account's valid offline grant and waits for the configured PIN or biometrics before opening SQLite. | **Passed** in the Android coordinator regression. Physical cold-start unlock remains unexercised. |
| Online business opening when secure storage fails | Simulated SecureStore rejecting the offline grant write. The verified online business list now remains available. Offline access depends on a valid saved grant. | **Passed** in the coordinator regression. |
| Uzair Fashion opens after clearing app data | Membership can still be visible without the accounting workspace. The app can restore a matching backup. Cloud history completeness for this business still requires evidence. | **Blocked** on an authoritative source for the financial history. |
| Live Supabase posting and recovery | Chrome showed the production project on the Free plan and only the two existing Firebase bridge migrations in the migration ledger. The empty synthetic business pilot requires the exact approval scope and a verified hosted restore. | **Blocked** on hosted rollout prerequisites. |
| Business logo survives local backup and restore | File-backed backup regression rejects cross-business logo references and oversized encoded dimensions while preserving the current logo. | **Passed** locally. Hosted logo transfer and retrieval remain unexercised. |

## December 10 release engineering update

| Gate | Local evidence | Remaining release acceptance |
| --- | --- | --- |
| Remembered native sign-in | Account-scoped secure receipt, PIN or biometric unlock, and in-place reconnect | Signed-in Android and iOS cold-start, airplane-mode posting, logout and revoked-session tests with synthetic data |
| Native Google | Android package registered in Firebase with SHA-1 and SHA-256 from the internal signer. Android Credential Manager exchanges a Google credential through the existing Firebase identity bridge. | Real Google account selection and sign-in on installed Android, same UUID for existing account, and separate production certificate acceptance |
| Hosted financial sync | SQLite-to-PostgreSQL pilot through migration 044 confirms same device after Firebase session rebind, offline outbox replay, document numbers, and financial parity | Hosted definition reconciliation, backup restore, owner approval of the scoped manifest, and the same scenario on the hosted pilot and installed APK |
| Attachments and fresh-device recovery | Existing local attachment and backup flows remain available | Private attachment delivery and revocation acceptance, verified financial hydration, and number authority for writable recovery |
| Public distribution | Internal Android signer and version code used for local testing | Production signing ownership, signed release artifacts, native permissions review and installed verification, distribution owner approval |

> December 8 Phase 4 update: the user has authorized local foundation engineering.
> A SQLite outbox, bounded worker and durable status are now implemented; see
> [A–O status](PHASE4_COMPLETION_REPORT.md). The older Phase 4A PowerSync owner gate
> below does not block that local work. Hosted activation remains gated, with zero
> eligible businesses. Command mappings, server device authorization, incremental
> downloads and fresh-device hydration remain unfinished engineering.

Status: 2026-12-04, Phase 3B implementation and development acceptance in progress. Production cloud, sync, migration, recovery and native release acceptance remain **NOT ACCEPTED**. See the [A–N report](PHASE3B_ACCEPTANCE.md) for the integrated implementation status. Existing local/SQL checks do not establish actual service or native results.

| Gate | Evidence required to close | Current disposition |
| --- | --- | --- |
| Cloud service acceptance | Real isolated Supabase Auth, PostgREST and private Storage HTTP tests: two users/tenants, confirmation, refresh/rotation, expiry/logout, role changes, RPC rollback/retry, private object bytes and revocation. Record tested revisions and failures. | Open; bounded actual HTTP run failed immediate Storage revocation on a previously used authenticated URL. Actual Auth, financial golden, PostgREST/lifecycle and Storage-byte results are recorded in [HTTP acceptance](CLOUD_HTTP_ACCEPTANCE.md). Recovery delivery/completion, restricted-role surfaces and documented parity gaps also remain blockers. SQL harness results alone are insufficient. |
| Phase 4A owner gate | Cloud service acceptance above **and explicit owner authorization of the specific PowerSync environment and scope**. Identify isolated source, endpoint, deployment owner, synthetic data policy and permitted operations without publishing secrets. | Closed to implementation/connection until both conditions hold. Phase 3B parallel authorization permits these docs and research only. |
| Sync security and correctness | Executed stream isolation/revocation, command replay/conflict/crash, projection reconciliation and two-device offline tests. | Unexecuted, not accepted; [sync report](SYNC_TEST_REPORT.md). |
| Native release and encryption | Actual Android/iOS binaries, toolchain/link compatibility, lock/backup behavior, SQLCipher fail-closed checks and rollback/recovery tests. | Unexecuted, not accepted; [native verification](NATIVE_VERIFICATION.md). |
| Local-to-cloud history migration | Supported-field inventory, synthetic import, exact integer/identity/file reconciliation and injected-failure rollback. | Unimplemented/unexecuted, not accepted; [migration contract](LOCAL_TO_CLOUD_MIGRATION.md). |
| Device recovery | Lost device/key, interrupted upload, revoked user, fresh-device hydration and portable backup restore on native devices. | Cloud/sync recovery unexecuted, not accepted; [recovery contract](DEVICE_RECOVERY.md). |

No gate authorizes provisioning, signing, paid builds, production records, irreversible encryption migration, or production cutover. Those actions need their own authorized scope. No PowerSync dependency, client, connector, deployed stream or connection is introduced by these contracts.

The selected future architecture is a separate PowerSync projection database preserving the existing Expo SQLite engine. Atomic local effect plus command-outbox capture is a **future requirement, not implemented**; see [architecture](POWERSYNC_ARCHITECTURE.md), [protocol](SYNC_COMMAND_PROTOCOL.md), [lifecycle](OFFLINE_COMMAND_LIFECYCLE.md) and [conflicts](SYNC_CONFLICT_POLICY.md). Encrypted portable backups already have an AES-256-GCM implementation; this does not encrypt the live SQLite database or certify native recovery.

Acceptance records must name the revision, environment, synthetic fixture, command/scenario, expected and actual result, sanitized evidence and reviewer. “Documented”, “implemented”, “SQL-tested”, “service-tested”, and “native-tested” are separate claims. Leave failures/open cases visible; never infer a pass from configuration or a proposed procedure.
