# Security and local privacy

Source reviewed on 2026-12-04. This is a local workspace with schema **6**, not an online identity or multi-user security system.

## Storage and database boundaries

`expo-sqlite` currently uses ordinary **unencrypted SQLite** on Android, iOS and web. Native SQLCipher is **disabled/not configured**: `app.config.ts` includes the plain `expo-sqlite` plugin with no `useSQLCipher` configuration, and the connection does not provision a database key or verify a cipher runtime. The app-access PIN does not encrypt SQLite. Portable backup encryption does not change live-database encryption. Do not describe this build as encrypted at rest or SQLCipher-protected.

Android config sets `allowBackup: false`; this is an app configuration setting, not evidence that all device/vendor backup or forensic paths have been tested. SecureStore, app-private files and platform sandbox behavior require installed-build verification. Web storage is scoped to the origin, is accessible to application code on that origin, and can be removed with site data.

Business and record IDs use offline UUIDv4 values from Expo Crypto. Parameterized statements protect dynamic values; table/column identifiers used by services are selected from application-controlled mappings. The connection configures foreign keys, WAL and busy timeout. Composite business foreign keys and service validation enforce business scoping. A queued connection prevents unrelated work joining a transaction. These checks support local data consistency; they are not server-enforced tenant authorization.

Schema 3 adds `opening_balances`, `transaction_corrections` and `opening_migration_reviews`. Opening entries require explicit source/reason and offset opening equity; corrections preserve originals and add offsets/history. These controls and integrity checks do not prevent a device owner from modifying the underlying files.

Schema 4 enforces inclusive closed accounting periods through journal/stock database triggers and audited close/reopen workflows with typed confirmation and a named local authority. This local authority is a recorded declaration, not an authenticated employee role. Schema 5 adds managed attachment metadata; schema 6 adds immutable business-scoped variant links between independently postable catalog products. Negative opening advances can be applied without moving cash twice or refunded through the existing checked refund engine.

## Native app lock

`securityService.ts` stores a random 32-byte salt, a SHA-256 digest of `salt:PIN`, lock preferences and retry counters in Expo SecureStore using `WHEN_UNLOCKED_THIS_DEVICE_ONLY`. The six-digit PIN is an access gate, not a password KDF or encryption key. Five failed attempts begin exponential temporary blocking, capped at one hour. PIN change and lock disable require the current PIN. There is no forgotten-PIN reset workflow.

Biometric configuration requires hardware, enrollment and strong biometrics. Unlock requests strong authentication with device-passcode fallback disabled. `AppLockBoundary` gates initial content, hides locked/background content from display and accessibility, clears PIN input on lock/background events and checks configured inactivity/background intervals. These lifecycle, app-switcher and hardware behaviors remain device-unverified. Security tests mock native transports; they cannot prove hardware enforcement. Web explicitly reports the native app lock as unsupported.

PIN material is excluded from SQLite backups. Restore replaces database contents while leaving SecureStore lock configuration in place. This also means copying a SQLite backup to another device does not provision a lock there.

## Portable backup encryption

The supported encrypted export uses a **random 256-bit recovery key**, not a user password. SDK 58 `expo-crypto` supplies AES-256-GCM with a fresh 12-byte IV, 16-byte tag and authenticated version/algorithm/scope metadata. The `.tbbackup` envelope is version 2 and encrypts the complete database/attachment archive. Version 1 envelopes remain decryptable. The database payload must match current schema 6 and pass structure/integrity checks before replacement; decoding an older envelope does not upgrade an older database schema.

The UI displays the key, requires typing `SAVED`, and exports only ciphertext plus non-secret envelope metadata. Keys are not stored in SQLite, SecureStore, logs, history or the exported file. Screen state is cleared after successful encryption/decryption, explicit cancel/navigation and route blur; an asynchronous key-generation result is discarded if the screen is no longer focused. Keys temporarily exist in UI state and crypto/runtime memory; JavaScript cannot guarantee zeroization. The user must retain the key separately. There is no password KDF, recovery escrow, automatic key persistence or lost-key reset. Web requires HTTPS/localhost WebCrypto. Encryption failure does not silently export plaintext.

Plaintext export remains available only through a labeled action and typed `UNENCRYPTED` confirmation, producing a complete `.tbworkspace` archive. Registered attachment bytes, including archived files, are included in both formats. Existing external logo/image URI references are not imported automatically. A referenced URI alone is not an attachment backup. Managed images are read from durable storage for attachment management, product detail and business profile; existing branding fields are not overwritten.

Only PNG/JPEG/WebP/PDF with matching signatures/extensions are accepted, at most 10 MiB each, 1000 records and 64 MiB unique bytes per workspace. UUID attachment metadata belongs to a checked business/entity. Filenames are display labels, never storage paths. File paths/IndexedDB keys use lowercase SHA-256 only. The portable archive uses bounded JSON and length-delimited binary data, with no ZIP, decompression or path extraction. Duplicate keys, missing/extra files, incorrect hashes, lengths and ownership are rejected before activation. Signatures identify allowed formats; they are not antivirus scanning or content sanitization. Native files and web IndexedDB are plaintext live storage.

## Restore recovery and remaining risks

Restore validates before mutation and requires typed `RESTORE` confirmation. Raw SQLite restore additionally requires typing `LEGACY` and rejects databases containing attachment references. Restore persists a separate complete **unencrypted** pre-replacement archive in native Documents or web IndexedDB; persistence failure stops replacement. Incoming attachment bytes are staged and verified under immutable hash keys before activation; existing files are never overwritten or removed. Replacement failure triggers rollback of the original database, whose files are retained. Recovery copies survive replacement because they are outside the replaced SQLite workspace. The latest copy is available through the normal preview/confirmation UI.

These recovery files have the protection of local platform storage, not the portable AES recovery key. They currently have no automatic pruning or dedicated deletion UI. Site-data clearing, app removal, storage eviction, device compromise or process interruption can invalidate recovery assumptions. Runtime crash/kill and native persistence tests remain outstanding. See [BACKUP_RESTORE.md](BACKUP_RESTORE.md) for the format, retention and evidence boundaries.

Audit update/delete triggers and immutable posted-journal constraints preserve history through supported application workflows. They do not create a tamper-proof audit trail. Employee/role/session screens do not enforce shared access; online authentication, invitations, remote sessions, cloud backup and synchronization are not configured.

Avoid logging financial/personal values, PINs or recovery keys. Backup failure messages intentionally include a recovery file/IndexedDB location so a retained copy can be found; those locations should not be forwarded as telemetry. Hardware-backed database-key management, native database encryption/key rotation, attachment/recovery garbage collection, screenshot capture policy and a wider threat-model review remain deferred. Archiving an attachment deliberately retains its bytes for historical and recovery references.
