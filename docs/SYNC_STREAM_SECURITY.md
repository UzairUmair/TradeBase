# Sync Streams security contract

Status: 2026-12-04; **NOT IMPLEMENTED / UNEXECUTED / NOT ACCEPTED**. No stream configuration is deployed. [Phase 4A gate](PRODUCTION_RELEASE_BLOCKERS.md) applies.

PowerSync downloads are authorized by Sync Streams, independently of Supabase RLS. A replication connection can read data beyond an end user's RLS scope. RLS and controlled RPC checks still govern writes/API reads; passing their SQL tests does not prove stream isolation.

## Required authorization

- Bind identity to the verified Supabase JWT subject via `auth.user_id()`. Validate the environment's issuer, signature/JWKS, audience and expiry; test key rotation. Never use a development token, publishable key, local PIN, supplied actor ID or editable user metadata as user authorization. Anonymous Auth users are denied by TradeBase even though official examples may support anonymous sign-in.
- Select each business through its current active `business_members` row for that subject. Every child projection must inherit the same business restriction. Requested business IDs in subscription/connection parameters can narrow an authorized set only; they cannot grant membership. Signed role claims can also become stale and cannot replace current membership.
- Use explicit table/column allowlists and reviewed stream queries. Deny foreign business rows and parent/child references, including when one actor belongs to both tenants. Preserve archives/history needed for reconciliation; do not expose unrelated membership lists or command payloads containing private data merely to make a client join easier.
- Exclude Auth secrets, service/replication credentials, PIN verifiers, SecureStore contents, portable recovery keys, device preferences and private Storage URLs. Give replication only the reviewed source access; keep its credentials server-side. Do not expose private helper schemas as client data.
- Separate local cache/session identity by environment and Auth subject. Stop dispatch/subscriptions on logout, expired session or account switch; block old queries before opening another user's cache. Preserve pending intent in a protected subject-bound store instead of silently uploading it as the next user. Cleanup must not delete unrelated local-only workspaces.

Membership deactivation must remove future download eligibility after replication catches up and deny command/API requests under current server membership. Offline revocation cannot erase bytes already delivered to a device. Unsubscribe is not secure erasure: current PowerSync docs retain unsubscribed stream data for a TTL (default 24 hours). Require explicit cache-access/cleanup behavior on logout/revocation and measure observed removal latency; never promise immediate offline remote wipe.

## Acceptance cases

| Scenario | Required evidence |
| --- | --- |
| A/B isolated businesses and a shared member | Enumerate downloaded IDs/columns under independent sessions; only current permitted rows appear. |
| Forged business, user, role or connection parameter; absent/invalid/expired token; anonymous Auth | No tenant rows, no metadata enumeration and no accepted commands. |
| Revocation with a still-valid token and active subscription | API/RPC denies immediately under server policy; stream eligibility/removal tested through actual replication; retained offline-byte limit disclosed. |
| Logout/account switch/restart with pending commands | Previous cache inaccessible to new subject; pending commands retained under original subject and never reassigned. |
| Archive, delete/tombstone, joined child, role downgrade, stream overlap | No orphan disclosure or accidental global stream; necessary historical data remains consistent. |
| Private attachment reference | Metadata disclosure restricted; actual private Storage download separately tests authorization and returned bytes. |

Record selected service/SDK/config revisions, fixture users/roles, subscription parameters, expected IDs and sanitized actual IDs. No case has been executed here; record later results in [sync report](SYNC_TEST_REPORT.md). Write rejection behavior is specified in [command protocol](SYNC_COMMAND_PROTOCOL.md).

Sources checked 2026-12-04: [RLS and Sync Streams](https://docs.powersync.com/integrations/supabase/rls-and-sync-streams.md), [parameters](https://docs.powersync.com/sync/streams/parameters.md), [Supabase Auth](https://docs.powersync.com/configuration/auth/supabase-auth.md), [client usage/TTL](https://docs.powersync.com/sync/streams/client-usage.md).
