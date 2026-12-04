# Local backup and restore

Source reviewed on 2026-12-04. The current database schema is **6**, derived from `CURRENT_SCHEMA_VERSION` in `src/database/client.ts`. The encrypted file envelope has its own version, **2**; version 1 envelopes remain decryptable. The internal database/file archive format is TBW2. These versions are independent.

## What is included

A backup is a serialized snapshot of the entire SQLite workspace: every business, archived database records, transactions, journal and stock history, local preferences, operation retry results and stored audit history. It is not a selected-business export. Device PIN/biometric credentials live in SecureStore and are excluded. Restoring does not disable an existing device lock.

All registered attachment bytes, including archived attachments, are **included**. Supported files are PNG, JPEG, WebP and PDF with matching signatures and extensions. Source picker/cache URIs are never saved as attachment references: stable UUID metadata points to immutable SHA-256 storage keys in native Documents or web IndexedDB. Existing external logo/image URI fields are not automatically imported; only files registered through attachment management are covered. CSV exports are record interchange, not a substitute for a workspace backup.

Manage files on `/backup` or `/settings/attachments`. Select the business itself or an existing product/service, invoice, purchase, expense, payment, customer or supplier by name/document number. Product detail and business profile link directly to their attachment management, and show their latest saved image from durable storage without overwriting existing logo/image URI fields. This does not automatically replace printed-document branding or every list thumbnail. Archiving hides a file from active lists while retaining its metadata and bytes for backups/recovery. A saved-file/list-refresh failure offers reload rather than creating another attachment.

## Encrypted export and recovery key

1. Open `/backup` and choose **Prepare encrypted backup**.
2. Save the displayed recovery key separately from the backup file. It is a random 256-bit AES key displayed as 64 hexadecimal digits in eight groups. It is not a password, PIN or password-derived key.
3. Type `SAVED` to confirm that the key has been saved, then choose **Export encrypted backup**.
4. Retain the resulting `.tbbackup` file from the browser download or native share dialog. An export/history entry records a request; it cannot prove that a copy was retained.

`src/services/encryptedBackupService.ts` uses the installed SDK 58 `expo-crypto` AES-GCM APIs. The file contains an exact ASCII header with envelope version, `AES-256-GCM`, entire-workspace scope and included-attachments metadata, followed by a 12-byte IV, ciphertext and a 16-byte authentication tag. The encrypted payload covers both the database and registered file bytes. The header is authenticated as additional data. Each encryption generates a fresh IV; changed metadata, ciphertext, IV, tag and incorrect keys are rejected.

The key is never included in the file, SQLite, backup history or logs. It remains temporarily in screen state during preparation/decryption and is cleared after successful encryption/decryption, explicit cancel/navigation, and route blur (including back navigation). Key generation finishing after blur is discarded. JavaScript strings and runtime-managed crypto objects do not provide guaranteed memory zeroization. There is no key escrow, password KDF, password reset or lost-key recovery. Anyone holding both file and key can decrypt it.

Web encryption requires WebCrypto on HTTPS or localhost. If preparation fails, the app does not silently fall back to plaintext. A separately labeled **Export unencrypted workspace backup** action requires typing `UNENCRYPTED` and produces a `.tbworkspace` archive containing the database and managed files in plaintext. The service refuses raw SQLite export whenever attachment records exist.

## Restore and validation

At `/backup/restore`, choose a file using the visible labeled web file input or the native system picker. File size is checked before reading. Accepted extensions are `.tbbackup` for encrypted files, `.tbworkspace` for complete plaintext archives and `.db`, `.sqlite`, `.sqlite3` for legacy raw SQLite, case-insensitively; matching an extension alone does not validate contents. Legacy raw restore requires typing `LEGACY` in addition to `RESTORE` and rejects databases with attachment records because those files cannot be recovered from SQLite alone.

For encrypted files, enter the saved recovery key and choose **Decrypt and preview**. Authentication must succeed before the archive is previewed. A valid preview lists active businesses, byte count, schema and attachment count. The snapshot may also include archived businesses and other archived data. Type `RESTORE` before choosing **Replace entire workspace**. This replaces all businesses, local database preferences and managed file references on this device; it does not merge records.

