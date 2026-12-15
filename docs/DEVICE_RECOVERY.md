# Device recovery acceptance contract

The scoped application transport supports resuming a frozen snapshot using
the same request ID and the last committed SQLite cursor. The existing
download endpoint requires the active, session-bound reader device.
Replacement-device reader enrollment and complete historical projection
still need acceptance before automatic recovery can open a business on a
fresh installation. The current business list offers the account-scoped
portable backup workflow.

Status: 2026-12-04; **cloud/sync recovery UNEXECUTED / NOT ACCEPTED**. No fresh-device hydration, key-loss drill or history migration was performed. Existing portable backup code is separate from native end-to-end recovery acceptance. [Release gates](PRODUCTION_RELEASE_BLOCKERS.md) apply.

| Loss/failure | Required behavior and limitation |
| --- | --- |
| Fresh device, accepted cloud history | Authenticate through actual Auth, verify current membership, establish an isolated cache and wait for required streams/receipt reconciliation before enabling complete financial reports. Cloud data contains accepted server effects only. This path is not implemented/verified here. |
| Lost device with unsent commands | Commands stored only on that device cannot be recreated from server projections. State this limit; do not claim “everything recovered” from a successful login. A future secure pending-command export/import needs explicit identity and deduplication rules. |
| Server committed, client lost response | Resolve/retry original operation under original authorized identity. Reconcile returned receipt; do not create a replacement operation to guess the outcome. |
| Cache corruption/reset | Preserve pending intent and accepted-but-unreconciled receipts first. Rebuild only the correct subject/environment projection. Never clear the existing local workspace as cache repair. |
| Revoked membership or lost account | No local PIN bypass or service key fallback. Server authorization governs remote recovery. Prior downloaded bytes cannot be remotely erased while offline. |
| Lost live-DB SQLCipher key (future) | Fail closed and preserve the encrypted file. Never generate a new key and silently replace an existing database. SecureStore survival across uninstall/reinstall varies; it is not a portable recovery scheme. |
| Portable encrypted backup | Existing `.tbbackup` uses authenticated AES-256-GCM with a separate generated 256-bit recovery key. Possession of both permits opening it; a lost key cannot be recovered by the local PIN/cloud login. |
| Plaintext compatibility backup/local recovery archive | Treat `.tbworkspace`, legacy SQLite exports and the pre-restore recovery archive as sensitive unencrypted data. AES encryption of a shared portable file does not encrypt these artifacts or live SQLite. |

## Recovery acceptance procedure

Use disposable synthetic data and an authorized test device. Preserve the original before destructive restore. Independently test encrypted portable export/import with correct/wrong keys, header/ciphertext/tag tampering, truncation, oversize input and cancellation; invalid files must not replace live data. Verify all businesses, exact accounting/stock balances, archived attachment metadata and actual managed file hashes after restart. Validate schema/accounting integrity after authentication/decryption, and record cleanup/retention of plaintext temporary and pre-restore recovery files.

For future sync recovery, test device loss before send, after server commit and before local receipt, after receipt and before projection reconciliation. Test logout/account switch, revoked membership with a stale token, interrupted cache rebuild and interrupted file download. Recover accepted history without replaying restored local completed operations; retain subject-bound unresolved intent for review. No generic “restore then sync” action is accepted until its replay semantics are proven.

Record platform, OS, binary/SDK/service/schema revisions, fixture/archive hashes, fault point, exact counts/balances/byte hashes and actual result. Never log tokens, recovery keys, PINs or private records. Native acceptance is tracked in [NATIVE_VERIFICATION](NATIVE_VERIFICATION.md); command recovery invariants are in [lifecycle](OFFLINE_COMMAND_LIFECYCLE.md), historical import in [migration](LOCAL_TO_CLOUD_MIGRATION.md), and execution status in [sync report](SYNC_TEST_REPORT.md).
