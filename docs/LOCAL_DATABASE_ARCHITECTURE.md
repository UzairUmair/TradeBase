# Local database architecture

## Current runtime

`src/database/client.ts` opens `tradebase.db` through Expo SQLite for native Android/iOS launches. It enables foreign keys, a 5-second busy timeout, and WAL, then applies only unapplied entries from the migration registry. Initialization is guarded by one in-process promise and fails closed with a retry UI rather than opening feature routes after a migration error.

Writes must go through `inWriteTransaction` and reads through `inReadTransaction`. Both share one queue and transaction boundary so reads cannot observe unfinished writes on Expo's shared connection. Within a callback, use the supplied database handle; nesting queued helpers would deadlock. SQL inputs must be bound parameters. The migration is static application SQL, never constructed from form input.

## Layers

```text
Expo Router screens
    -> hooks / feature services (to be connected)
        -> services (workflow coordination)
            -> repositories (business-scoped SQL)
                -> serialized SQLite transaction boundary
                    -> schema / migration registry

Pure domain: money, accounting, validation, and inventory costing
```

Current concrete layers are `src/database`, `src/domain`, `src/repositories/operationRepository.ts`, and `src/services/businessService.ts`. `src/stores/dataStore.ts` and `src/mock` still power most current screens; Zustand is not authoritative persistence and is not yet replaced in those screens.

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

## Platform limits

Native startup is the supported local database target. Web currently continues as a preview and deliberately does not claim the native SQLite mode; Expo SQLite web requires WASM and cross-origin isolation setup. No native Android/iOS binary was built or installed in this environment, so native persistence and offline behavior remain unverified.
