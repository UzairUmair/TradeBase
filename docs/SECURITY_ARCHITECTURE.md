# Security and local privacy

- Business IDs and record IDs are offline UUIDv4 values from Expo Crypto.
- All repository inputs must use parameterized SQLite statements. Static DDL is the only SQL assembled as a literal script.
- SQLite foreign-key enforcement, WAL, and busy timeout are configured on the native connection. Data validation and business scoping belong in services in addition to SQL.
- Expo SQLite defaults to ordinary SQLite, not encrypted storage. SQLCipher is not configured, and the current app PIN/biometric surfaces remain mock UI. Do not describe local data as encrypted or protected by a PIN.
- No plaintext passwords or account credentials are stored, and local mode must not pretend an online identity was verified.
- Sensitive personal/financial values should not be logged. User-facing error mapping must avoid raw SQL and paths.
- Audit rows are append-only through triggers, but a device owner can replace/modify the database file; this is not a tamper-proof audit trail.
- Production employee permissions, secure multi-user access, hardware-backed key management, encrypted database opening/recovery, secure attachment cleanup, and threat-model review remain deferred.
