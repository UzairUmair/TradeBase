# Local backup and restore

## Status

Backup/restore UI is still a prototype. No backup file is currently produced or restored by the app. The database schema includes backup history only; this does not mean a backup exists. Do not rely on app-private data for device-loss recovery.

## Required design before enabling controls

- Use a consistent SQLite snapshot or transactional versioned export; never copy a live WAL database file without its WAL state.
- Include the schema/format/app versions, business UUIDs, record counts, timestamp, attachment manifest and integrity metadata.
- Clearly define full replacement semantics. Validate in a staging database, run migrations, `integrity_check`, `foreign_key_check`, journal balance and inventory reconciliation before activation.
- Preserve current data in a recovery snapshot and leave it active if staging validation fails.
- User must explicitly confirm export/import and affected businesses/record counts.
- If encrypted export is offered, use a vetted authenticated cipher and password KDF; do not invent encryption. Unencrypted export must require an explicit warning/confirmation.
- Include attachments as stable copied application-controlled files, not temporary picker URIs.

Encryption key handling, archive format, attachment packaging, native file picker/sharing, backup history UI, and restore rollback have not been implemented or verified.
