# Phase 4 automatic synchronization foundation

December 10, 2026. This foundation is on `feature/sync-foundation`.
Hosted financial delivery remains inactive and Phase 4 acceptance is
incomplete. See [completion matrix](PHASE4_COMPLETION_REPORT.md),
[test evidence](PHASE4_SYNC_TEST_REPORT.md) and the
[hosted pilot record](HOSTED_SYNTHETIC_PILOT.md).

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

The runtime discovers candidates from the active account's local billing
authority and numbering cutover. Migration 043 requires an unexpired server
grant for the exact account, empty-history business, original device and
generation. The first deliverable command is the approved initialization
operation. Ordinary pilot delivery requires confirmed invoice and purchase
ranges on that generation. The worker wakes after local commits, on
reconnection, and when the app returns to the foreground. Existing
businesses without a pilot grant cannot use the new financial RPCs.

Native TradeBase keeps the authenticated workspace open during a temporary
connection failure. The account's verified business list is available for
seven days from the last online check. After a cold offline start, the device
PIN or enabled biometrics unlock that account-scoped SQLite workspace.
Reconnection verifies the same account and memberships before the worker
checks pilot device eligibility. The foreground worker uploads pending
postings from the durable outbox when the server accepts the device.

## Durable local boundary

Additive migrations 7–9 create `sync_outbox`, immutable operation evidence, prepared
request storage, cloud identity mappings, reconciliation records, device authority,
download state and private attachment transfer intents. Installation identity alone
is **not** server-issued billing-device authorization. Outbox identity includes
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

The production adapter calls only the versioned financial command RPC and bounded
receipt lookup. It persists immutable prepared requests and checks the original
operation ID before posting. The successful post response carries the receipt
sealed in the transaction, so the adapter reconciles it immediately. A lost
response resumes with the same operation lookup. Reconciliation compares the
actor, command, payload, operation ID and effects before committing mappings and
confirmation together. The expanded
synthetic acceptance passed 15 operations through file-backed SQLite, the worker and
adapter to isolated PostgreSQL, including response loss after server commit. It
persisted 67 mappings, asserted baseline financial totals and local/PostgreSQL report
parity, and covered duplicate purchase/invoice lines, cash-sale descendants and a
restocked return. Historical customer-refund and purchase-return compatibility also
passes; ordinary refund/purchase-return creation is excluded from the initial release.
Direct journals, balances, stock
tables and complete database uploads are never the transport path.

The device/feed migration adds session-bound device registration, generation,
transfer/release, feed revisions and bounded frozen snapshots. Follow-up migration
018 adds a transaction-scoped context for the versioned command RPC and blocks
legacy financial/master RPCs, business archival, direct authenticated table writes,
and Storage-object writes after a business registers a device. Isolated SQL tests
verify pre-enrollment compatibility, denial after activation/release/transfer, and
versioned command success. The migration 044 pilot requires secure device
possession before a newer attested Firebase bridge session can acquire the same
generation. The local replay fixture verifies that pending postings, original
operation IDs, reserved numbers and confirmed receipts survive the rebind.
Hosted deployment review and installed-device acceptance remain open.

The runtime wakes on launch, account state, foreground, committed operations and attachment intents,
connectivity and explicit status checks. Scheduler tests cover coalescing and retry
deadlines. Since all scopes are gated, the integrated runtime schedules no delivery
retry timer. Native background execution is not installed; foreground/restart
recovery works in the local harness but OS scheduling is unaccepted.

Attachment capture, explicit download enrollment and deliberate retry publish the
existing after-commit event. Rollback discards that event. The same scheduler owns
attachment transfer lifetime; the runtime supplies a disabled policy and denied
transport until gateway and scope acceptance. An accepted transfer pass returns its
next backoff deadline or requests another bounded batch, then becomes idle. Offline,
unmapped and Wi-Fi-blocked work waits for a new event. Foreground/connection loss and
account changes stop the old instance; durable intent remains available to a new one.
Local tests exercise restart, interruption, five-file batch draining and zero idle
polling. Each HTTP request and JSON/byte response-body read is bounded to 25 seconds.
Stop/timeout signals abort and settles even if the transport ignores cancellation;
late response/body completions cannot progress or confirm the abandoned attempt.
No hosted gateway or native background acceptance follows from these tests.

## User-visible and restore boundaries

The ordinary synchronization page and manual actions are hidden. Passive English and
Urdu save status remains, and encrypted recovery stays under Advanced settings.
Messages explicitly state that cloud delivery is disabled and older history has not
been uploaded. No empty queue can claim all data synchronized without accepted scope
and completed initial recovery.
Encrypted portable export remains the existing implementation. The download service
stages server rows and applies only a narrow recovery projection; it never marks a
fresh device writable. Full document, payment/allocation, stock and expense
projection, plus authoritative document sequences, remain incomplete.

Backup preview/restore requires exact preservation of every existing outbox row,
including intent, retry/rejection/uncertainty evidence and confirmed receipts.
Same-installation schema 11 backups can upgrade while retaining issued
numbers and the original pending commands. A fresh installation restoring
an account-bound workspace enters read-only review and cannot inherit
billing authority or reusable ranges. Whole-workspace rollback and
attachment-byte validation remain part of restore.

## Invoice and purchase numbering

Local-only workspaces issue invoice and purchase numbers from SQLite.
Authorized synchronized workspaces use server reservations. Migration 037 adds
a private PostgreSQL reservation primitive. It binds the requested range and the prefix
to a business, active device generation and idempotency ID. Allocations for a
business share a high-water mark because the financial document uniqueness
constraint spans document types. Legacy server allocations continue above
reserved ranges. Ranges from earlier device generations remain reserved.

Migration 038 consumes a reserved number with the server posting and verifies
the exact number in the sealed receipt. The billing command context ties a
cash sale's claim to its invoice child. Failure rolls back both the claim and
financial effects.

Migration 039 adds authenticated versioned endpoints. The app locks invoice and
purchase issuance before a trusted operator approves an empty-history cutover.
The same SQLite transaction claims the next number and posts the financial
document with immutable outbox evidence. Delivery compares the exact claim and
document row in the sealed receipt. The worker checks capacity after delivery,
requesting 64 numbers for a type with at most 15 available. Pending requests
reuse their original IDs. Offline exhaustion preserves posted documents and
leaves the current form open for retry after replenishment.

Historical cutover and writable new-device recovery still need complete
reconciliation. A backup cannot transfer billing authority or reset a known
local cursor. Hosted eligibility and enrollment remain gated.

## Hosted financial pilot acceptance

Reconcile the exact deployed definitions and permissions, verify restoration
of affected resources, and review the versioned posting and device fences
for the selected deployment bundle. A Firebase session renewal can mint
a new Supabase session ID. Verify device possession before rebinding the
active generation across renewal and an offline restart. Activate only
the business, commands and numbers named in the owner's approved pilot
manifest. Record the online and reconnect results and hosted traffic.

## Release acceptance still open

Complete the remaining supported command and master revision coverage.
Preserve historical refund and purchase-return replay while their
ordinary creation workflows stay excluded from the initial release.
Complete financial hydration and document sequence authority before
enabling recovered workspaces to write. Private attachment delivery
depends on acknowledged entity mappings and accepted gateway and
revocation policies. Android and iOS still require installed interruption,
recovery, and encryption evidence.
