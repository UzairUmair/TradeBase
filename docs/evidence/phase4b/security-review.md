# Phase 4B independent security review

Independent review of the initial Phase 4B SQL/API paths. No hosted operations were performed. The finding below led to local migration 018; the implementation and regression suite were subsequently tested by the primary session, not by this independent reviewer.

## Findings

### High finding — addressed in local migration 018, hosted rollout pending

**Affected files**

- [`202612080015_sync_command_receipts.sql`](../../../api/supabase/migrations/202612080015_sync_command_receipts.sql:133)
- [`202612080016_sync_device_feed.sql`](../../../api/supabase/migrations/202612080016_sync_device_feed.sql:145)
- [`202612050010_restricted_roles.sql`](../../../api/supabase/migrations/202612050010_restricted_roles.sql:54)
- [`202612040006_master_parity.sql`](../../../api/supabase/migrations/202612040006_master_parity.sql:283)
- [`202612050012_master_parity_completion.sql`](../../../api/supabase/migrations/202612050012_master_parity_completion.sql:43)
- [`client.ts`](../../../src/cloud/client.ts:550)
- [`transport.ts`](../../../src/sync/transport.ts:26)

**Exploit path**

An authenticated member with a valid, non-revoked Supabase session can call the legacy `public.post_command(business_id, operation_id, command, payload)` endpoint directly. Its wrapper checks the existing `trusted_data` capability and serializes on the business row, but does not call `assert_sync_device` or require a device ID/generation. That capability currently includes active `member` roles (`202612050010_restricted_roles.sql:7-21`). The grant to `authenticated` remains in place (`:66-67`).

The same gap applies to legacy master writes: `public.create_master` remains granted to `authenticated` (`202612040006_master_parity.sql:283-304`), and `public.create_master_idempotent` remains granted (`202612050012_master_parity_completion.sql:43-86`). They check membership/capability and command access, but not the current device generation. Existing table write grants and their triggers also need to be included in the full legacy-write inventory; the new migration does not revoke or replace them.

Consequently, before migration 018, a stale client, modified client, or caller using the exposed PostgREST RPC could mutate financial/master records after another device had been activated or the old device released. Those mutations did not have `sync_command_receipts` and were not fenced by device generation. The app's older generic transport still exists (`client.ts`, `transport.ts`), though hosted sync eligibility remains disabled.

**Evidence**

- The new path explicitly checks `app_private.assert_sync_device(b,device,generation)` before executing the accepted command (`202612080015_sync_command_receipts.sql:145-151`).
- The old `post_command` wrapper checks only `role_has_capability` around the delegated operation (`202612050010_restricted_roles.sql:54-65`).
- `sync_post_command` rejects operation IDs already created through the legacy path, which prevents receipt adoption but does not disable that path (`202612080015_sync_command_receipts.sql:158-163`).
- `api/supabase/tests/device-feed.sql:75-77` labels old financial commands as remaining usable and calls `public.post_command` after activating the Phase 4B device. This is direct evidence that activation does not fence the legacy command API. `api/supabase/tests/sync-command-receipts.sql:111-114` also deliberately posts through the legacy API and verifies only that the new RPC will not retroactively adopt it.
- The initial test sources for `create_master`/`create_master_idempotent` preserved their grants; no initial Phase 4B test asserted legacy master writes fail after device activation/release.

**Recommended fix**

Migration 018 adds a transaction-scoped private context around `sync_post_command`, checks that context from the existing command-access guard, adds restrictive direct-DML policies for registered businesses, and fences the business archive trigger and Storage-object writes. It keeps pre-enrollment compatibility. The isolated PostgreSQL runner passed legacy financial/master RPC and direct-table denial after activation, release and transfer; business-archive and Storage-object denial; and versioned command acceptance. The subsequent second-party review and fixes are documented in [device-fence-review.md](../phase4c/device-fence-review.md); the migration is not deployed.

## Reviewed controls and limits

- The new sync read/write functions call the shared session/device checks; those checks bind to the verified JWT session, current business membership, active device ID, and generation (`202612080016_sync_device_feed.sql:92-154`). Snapshot and feed callers use those checks before reading.
- Migration 017 makes `is_signed_in()` consult the durable Firebase revocation fence and wraps the service-only attachment resolver with that check (`202612080017_supported_session_revocation.sql:20-37, 129-136`). Its orchestration fences the canonical identity before attempting global Auth logout and reports Auth cleanup separately (`api/supabase/functions/firebase-session/revocation.ts:39-59`). The auth-session row is not deleted by the migration or orchestration.
- Device fencing is enforced when a request reaches the server. Offline local writes can remain queued on a device, and an already-running server transaction may finish before a concurrent revocation commits. This review found no path in the inspected production worker that changes the queued operation's account scope to another user; the client store and worker check the captured account generation before persisting confirmations (`src/sync/store.ts:9-18`, `src/sync/worker.ts:31-33, 62-69`).
- The raw feed allowlist is explicitly enumerated and excludes `operations`, audit tables, drafts, command receipts/mappings, Auth, and Storage (`202612080016_sync_device_feed.sql:30-49`). Its `trusted_data` authorization is currently granted to all active business roles, consistent with the legacy raw-data policy in `202612050010_restricted_roles.sql:5-26`; this review did not establish a new cross-role disclosure beyond that pre-existing policy.

## Verification evidence reviewed

The initial review inspected `api/supabase/tests/device-feed.sql`, `api/supabase/tests/sync-command-receipts.sql`, `api/supabase/tests/supported-session-revocation.sql`, and the local SQLite download integration test. A later primary-session isolated PostgreSQL run applied migrations 001–018 and passed the updated receipt, device/feed, revocation, historical and post-upgrade suites. No hosted database was changed. Migration 018 is not deployed. The follow-up independent review is retained in [device-fence-review.md](../phase4c/device-fence-review.md).
