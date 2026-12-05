# Phase 3C implementation checkpoint and independent gates

Date: December 5, 2026. **Gate A remains open.** This checkpoint records implemented and tested work, not completion of every Phase 3C requirement. Local PostgreSQL, mocked/runtime-handler tests and hosted HTTP evidence are separated below. It does not authorize PowerSync or production deployment.

Continuation after owner authorization: the owner explicitly approved project verification, additive 009–012/function deployment, the exact `http://localhost:8081/cloud/recovery` redirect after port/compatibility verification, and exactly one recovery email to the existing synthetic account. The actual 8081 listener and callback instruction route were verified in the browser with a synthetic code. The Supabase dashboard tab remained unresponsive and its sign-in handoff timed out, so schema/history/redirect verification and deployment remain blocked. No email has been sent and its authorization is unconsumed. Earlier references below to missing email authorization are historical and superseded by this paragraph; inbox participation and actual recovery acceptance remain necessary.

Independent UI work continued: the recovery screen now provides numbered steps, password confirmation, a guarded single-send action, explicit callback return guidance, cancellation handling and clear uncertain-cleanup messaging. Seven new screen behavior tests bring integrated acceptance to **268 tests / 19 suites**; lint, typecheck and web export passed. See [recovery UX evidence](RECOVERY_UX.md). This changes no hosted acceptance result or independent gate.

## A — Repository

Work continues on `feature/cloud-infrastructure` from `f5d78411fd9fdd128448ffb791ecd12e4112384e`. Accepted local `6320bf3`, original cloud `954a8ad`, Phase 3B implementation `525e3a7` and their history remain preserved. Migrations 001–008 were compared byte-for-byte with the checkpoint and are unchanged. New migrations are 009–012. The local accounting engine, UI assets and encrypted portable backup format were not replaced.

The existing draft PR #2 targets `feature/local-functionality`; PR #1 remains stacked against `feature/tradebase-ui-v1`. This phase permits only normal commits/pushes to the cloud feature branch. Implementation commits are reviewable candidates, not accepted Gate A boundaries.

Reviewed application/gateway/recovery implementation is committed at `864cdda`; role containment, financial lifecycle and master completion are committed at `ad90b33`. Hosted QA scripts and this evidence are recorded separately. Final pushed head and draft-PR state are verified in the owner handoff.

## B — Environment

The only hosted target used is the authorized synthetic development project `rkwkthhdjbxkmypsvbic`. Existing confirmed synthetic accounts and the public publishable key were reused for ordinary HTTP acceptance. No real workspace, new project, paid resource, subscription change or privileged frontend credential was introduced. Dashboard browser access remained disconnected after the server restart; no candidate migration or Edge Function was deployed.

Local verification used PostgreSQL 17 with isolated `tradebase_test_*` databases. The bootstrap only supplies native test interfaces and is never a hosted migration. Docker availability is not evidence of Supabase HTTP behavior.

## C — Auth and recovery

One `CloudAuthClient` owns normal sessions, refresh, attachment authorization and recovery. Optional S256 PKCE recovery supports exact allowlisted callbacks and one-time in-memory verifier consumption. Recovery verifies the returned account before password mutation, does not publish or persist a normal session, and attempts bounded local-scope server logout after success, failure or a late canceled exchange. Cleanup status distinguishes confirmed revocation from an uncertain cleanup; already issued JWTs have their own expiry.

Both recovery configuration and manual-code delivery capability remain disabled by default. No recovery email was sent. Real delivery, old/new password behavior, membership preservation and recovery-session cleanup acceptance remain blocked on the owner's explicit email authorization and accessible inbox. See [recovery acceptance](PASSWORD_RECOVERY_ACCEPTANCE.md).

## D — Attachment security

Migration 009 and the Edge handler introduce a server-controlled byte gateway with verified Auth identity, matching live session, current role/membership/lifecycle checks, bounded reads, SHA-256 checks and a second authorization check before response. Fresh server-generated locations use a protected private bucket whose restrictive policies deny ordinary direct reads, signing, listing, update and delete. Client transfers use the gateway without a legacy download fallback and check current local account revision before exposing cached bytes. The platform JWT check stays enabled.

