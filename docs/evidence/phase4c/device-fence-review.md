# Phase 4B migration 018 independent review

## Scope and result

Independent second-party review of the local, undeployed `202612080018_sync_legacy_write_fence.sql`, its 015–017 dependencies, the financial/master/lifecycle/storage entry points it wraps, effective function ACLs, and its native PostgreSQL checks. The review preserved unrelated shared-worktree changes. No hosted database or private financial data was accessed, and no migration was deployed or committed.

The initial review found three actionable gaps. All three were fixed in migration 018 and regression coverage was added to `api/supabase/tests/device-feed.sql`.

## Findings and fixes

### High — membership management bypassed the device fence

The legacy `set_business_member` security-definer RPC mutates `business_members`, which is in the raw sync feed, but does not pass through `require_command_access`. A client could deactivate or change a synced member after enrollment. The legacy ownership transfer RPC also had no explicit device check and could alter ownership-related business state.

Migration 018 now moves both implementations into `app_private`, removes client/service execution from those implementation functions, and exposes authenticated wrappers that lock the business row and call `require_device_scoped_write` before delegating. The original authorization rules remain in the delegated functions. `device-feed.sql` verifies that both calls fail with SQLSTATE `42501` after enrollment and that neither membership nor the primary owner changes.

### Medium — legacy attachment reads were blocked after enrollment

The original migration added a restrictive Storage policy `FOR ALL` whose predicate called the write-fence helper. Restrictive policies also apply to `SELECT`, so a member who could read an existing legacy attachment before enrollment lost that access afterward.

Migration 018 now uses separate restrictive `INSERT`, `UPDATE`, and `DELETE` policies. It leaves the existing `SELECT` policy as the read authority. The device-feed test seeds a legitimate legacy object before enrollment, confirms that it remains readable after enrollment, and confirms the fenced write operations remain unavailable. Storage's separate `tradebase-attachments-gateway` no-client-read policy is unchanged.

### Medium — enrollment could race an already-authorized legacy write

`require_command_access` originally checked `sync_devices` before taking the business lock. A legacy writer could observe no device, then block behind `register_sync_device`'s business lock, and resume after registration committed without checking enrollment again.

The migration now takes the existing active-business lock before the device check. The direct-DML RLS helper also takes a `FOR KEY SHARE` lock on the business row before checking enrollment, serializing its decision with registration's `FOR UPDATE` lock. The device-feed suite exercises legacy denial, direct-write denial, and successful versioned commands with these checks installed. The locking order was reviewed against registration and the financial/master writers, which use the same business row as their serialization point.

## Security and compatibility review

- The wrapped `sync_post_command` implementation remains inaccessible to `anon`, `authenticated`, and `service_role`; only the public wrapper is executable by `authenticated`. Its private context is inserted and deleted within the RPC transaction. The test verifies no context row remains after a successful command, checks helper ACLs, and retains existing failure behavior through the full SQL suite.
- Legacy financial and master RPCs still delegate to their existing engines. Their authorization and device checks serialize on the same business row. The financial regression suites pass after migration 018.
- Lifecycle archive writes still reach the business trigger and are denied for enrolled businesses; the test checks that the legacy archive RPC fails. Archive and restore share the same lifecycle guard. Direct table writes remain fenced by restrictive policies.
- Public ownership and membership APIs retain their original authenticated grant and role checks through the new wrappers. Their previous implementation functions are private and revoked from all client and service roles.
- In the isolated native harness, inspected sync helpers and the pre-fence implementation functions have no `anon` or `service_role` execute grant. The synthetic harness also reports no `service_role` DML grants on the public business-scoped source tables. A hosted Supabase project was not inspected; `service_role` is a trusted `BYPASSRLS` server identity, so any hosted direct-DML grants to it remain outside authenticated-client RLS fencing and must remain restricted to trusted server code.
- Device session validation and Firebase revocation remain owned by migrations 016–017. The existing supported-session suite passes. This review did not exercise hosted Auth cleanup or hosted request behavior.
- Enrollment compatibility remains: pre-enrollment legacy financial and direct customer writes pass in `device-feed.sql`; after enrollment, legacy writes are denied. The existing unmodified financial engine still accepts the versioned sync RPC.

## Verification

Ran `api/scripts/check-sync-production.ps1` using the approved local `phase4b-runtime.json` (`bin`, `passwordFile`, port 55434). The isolated run applied migrations 001–018 and passed:

- Historical ownership, financial, storage, security, lifecycle, master, attachment, reporting, and identity suites.
- `sync-command-receipts.sql`, `device-feed.sql`, and `supported-session-revocation.sql`.
- All existing historical suites again after the Phase 4B migrations.

Runtime evidence: [`phase4c-device-fence-runtime.json`](../phase4c-device-fence-runtime.json). The isolated database was retained by the harness as `tradebase_test_sync_29512150569f` on local port 55434.

## Remaining limits

- No two-connection enrollment-race stress test was run. The race fix is verified by shared-row lock ordering and the installed helper behavior, not by a deterministic concurrent-session test.
- No hosted role grants, PostgREST behavior, Storage HTTP signing/download behavior, Firebase session cleanup, or financial records were inspected. Native PostgreSQL cannot establish those hosted properties.
- Privileged server identities remain trusted. RLS and authenticated RPC fencing do not constrain a hosted server that is intentionally granted direct table writes or executes as a bypass role.
- This review applies only to the local, undeployed migration 018. It does not revise any deployed historical migration.
