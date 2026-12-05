# Offline command lifecycle

Status: 2026-12-04; **future single-transaction outbox requirement, NOT IMPLEMENTED / NOT ACCEPTED**. Current local financial operations are not evidence of a durable cloud delivery queue. [Phase 4A gate](PRODUCTION_RELEASE_BLOCKERS.md) applies.

## Durable transitions

| State | Meaning and permitted transition |
| --- | --- |
| Draft | Editable intent; no claim of a queued durable command. |
| Queued | Immutable envelope and local provisional effect committed in one transaction in the existing Expo SQLite DB. Restart must retain both or neither. |
| Sending | Dispatcher holds a recoverable lease; original subject/business and dependencies checked. Process death returns to retryable unknown outcome, not assumed failure. |
| Retry waiting | Transient failure or lost response; same operation ID/payload, durable attempts/next retry. |
| Authentication blocked | Refresh/re-authentication needed; dispatch only as original subject. Revocation remains blocked pending review. |
| Accepted, awaiting projection | Authorized server receipt durably saved; do not repost. Projection/receipt reconciliation still pending. |
| Reconciled | Server outcome observed and pending overlay removed exactly once; retain operation/result audit identity. |
| Rejected / conflict / dependency blocked | Intent/reason retained; dependent commands paused. User review or corrected command required. |
| Cancelled before send | Only when proven never sent; atomically withdraw provisional overlay and retain cancellation history. |

These are proposed application states, not claims about installed PowerSync queue APIs or existing database columns. The future dispatcher may call domain RPCs directly while PowerSync supplies downloads. There is no atomic transaction spanning the existing database and separate projection DB.

Capture must use the existing engine's serialized transaction ownership and foreign-key rules. SDK 58 warns that asynchronous transactions can include unrelated queries, and exclusive transactions use a new connection whose settings differ. Select/test the actual capture helper rather than assuming callback scope or a second connection provides atomicity. No new helper/schema is implemented here.

## Recovery invariants

- A crash before local commit leaves neither effect nor outbox row; a crash after it retains both. Prove with fault injection around each boundary.
- A server commit followed by response loss retries the same ID and records the original result. Saving a receipt is durable before queue retirement; downloading a row alone does not prove this device's command succeeded.
- Projection reconciliation is restart-safe and repeatable by operation/entity identity. Pending and downloaded totals are never double-counted. Empty or partial first sync is not an authoritative zero balance.
- A permanent failure is retained and visible. Do not implement a catch-all “complete queue item” path that discards financial intent. Backoff cannot spin indefinitely without a surfaced blocked state.
- Logout/account switching stops dispatch first and protects original-subject pending records. Clearing a downloaded projection must not erase the sole copy of unsent commands. Restoring a legacy/local backup cannot trigger automatic replay of its completed history.
- Cancellation after a possible send requires authorized receipt resolution first. An accepted financial effect needs a controlled correction, not deletion from a queue.

Acceptance must cover process termination before/after local commit, send, server commit, receipt persistence and reconciliation; restart lease recovery; blocked parent/child; session expiry; revoked membership; two dispatchers; projection reset; outbox-preserving logout; and exact balances after each retry. All are unexecuted. See [protocol](SYNC_COMMAND_PROTOCOL.md), [conflicts](SYNC_CONFLICT_POLICY.md), [device recovery](DEVICE_RECOVERY.md) and [sync report](SYNC_TEST_REPORT.md).