This boundary has local tests only. The old hosted same-URL revocation assertion still fails: HTTP 200 bytes after membership revocation. Fresh identities do not revoke old capabilities or already downloaded copies. No original object was deleted, no signing key was rotated and no CDN purge occurred. Legacy copy/hash verification, cutover and capability disposition remain required. See [gateway contract](PRIVATE_ATTACHMENT_GATEWAY.md) and [revocation policy](STORAGE_REVOCATION_POLICY.md).

## E — Roles

010 adds fail-closed capabilities, restrictive policies, saved-result/RPC/report guards and an explicit sales projection. Later tables and RPCs retain the same capability guards. Trusted `member` semantics remain unchanged. Manager, salesperson and accountant remain unassignable: their complete positive workflows and hosted HTTP activation have not passed. Synthetic privileged insertion in native tests proves containment; it does not establish usable restricted roles. See [role matrix](CLOUD_ROLE_MATRIX.md).

## F — Finance and master parity

011 adds append-only correction records, guarded invoice/purchase cancellation and payment reversal, effective settlement accounting, versioned invoice/purchase drafts and quotations, discard and atomic posting/conversion through the existing `post_command(uuid,uuid,text,jsonb)` boundary. Original journals, allocations and document records remain historical. Unknown historical ordering fails closed. 012 adds payload-bound master creation retries, append-only master audit and guarded financial-account edit/archive/restore with balance/default-reference checks.

This is incomplete parity. Retained-customer-advance cancellation, whole walk-in cash-sale cancellation, generalized numbering preferences, rich quotation status/metadata, automatic party codes, untracked products and complete local master lifecycle/UI integration remain unsupported. See the [parity matrix](CLOUD_PARITY_MATRIX.md), [command coverage](CLOUD_COMMAND_COVERAGE.md) and [master compatibility](CLOUD_MASTER_COMPATIBILITY.md). Unsupported commands remain rejected; these gaps are not permission to activate sync.

## G — Reports and reconciliation

Existing journal-derived reports and original golden constants passed actual hosted HTTP checks against deployed 001–008. 011 locally extends source reconstruction/reconciliation for supported corrections, stock reversals, effective allocations and converted drafts. Original and reversal dates remain visible in journals. New financial lifecycle/report behavior has not been exercised against hosted 011. Reporting and printed-document parity remain bounded by the documented command/master limitations. See [reporting contract](CLOUD_REPORTING.md).

## H — Database deployment and history

Hosted 001–008 were previously applied through SQL Editor; their CLI migration history remains unreconciled. Candidate 009–012 have not been applied to the service. Before linked deployment, verify project, actual schema, source hashes and migration-history entries; never blindly mark unapplied versions as applied or push the native bootstrap. See [deployment evidence and prerequisites](HOSTED_DEVELOPMENT_DEPLOYMENT.md).

The first combined local run caught a missing restrictive policy on 012's new audit table. The policy was added and the complete chain subsequently passed. Independent review also identified dated settlement capacity and saved-currency conversion issues in 011. Both were corrected with regression fixtures and independently re-reviewed: dependent activity cannot predate a relevant payment reversal, and conversion/finalization rejects a saved/current currency mismatch before child posting.

## I — Native acceptance

No signed/installed Android or iOS build was produced or accepted. Real-device secure storage, managed files, lifecycle/background recovery and native recovery callbacks remain unverified. A successful web export or native PostgreSQL run is not installed mobile acceptance. Build/signing authorization remains separate; see [native verification](NATIVE_VERIFICATION.md).

## J — Encryption and device policy

Encrypted portable backups remain preserved. Live SQLite, managed attachment files and automatic device-recovery encryption have not been accepted as encrypted at rest. No irreversible encryption migration was attempted. The future one-active-billing-device policy remains a requirement, not an implemented lease or enforcement claim. Local SQLite remains authoritative; cloud sign-in does not attach or import local businesses.

## K — Validation

