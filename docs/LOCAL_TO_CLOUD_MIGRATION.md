# Local-to-cloud migration acceptance contract

Status: 2026-12-04; **no history importer implemented here; no migration rehearsal or real-data migration executed; NOT ACCEPTED**. Cloud RPCs and a sync projection are not history import APIs. [Phase 4A](PRODUCTION_RELEASE_BLOCKERS.md) separately gates PowerSync work; real-data cutover needs its own explicit authorization.

The detailed source inventory is [CLOUD_SCHEMA_MAPPING](CLOUD_SCHEMA_MAPPING.md). Its Phase 3A observed cloud subset is time-specific: reconcile it against the final parallel cloud migrations and [financial parity](CLOUD_FINANCIAL_PARITY.md) before selecting a supported import subset. New tables alone do not close field/workflow gaps.

## Preconditions and immutable source

Pin source schema, target migration revision, importer version, authorized target business/owner, fixture version and complete supported-field matrix. Preserve an independently recoverable workspace archive; export passwords/recovery keys separately. Capture a consistent snapshot without mutating the live source. Hash the archive, database and each managed attachment. Record counts, identity/reference mappings, historical sequences and baseline balances. Never infer cloud ownership from a local PIN/profile.

No automatic upload on sign-in, business creation, backup restore or first sync. A local-only business stays local until an explicit reviewed linking/import workflow is accepted. Reject unsupported records before target financial writes; a successful subset cannot be labeled complete workspace migration.

## Synthetic rehearsal acceptance

| Area | Required evidence |
| --- | --- |
| Identity and provenance | Preserve UUIDs where authorized, otherwise durable explicit maps for every FK/polymorphic reference. Map non-UUID local operation IDs without replaying completed commands. Preserve original actor provenance without inventing Auth authors. |
| Financial parity | Exact debit=credit per journal; exact per-account cash, AR/AP, advances, allocation/outstanding totals, stock quantity/value by item/warehouse, original/contra links and period history. Preserve stored integer rounding/tax/cost snapshots. |
| Full history | Include archives, quotations/returns/transfers/openings/corrections where supported, historical document numbers, next counters and version/date semantics. Unsupported cases fail preflight with an explicit inventory. |
| Attachments | Compare metadata count, unique byte hashes/sizes, original names/MIME/archive state and authorized target path map. Download actual private object bytes and compare hashes; do not count metadata as file transfer. |
| Retry and collision | Same manifest/import identity resumes or returns the same outcome with zero duplicate effects. Changed content under the same identity rejects. Existing live command idempotency does not prove importer idempotency. |
| Failure and rollback | Inject failure before/after each stage and publication. Source hashes unchanged; no partially published financial state. PostgreSQL cannot atomically commit Storage bytes: use reviewed staging/publication and safe orphan cleanup without deleting pre-existing objects. |
| Restart and reversal | Resume only from a durable validated manifest/stage. Rehearse recovery to preserved source; never delete the original or disable period/immutability guards to make import pass. |

A whole-business completion receipt requires every included identity/reference and invariant to reconcile, explicit exclusions accepted as subset-only, and a versioned report with zero unexplained differences. Live posting commands must not regenerate imported history or duplicate effects. No importer, staging API or recovery execution is provided by this document.

Treat plaintext-to-SQLCipher conversion as a separate migration with key/reopen/integrity/crash/rollback evidence; neither a PowerSync cache rebuild nor AES portable-backup support encrypts the existing database. See [native verification](NATIVE_VERIFICATION.md), [device recovery](DEVICE_RECOVERY.md) and [sync execution report](SYNC_TEST_REPORT.md).
