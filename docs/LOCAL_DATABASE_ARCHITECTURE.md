# Local database architecture

## Current runtime

`src/database/client.ts` opens `tradebase.db` through Expo SQLite for native Android/iOS launches. It enables foreign keys, a 5-second busy timeout, and WAL, then applies only unapplied entries from the migration registry. Initialization is guarded by one in-process promise and fails closed with a retry UI rather than opening feature routes after a migration error.

Writes must go through `inWriteTransaction` and reads through `inReadTransaction`. Both share one queue and transaction boundary so reads cannot observe unfinished writes on Expo's shared connection. Within a callback, use the supplied database handle; nesting queued helpers would deadlock. SQL inputs must be bound parameters. The migration is static application SQL, never constructed from form input.

## Layers

```text
Expo Router screens
    -> hooks / feature services
        -> services (workflow coordination)
            -> repositories (business-scoped SQL)
                -> serialized SQLite transaction boundary
                    -> schema / migration registry

Pure domain: money, accounting, validation, and inventory costing
```

Concrete layers include `src/database`, `src/domain`, business-scoped repositories, posting services and `localDatasetRepository.ts`. Zustand holds a reloadable display cache populated from SQLite. Existing selector modules under `src/mock` operate on that loaded dataset; fixture tests remain separate. The local bootstrap does not seed fictional businesses into SQLite.

## Data representation

- Business record IDs use Expo Crypto UUIDv4 generated offline.
- UTC ISO-8601 timestamps are used for created/updated/posted times; the business timezone and separate `YYYY-MM-DD` transaction dates are stored on business records.
- PKR and other two-decimal currencies use integer minor units (paisa/cents). Quantities use integer thousandths. Rates use basis points.
- Historical description, price, tax, totals, and cost snapshots are stored on document lines.
- Every business entity includes a business key, and important references use composite `(business_id, id)` foreign keys.
- `operations` supports idempotency metadata; the service workflow that writes each operation is responsible for inserting operation metadata, result, audit row, and financial effects in the same transaction.

## Business isolation and migration safety

Repositories must take an explicit business ID; no active-business global is allowed inside SQL. Composite foreign keys reject common cross-business references at the database boundary. References represented as polymorphic IDs (for example party IDs on journal lines) also require service validation and integrity tests.

Schema versions live in `schema_migrations`. Migrations are ordered, immutable once shipped, and run in a transaction with the applied-version row. Any future schema change must be a new migration; do not edit an already released migration.

The registered schema is v6: opening/correction records (v3), period locks (v4), attachment metadata (v5), and product variant links (v6) extend the core tables. Opening migration reviews preserve existing balances rather than duplicating them as carry-forward journals. Opening debt and advances are posted explicitly through services.

Posting services check closed dates inside the same queued transaction, after completed-operation lookup. SQL period triggers also protect journals and stock movements. A completed retry returns its original result even if that date has since been closed. Period close/reopen requires a name, reason and exact confirmation text; this records local authority acknowledgement without introducing authenticated user roles. A later-dated correction can offset closed-period history without rewriting its original entries.

Variant children are ordinary `catalog_items` with permanent links to a parent. Their stock balances/movements and transaction lines reference each child's own ID; parent stock is not split or pooled automatically.

## Attachment and backup boundary

SQLite contains attachment metadata, not attachment bytes. The service stores immutable bytes under their SHA-256 key, validates supported signatures, names and sizes, and checks the polymorphic target belongs to the business. Archiving hides metadata from active attachment lists while retaining bytes for history and recovery. Limits are 10 MiB per file, 1,000 metadata records and 64 MiB of unique workspace attachment bytes.

File writes cannot share SQLite's atomic commit. Attachment addition stores bytes before inserting metadata, so an interrupted/failed metadata write may leave unreferenced bytes. Inclusive workspace backups collect and verify referenced bytes, including archived attachments. Restore validates the archive, retains an inclusive recovery snapshot, stages immutable bytes before replacing the database, and preserves old files. Raw SQLite backups are rejected when attachment records exist. Restore requires matching schema/migration history; it is not an upgrade path for older backups.

## Platform limits

Native and web startup use Expo SQLite. Web requires WASM and cross-origin isolation headers, configured in Metro/app config. Selected browser workflows and a SQLite backup download have runtime evidence. No native Android/iOS binary was built or installed in this environment, so native persistence, offline execution, sharing and biometric/lifecycle behavior remain unverified.
