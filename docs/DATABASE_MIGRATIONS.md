# Database migrations

- Current schema version: **11**, derived from the final migration registered in `src/database/migrations.ts`.
- Migration registry: `src/database/migrations.ts`.
- Runner: `initializeDatabase` in `src/database/client.ts`.
- Tracking: `schema_migrations(version, name, applied_at)`.
- Each migration executes transactionally; the tracking row is inserted only after its SQL succeeds. The runner reads the maximum applied version and skips registry entries at or below it. Applied history is expected to be contiguous; initialization does not independently verify gaps or checksums.
- A migration failure prevents native routes from opening and leaves the version row unchanged so the app can retry. The original database file is not dropped or recreated.
- Every new migration must have an upgrade test from the prior schema and preserve the user's transaction history. Do not edit released migration contents.
- Future migration tooling should store a migration checksum and detect previously applied source changes. Tracking currently stores version/name/time, not a checksum. A database newer than the app is rejected rather than downgraded.

| Version | Name | Change |
|---|---|---|
| 1 | `local_business_financial_core` | Business, catalog, commerce, inventory, payments, journals and local support tables. |
| 2 | `protect_journal_posting_boundaries` | Draft-first journals, protected posting/reversal transitions and one reversal per original journal. |
| 3 | `controlled_opening_balances_and_corrections` | Opening records, controlled correction references, and an explicit migration review for existing businesses. |
| 4 | `enforced_accounting_period_locks` | Permanent period boundaries and triggers rejecting journal/stock writes in closed dates. |
| 5 | `persistent_attachments` | Attachment metadata and content-addressed storage keys; bytes are stored separately by the attachment service. |
| 6 | `catalog_variant_links` | Permanent same-business catalog child links, with product compatibility and nesting guards. |
| 7 | `automatic_sync_domain_outbox` | Immutable command intent, local result and ordered per-business delivery state. |
| 8 | `authoritative_sync_identity_and_evidence` | Frozen posting evidence, prepared requests, cloud identity mappings, device authority, reconciliation issues and staged download state. |
| 9 | `automatic_attachment_transfer_intents` | Durable private attachment transfer intents, retries, hashes and verification state. |
| 10 | `allow_multiple_document_line_stock_movements` | Retains a distinct stock movement for each same-item document line. |
| 11 | `purchase_return_line_cost_snapshots` | Stores per-line carrying cost and supports sequential valuation when multiple return lines use one catalog item. |

Version 3 does **not** manufacture opening journal entries from existing financial history: v1/v2 have no legacy opening-balance columns. It preserves the journals and stock and records a completed review operation with `entriesCreated: 0`. Users enter supported opening balances explicitly, subject to prior-history checks. Negative party openings become advances; their allocation/refund workflows use the ledger rather than a new schema migration.

Backup restore is stricter than startup migration: it currently requires the same schema version, schema structure and migration version/name history as the running database. It does not automatically upgrade an older backup. Inclusive workspace archives contain attachment bytes; raw database export/restore cannot substitute for those bytes.

Real Node SQLite integration tests exercise the production migrations and service SQL. This does not establish Expo SQLite/native lifecycle behavior: no Android/iOS binary has been built or installed in this environment, and native upgrade/restore verification remains outstanding.

## Server synchronization migrations

The additive PostgreSQL definitions `202612080015`–`202612080019` are separate from
the local SQLite schema version. They add command receipts, device/feed snapshots,
supported session revocation integration, the legacy write fence for device-registered
businesses, and client line identities with versioned receipts for duplicate purchase,
invoice, and return lines. They have passed the isolated PostgreSQL runner and financial
adapter harness; they have **not** been applied to the hosted project. Reconcile
hosted migration history before proposing any deployment.