Limits are **32 MiB database**, **64 MiB unique attachment bytes**, **10 MiB per file**, **1000 attachment records**, **256 KiB manifest** and **97 MiB archive**. An encrypted file additionally contains the fixed header and 28 bytes of IV/tag overhead. TBW2 stores bounded UTF-8 JSON followed by length-delimited database and file bytes. It uses no ZIP, compression or path extraction. Validation rejects invalid lengths, duplicate keys, missing/extra files, hash/size/signature/extension mismatches, invalid entity ownership and trailing data.

Validation opens a staging database and checks the SQLite header, exact current schema objects, migration version/name history, SQLite integrity, foreign keys, balanced posted journals, stock reconciliation and the accounting control checks in `src/database/integrity.ts`. The snapshot includes schema 4 period history, schema 5 attachments, schema 6 variant links and opening-advance application journals. Older/newer schemas are rejected; restore does not migrate an imported backup. Live-database upgrades and imported-backup restore are different workflows.

Creation validates the serialized bytes that will be exported. Creation, preview and replacement share the database connection queue, and serialization includes committed WAL content. Replacement uses `SQLite.backupDatabaseAsync`, not a raw copy of a live database file.

## Automatic local recovery snapshot

After validation and before replacement, restore serializes the current workspace and packages all its registered attachment bytes into a **separate unencrypted recovery archive**. If existing files are missing, limits are exceeded or recovery persistence fails, replacement is stopped. Incoming files are staged and verified under immutable hash keys before database activation. Existing file bytes are never overwritten/deleted, so staging failure cannot break live references. SQLite replacement activates the already-persisted incoming references.

- Native: a unique `tradebase-recovery-<uuid>.tbworkspace` file in `Paths.document`, verified against the written bytes. Existing `.db` recovery files remain discoverable. Incoming attachments use a staged file with readback verification before move and a final durable-location readback afterward.
- Web: an IndexedDB record in database `tradebase-recovery`, store `snapshots`; transaction completion precedes workspace replacement. This storage belongs to the browser origin.

Recovery archives are retained after success and replacement failure. If replacement or connection reconfiguration throws, the service attempts to restore the original database bytes; original attachment bytes remain intact. If that rollback also fails, the error identifies the retained recovery location. This is an error-recovery mechanism, not a guarantee against device failure or OS storage loss.

**Preview latest local recovery snapshot** loads the latest retained snapshot into the same preview/typed-confirmation restore flow. Restoring a recovery snapshot first saves another recovery snapshot of the current workspace. There is no snapshot browser, automatic pruning or dedicated cleanup UI. Native app removal and browser site-data clearing/eviction can remove recovery data. Export a separate portable copy before replacement; local recovery snapshots are not encrypted by the portable recovery key.

## Verification boundary

`backup.integration.test.js` exercises production validation, snapshots and recovery logic with real Node SQLite and durable attachment-file adapters. The encrypted attachment round trip uses installed Expo AES/WebCrypto, closes/reopens the database and compares restored IDs/bytes. It covers missing/hash failures, ownership and format rejection, archived-file recovery, staging failure, failure after database activation and unchanged live state on rejection. Recovery persistence transport itself is mocked in that suite. The exact Phase 2C accounting scenario is snapshotted, modified, restored, closed/reopened and compared to the original report.

`encryption.test.js` exercises the installed Expo AES wrapper and its WebCrypto implementation, including generated-key round trips, independent Node AES-GCM decryption of the file format, wrong keys, tampering, truncation, size and extensions. These are not native AES execution tests.

Previously observed browser evidence covers CSV import/persistence and a downloaded plaintext snapshot independently inspected as valid SQLite. The new restore/recovery/encrypted-download browser acceptance run is **pending lead verification**; no result is claimed here. Native file picking/sharing, native AES, app-kill/interrupted restore and physical-device recovery remain unverified. See `TEST_REPORT.md` and `NATIVE_VERIFICATION.md` for the maintained runtime evidence.
