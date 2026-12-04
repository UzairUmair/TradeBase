# Sync command protocol contract

Status: 2026-12-04; **future outbox/transport contract, NOT IMPLEMENTED / NOT ACCEPTED**. Existing cloud RPCs are a separate implementation under development; this document does not assert that they already expose every field or response below. [Phase 4A gate](PRODUCTION_RELEASE_BLOCKERS.md) applies.

## Envelope and server boundary

Persist one immutable command envelope before dispatch: protocol version, environment/Auth-subject binding, business UUID, globally generated operation UUID, allowlisted command name, versioned payload, dependencies, optional expected entity versions, and local creation time for diagnostics. Creation time never determines posting order or authorization. Canonical typed payload equality must include every field affecting behavior; a hash may assist lookup but cannot excuse collisions. Tokens and keys never enter payloads/outbox exports/logs.

Map that envelope explicitly to the selected RPC's actual parameters. Financial commands use the controlled `post_command` boundary where supported; business creation uses its distinct user-scoped operation identity and must not be treated as a financial command. New envelope fields need a reviewed adapter/server contract before use. Do not grant raw financial-table writes to accommodate a generic PowerSync CRUD uploader.

Required behavior for shared financial commands:

1. Derive actor from verified Auth, recheck current business membership and command role, validate referenced business scope, payload shape/integer ranges, period/stock/accounting rules and expected versions.
2. Serialize the business/entity invariants needed by that command. Atomically commit effects plus durable operation identity, original payload/command/actor binding and result. Failed validation must leave no journal, allocation, movement, sequence increment or accepted receipt.
3. A retry under the same authorized identity and `(business_id, operation_id)` with identical semantic inputs returns the same accepted result. A different command, payload or incompatible actor binding is a collision, never a new posting. Current authorization must still prevent receipt disclosure after revocation.
4. Return a typed accepted receipt with operation/business identity and stable affected entity IDs. The client durably records the receipt before retiring delivery work. The exact schema must be pinned against actual RPC responses and supported receipt projections.

Money/quantity/rate are exact integer units from [schema mapping](CLOUD_SCHEMA_MAPPING.md). Choose decimal integer strings or verified safe JSON numbers in the implemented transport; reject unsafe decoding and fractional/overflow values. Business dates stay calendar dates. Unsupported protocol/command versions fail visibly without silently rewriting inputs.

## Delivery outcomes

| Outcome | Client obligation |
| --- | --- |
| Accepted or matching duplicate | Persist original result; wait for server receipt/entity reconciliation before claiming fully synced. |
| Timeout/disconnect/unknown response after send | Outcome unknown; retain immutable identity/payload and retry or query its authorized receipt. Never regenerate the operation ID. |
| Expired session | Pause; refresh/re-authenticate as original subject, then retry the same operation. |
| Membership/role revoked | Block delivery and protect retained intent; no fallback identity or bypass key. |
| Validation/conflict/unsupported command | Retain rejected command, structured reason and dependencies for review. A corrected intent gets a new ID linked to the original. |
| Transient service/rate-limit failure | Durable bounded backoff with jitter and retry metadata; resume after restart. |

Do not copy the demo uploader's error-dropping behavior into financial commands. A terminal rejection is a visible retained result, not permission to mark a financial operation successful or erase pending work. Per-row Supabase PostgREST calls are not an atomic financial transaction; use one domain RPC transaction. Local outbox capture and its accounting/provisional effect must share one SQLite transaction; this remains a future change described in [lifecycle](OFFLINE_COMMAND_LIFECYCLE.md).

Acceptance requires response-loss retry, concurrent identical retry, altered-payload collision, foreign actor/business, unsupported versions, stale roles, partial-effect fault injection and restart tests. No sync command-delivery acceptance was executed. See [conflicts](SYNC_CONFLICT_POLICY.md), [stream security](SYNC_STREAM_SECURITY.md), [test report](SYNC_TEST_REPORT.md).

Official reference: [PowerSync Supabase write route and atomic RPC option](https://docs.powersync.com/handling-writes/write-path/supabase-postgrest.md), checked 2026-12-04.
