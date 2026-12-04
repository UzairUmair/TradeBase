Attachment schema integration contract for Phase 2D

`attachmentMigration` from `src/database/attachmentMigration.ts` is appended to
`migrations` AFTER period-locking migration 4. Its version is 5 and name is
`persistent_attachments`. This was integrated after explicit transfer of ownership
of migrations.ts; migrations 1–4 are preserved. No client changes are required.

The new `attachments` table stores UUID IDs, business/entity ownership, display
filename, supported MIME type, byte length, lowercase SHA-256, immutable storage
key equal to SHA-256, creation date and nullable archive date. Entity types are
business, invoice, purchase, expense, payment, catalog_item, customer and supplier.
Services and backup validation check ownership against the actual entity tables;
the business relation also has a database foreign key.

Native bytes live under Documents/tradebase-attachments/<sha256>. Web bytes live
in IndexedDB tradebase-attachments/files, keyed by SHA-256. Source picker/cache
URIs are never persisted as attachment references. PNG, JPEG, WebP and PDF are
accepted only with matching signatures/extensions; maximum 10 MiB per file,
1000 records and 64 MiB unique bytes per workspace. Archive retains file bytes.
There is no purge operation: recovery archives can still reference archived data.

The visible management panel is embedded on the backup page and has its own
settings/attachments route. Business is the default owner; searchable record
selection uses IDs from the active dataset with names/document numbers. Product
detail and business profile link to this route and display their latest managed
image from durable storage. Existing business logo/catalog image URI values are
not silently imported or overwritten; files registered through attachment
management are covered by this feature. Printed branding and all list thumbnails
are not automatically replaced. Saved IDs survive list-refresh failures, with
an explicit reload action before another file can be added.

New exports use createWorkspaceBackup(). Unencrypted archives use .tbworkspace;
AES-GCM encrypted archives use .tbbackup with authenticated envelope version 2.
Version 1 AES envelopes remain decryptable. Internal TBW2 archives contain a
bounded UTF-8 JSON manifest followed by length-delimited database and attachment
bytes. There is no ZIP, compression, directory entry or path extraction. Hashes,
counts, sizes, duplicate keys, missing/unreferenced files, exact schema, database
integrity and entity ownership are validated before replacement.

Restore saves a complete recovery archive before staging. Every incoming file is
persisted under an immutable content key and verified before database activation.
No existing file is overwritten/deleted, so a staging failure or process stop
cannot invalidate the live database's files. The queued SQLite backup operation
activates references; copy failure restores the serialized original database.
Recovery archives include the original file bytes and remain available in the UI.
Raw database exports are refused if any attachment record exists. Raw restores
require explicit allowLegacyRaw permission and no attachment records; same schema
and integrity requirements apply. The UI requires typing LEGACY and RESTORE.

Integration test backup.integration.test.js uses the actual migration list and real
SQLite files and durable attachment files, installed Expo AES/WebCrypto, tests an
encrypted attachment round trip and close/reopen, and injects persistence,
staging and post-activation copy failures to verify that live data is preserved.
No native device or browser verification was performed by this subagent.
