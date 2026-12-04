# Local backup and restore

The Backup panel exports an unencrypted SQLite snapshot of the whole workspace. Native uses local files and the share dialog; web downloads a file. History records export requests, not proof that the user retained a copy.

Restore chooses a file, displays its businesses and schema, and requires typing `RESTORE`. Replacement includes every business and local preference. Device PIN/biometric credentials stay in SecureStore and are not included. Externally referenced attachments are not packaged.

The service limits files to 32 MiB and requires the exact supported schema. A staging connection validates the SQLite header/schema, integrity and foreign keys, balanced posted journals, and stock reconciliation before activation. Modified schemas and malformed inputs are rejected. Serialization and replacement run through the queued connection; replacement uses SQLite backup rather than copying a live WAL file.

Production service tests verify restore, accounting/retry preservation and rejection without mutation using a Node SQLite binary transport adapter. Browser export produced a completed 647,168-byte file; independent Python inspection found integrity `ok`, no foreign-key violations and the imported verification customer. Browser restore, native transport and native interrupted-replacement recovery still need runtime verification. Keep a separate current snapshot before replacement; do not assume an automatic recovery file exists. Protect exported files because they contain all local business data in plaintext.
