# Database migrations

- Current schema version: 2. Version 1 creates `local_business_financial_core`; version 2 protects journal posting and reversal boundaries.
- Migration registry: `src/database/migrations.ts`.
- Runner: `initializeDatabase` in `src/database/client.ts`.
- Tracking: `schema_migrations(version, name, applied_at)`.
- Each migration executes transactionally; the tracking row is inserted only after DDL succeeds. Initialization is idempotent because applied versions are skipped.
- A migration failure prevents native routes from opening and leaves the version row unchanged so the app can retry. The original database file is not dropped or recreated.
- Every new migration must have an upgrade test from the prior schema and preserve the user's transaction history. Do not edit released migration contents.
- Future migration tooling should store a migration checksum and detect a previously applied migration whose source was modified; v1 currently tracks version/name, not a checksum.

The current native build has not been run, so Expo SQLite transaction behavior and upgrades need verification in a development build before production use.
