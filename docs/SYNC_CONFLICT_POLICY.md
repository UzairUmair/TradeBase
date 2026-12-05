# Sync conflict policy

Status: 2026-12-04; **future contract, NOT IMPLEMENTED / UNEXECUTED / NOT ACCEPTED**. [Phase 4A gate](PRODUCTION_RELEASE_BLOCKERS.md) applies. PowerSync transports projections; business conflict decisions belong to authenticated server commands.

| Conflict | Required decision |
| --- | --- |
| Same operation and identical inputs | Return the original authorized result once; no extra financial effects. |
| Reused operation with changed input/actor | Reject collision and retain evidence. Never overwrite the original receipt. |
| Concurrent stock sale, allocation or return | Serialize/check current server availability/remaining amount; reject the losing command atomically. No timestamp merge of balances. |
| Closed period or corrected/void document | Apply current server rules. Offline timestamp cannot reopen a period or overwrite posted history. Corrections use controlled contra/replacement commands. |
| Concurrent editable master/settings changes | Require an explicit expected-version compare-and-set policy before enabling shared edits. A stale version needs review; current direct master-update capability does not establish version-conflict protection. |
| Archive versus pending reference/edit | Preserve history and pending intent; server lifecycle policy determines acceptance. Never silently revive archived data. |
| Same name/SKU/document number | Identity stays UUID-based; server uniqueness/sequence contract decides. Do not merge entities or renumber historical documents automatically. |
| Membership/role change while offline | Current server authorization wins; retain blocked intent with no identity reassignment. |
| Attachment same path, different hash | Reject overwrite as a content conflict; stage a new explicitly authorized identity. Matching metadata alone does not prove matching bytes. |

No last-write-wins merge for posted documents, journal lines, balances, allocations, stock movements, operation receipts or accounting periods. A rejected local provisional effect cannot remain included as an accepted cloud balance. Preserve the submitted intent, show its failure, and reconcile a provisional overlay with authoritative data without modifying historical accepted journals. Any cancellation/compensation must respect [lifecycle](OFFLINE_COMMAND_LIFECYCLE.md); a sent command with an unknown outcome cannot simply be deleted.

Dependencies wait for accepted stable parent identities. A rejected parent blocks its children; independent operations may proceed only where the implemented ordering policy proves safe. Never reorder financial dependencies using device wall-clock time.

Acceptance: two independently authenticated devices edit the same master and compete for stock, allocation, return allowance and period closure; compare actual server results and both hydrated projections. Inject response loss and stale membership. Assert exact integer balances, no duplicate journals/movements/sequence increments, preserved rejection records and actionable user status. All cases remain unexecuted in [sync report](SYNC_TEST_REPORT.md).

See [protocol](SYNC_COMMAND_PROTOCOL.md) for idempotency/transport and [architecture](POWERSYNC_ARCHITECTURE.md) for authority. Official background: [PowerSync conflict handling](https://docs.powersync.com/handling-writes/handling-update-conflicts.md); backend behavior must be verified for the selected implementation.
