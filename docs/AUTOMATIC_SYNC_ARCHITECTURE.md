# Phase 4 automatic synchronization foundation

December 8, 2026. Implemented local foundation on `feature/sync-foundation`, based
on Phase 3F `6dbf4ad`. **Hosted financial delivery and full Phase 4 acceptance remain
disabled.** This is an executable foundation, not a completed cross-device sync
release. See [completion matrix](PHASE4_COMPLETION_REPORT.md) and
[test evidence](PHASE4_SYNC_TEST_REPORT.md).

## Architecture decision

Use a domain-command outbox in the existing account-scoped Expo SQLite workspace.
Keep the financial engine, its transaction queue, and its accounting/stock
constraints. Firebase remains the interactive identity provider; the existing
canonical UUID and Supabase session bridge remain the authorization boundary.
No new financial database, replication service, paid infrastructure or PowerSync
package is introduced. `expo-network ~58.0.6` was installed using Expo's SDK 58
resolver for actual connectivity events.

The earlier separate PowerSync projection proposal remains a possible future
download implementation, not a selected dependency or service. Its SDK-owned views
cannot safely take ownership of the existing financial tables. The local outbox
would still be necessary even if that projection approach is accepted later.

```mermaid
flowchart LR
  UI[Local business action] --> TX[Existing SQLite transaction]
  TX --> Effects[Financial effects and audit]
  TX --> Intent[Immutable command and result]
  Intent --> Wake[After-commit event]
  Wake --> Worker[Coordinated bounded worker]
  Worker --> Gate[Accepted adapter and device entitlement]
  Gate --> RPC[Controlled Supabase command]
  RPC --> Receipt[Durable authorized operation receipt]
  Receipt --> Compare[Compare IDs and authoritative effects]
  Compare --> Confirm[Durable local confirmation]
```

The gate currently returns **zero eligible businesses**. Neither public environment
flags nor connectivity can bypass this. The running app performs local status
queries without sending financial commands, refreshing tokens for sync, or polling
the cloud. Installing the foundation does not migrate existing history.

## Durable local boundary

Additive migration 7 creates `sync_outbox`, installation identity and a reserved
business-state/cursor table. Installation identity is a local storage identifier;
it is **not** server-issued billing-device authorization. Outbox identity includes
project origin, canonical account UUID, business, original operation UUID, payload
version, exact canonical JSON, SHA-256, parent/predecessor, local result and sequence.
SQLite triggers reject immutable-envelope edits, deletion, result changes and
regression of confirmed evidence. Dependencies must belong to the same business.

`beginOperation` captures intent inside the existing posting transaction;
`completeOperation` seals the result through a SQLite trigger. A capture failure
rolls back the entire posting. A completion safety net records missing input as
`requires_review`; it cannot synthesize a deliverable command. Existing completed
operations are preserved without backfill. Their older retry behavior cannot
establish payload equality retroactively.

New retries compare canonical input and parent identity before returning an old
result. Numbers must be safe integers; financial units retain minor units,
thousandths and basis points. Fields named as credentials are rejected. Local
business/contact information remains private plaintext SQLite data: a SHA-256
digest does not encrypt it.

Cash-sale payments, quote conversion postings, correction journals and retained
advance replacement operations are explicit descendants of one parent command.
They cannot be dispatched independently. Confirmation requires the exact set of
compound descendants reconciled by an accepted adapter.

## Dispatch and recovery behavior

`SyncWorker` shares concurrent calls in one runtime; SQLite claims/leases serialize
independent instances. It selects the earliest unconfirmed parent for each eligible
business. A rejected predecessor blocks later operations in that business while
another business can proceed. This conservative sequence is the implemented
dependency graph; fine-grained dependency extraction is not implemented.

Each pass processes at most 20 operations and 256 KiB of **original payload**.
Canonical RPC wrappers, response bytes, authentication, headers and attachment
traffic are additional and are not covered by that payload budget. Individual
oversize commands require review. Eligibility and each complete attempt are bounded
to 25 seconds, including upload/body/reconciliation; leases last 120 seconds.
Abort races settle even when an injected provider ignores cancellation. A late
response cannot confirm another account's workspace.

Attempts, next retry time, unknown delivery and rejection survive restart. Network,
5xx and 429 outcomes use exponential backoff with jitter (up to five minutes before
Retry-After), honoring a larger valid Retry-After. Permanent validation/integrity
failures require review; authorization failures require reauthorization. There is
no automatic destructive rollback, last-write-wins merge or regenerated UUID.

The allowlisted transport can call only the financial command RPC and a bounded
operation-receipt lookup. An uncertain retry queries its original receipt before
reposting. HTTP success alone is insufficient: actor, command, exact mapped payload
and original ID must match, and the adapter must compare authoritative effects.
No production adapter implements that comparison yet. Direct journals, balances,
stock tables and complete database uploads are never the transport path.

The runtime wakes on launch, account state, foreground, committed operations,
connectivity and explicit status checks. Scheduler tests cover coalescing and retry
deadlines. Since all scopes are gated, the integrated runtime schedules no delivery
retry timer. Native background execution is not installed; foreground/restart
recovery works in the local harness but OS scheduling is unaccepted.

## User-visible and restore boundaries

The header uses SQLite outbox counts scoped to the active business, replacing the
simulated dataset queue. English/Urdu details explicitly state that cloud delivery
is disabled and older history has not been uploaded. No empty queue can claim all
data synchronized without accepted scope and completed initial recovery.
Backup navigation remains available because automatic delivery is not active.
Encrypted portable export remains the existing implementation.

Backup preview/restore requires exact preservation of every existing outbox row,
including intent, retry/rejection/uncertainty evidence and confirmed receipts.
Existing whole-workspace recovery capture, rollback
and attachment-byte validation remain. Current backups still require matching
schema; migrating older backup archives into version 7 is unfinished. Do not use
an older archive as a device-transfer mechanism. Restoring an installation identity
does not grant a new device permission to bill.

## Engineering required before any hosted pilot

1. Implement and audit stable local/cloud ID mappings for seeded masters, document
   children, snapshots, numbering and all supported command variants. Add adapter
   and authoritative financial reconciliation tests.
2. Implement server-enforced single billing-device enrollment, entitlements,
   revocation/transfer and local offline expiry. A client-only gate is insufficient.
3. Implement a monotonic server change feed, bounded incremental client batches,
   tombstones, atomic effect/cursor commits, retention/gap recovery and initial
   snapshot handoff. The reserved cursor column is not this implementation.
4. Implement authorized fresh-device hydration and explicit rejection/correction
   reconciliation without opening an empty writable substitute. Existing
   accountCoordinator already refuses unavailable local history.
5. Connect separate private attachment transfers only after gateway and entity-ID
   mapping acceptance. Current attachment capture/transfer modules are not an
   automatic financial-sync attachment pipeline.
6. Resolve Phase 3F Auth revocation/recovery, hosted migration-history/parity and
   legacy Storage revocation issues, then accept one specific synthetic pilot.
7. Measure real requests/bytes/latency/quotas and execute Android/iOS interruption,
   offline, background, recovery and encryption acceptance. No local mock pass
   substitutes for those results.