Before behavioral changes, the baseline passed **223 tests / 18 suites**. Current integrated application checks passed **261 tests / 18 suites**, lint, TypeScript and production web export. The separate Node gateway handler suite passed **36 tests**. Gateway Deno typecheck/lint passed in the implementation review. Edge code is excluded from Expo's runtime-specific typecheck and lint and checked separately.

After all financial review fixes, lead full-schema native acceptance passed all **13 suites twice** on `tradebase_test_3c_c375825cd813_1` and `_2`. Historical 001–003 through 012 upgrade passed on `tradebase_test_upgrade_dcaa31d68881`, preserving original rows/fields, balances and committed retries. These supersede earlier pre-review passes on `tradebase_test_3c_f6d5d4a7b387_1`, `_2` and `tradebase_test_upgrade_09ea9e6643d5`. The focused financial lifecycle fixture contains **62 assertions**.

Separate native sessions observed actual lock blocking for stock oversell and identical-operation retry, plus business/master archive versus post. Exact counts, balances, rollback and reconciliation passed on the two fresh databases above.

Actual hosted `financial` completed **355 PASS, 0 FAIL, 2 prior passes, 1 limitation; exit 0**. Full `run` completed **253 PASS, 2 FAIL rows, 6 prior passes, 2 limitations; exit 1**. The failure rows are the original reused-URL revocation assertion and aggregate runner failure. Competing ordinary HTTP requests produced expected status/results and exact final operation/journal/stock/cash state; backend lock overlap was not observed through HTTP. Both accounts were logged out, refresh revocation checked and zero saved sessions remained. Gateway HTTP was explicitly blocked without its deployment flag. See [hosted evidence](CLOUD_HTTP_ACCEPTANCE.md).

Two independent read-only reviews ran in this phase. All five actionable findings were corrected and independently re-reviewed as closed: wrapped missing-object handling, cached account checks, temporary recovery-session cleanup, dated reversal capacity and quotation currency. The security reviewer independently ran 36 gateway checks, 88 focused Jest tests, lint and typecheck. The financial reviewer inspected source/regression cases but did not independently execute SQL; lead/implementation-agent SQL results are separate evidence. The earlier Phase 3B independent security-review attempt was automatically rejected with `cyber_policy`; it provides no evidence. Current reviews are internal code review, not an external audit or hosted acceptance.

Final lint and typecheck passed after integration. A secret-pattern scan across 43 changed/new files found no matching private-key, secret-key-value, credential-connection or bearer-JWT patterns; 45 relative documentation links resolved. This bounded scan is supplementary evidence, not a general guarantee that no sensitive information can exist.

## L — Owner actions

Reconnect authenticated dashboard access to the existing authorized project so schema/history comparison and reviewed candidate deployment can proceed. Do not expose server keys or passwords in chat.

For real recovery, explicitly choose the concrete callback/recipient and authorize one email. The reviewed development candidate is `http://localhost:8081/cloud/recovery`, only after verifying the app actually serves that address, with that exact Supabase redirect entry and no wildcard. The owner may instead approve an SMTP provider/sender/template setup before the manual-code path. No email is implied by code review or deployment authorization.

Legacy attachment disposition needs a verified copy inventory, retention decision and reviewed cutover. Any deletion, purge or signing-key rotation requires its own concrete authorization after those prerequisites. Never remove the only verified file copy.

## M — Blockers and unfinished work

Immediate legacy Storage URL revocation remains failed. New gateway/service HTTP, recovery delivery, new hosted schema behavior, usable restricted roles, remaining financial/master/report parity, mobile acceptance and live encryption remain unaccepted. Browser reconnection blocks dashboard deployment; owner email authorization blocks real recovery. Code-level parity gaps are unfinished engineering work, not environmental blockers. No completed local check substitutes for any of these gates.

## N — Independent gates

**Gate A: open, not accepted.** This checkpoint is safe to review and continue; it is not a Phase 4 start boundary. **Gate B / PowerSync: inactive and unauthorized.** No PowerSync runtime, publication, production sync or `feature/offline-cloud-sync` branch was created. A specific development environment requires separate authorization only after Gate A passes. Native release/signing, at-rest encryption migration and production rollout retain their own acceptance and authorization boundaries.
