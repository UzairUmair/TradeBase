# Database migrations

- Current schema version: **12**, derived from the final migration registered in `src/database/migrations.ts`.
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
| 12 | `offline_document_number_authority` | Stores approved numbering mode, durable requests and reservation cursors, and immutable operation-number claims. |

Version 3 does **not** manufacture opening journal entries from existing financial history: v1/v2 have no legacy opening-balance columns. It preserves the journals and stock and records a completed review operation with `entriesCreated: 0`. Users enter supported opening balances explicitly, subject to prior-history checks. Negative party openings become advances; their allocation/refund workflows use the ledger rather than a new schema migration.

Backup restore verifies the current schema structure and migration version/name history. It runs the 11 → 12 migration on the in-memory copy of a version 11 archive before validation. An archive must preserve the current reservation and claim state and cannot introduce billing authority. Inclusive workspace archives contain attachment bytes. Raw database export/restore cannot substitute for those bytes.

Real Node SQLite integration tests exercise the production migrations and service SQL. This does not establish Expo SQLite/native lifecycle behavior: no Android/iOS binary has been built or installed in this environment, and native upgrade/restore verification remains outstanding.

## Server synchronization migrations

Server migrations are separate from the SQLite schema version. Migrations 015–019
add command receipts, device and feed snapshots, supported session revocation,
the device write fence, and versioned document line identities. Migrations
020–021 preserve historical posting order and prepared receipt compatibility.
Migrations 022–024 add receipt delivery for owner adjustments, financial-account
creation, and account transfers. Migrations 025–027 add inventory postings,
warehouse and variant creation, opening entries and settlement, and category
and unit creation. Migration 028 adds identity-checked accounting period
close and reopen delivery. Migration 029 adds version-checked customer and
supplier profile edits. Migrations 030–032 cover lookup and catalog profile
edits and customer and supplier lifecycle. Migrations 033–035 cover warehouse
updates and lifecycle, category and catalog lifecycle, and shared business profiles.

Migration 040 synchronizes standalone document preferences. It stores a shared
purchase prefix and applies it to new reservations and server allocations.
Existing ranges and issued numbers retain their recorded prefixes.

Migration 041 records server event times for accounting periods. Existing
periods with unknown event times are preserved and require reconciliation
before full recovery. The existing period receipt effects remain compatible.

Migration 042 compares exact setting identities and versions for new
standalone document preference commands. Compatibility commands and their
sealed receipts retain the existing protocol.
The hosted rollout remains gated pending
migration history reconciliation and pilot approval.
