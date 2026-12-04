# Security and local privacy

- Business IDs and record IDs are offline UUIDv4 values from Expo Crypto.
- All repository inputs must use parameterized SQLite statements. Static DDL is the only SQL assembled as a literal script.
- SQLite foreign-key enforcement, WAL, and busy timeout are configured on the native connection. Data validation and business scoping belong in services in addition to SQL.
- Expo SQLite uses ordinary unencrypted storage. SQLCipher is not configured. Native UI access is protected by the local lock when configured; this does not encrypt SQLite or exported files. Web explicitly has no app lock.
- Native lock stores a random salt, SHA-256 PIN digest and persisted retry throttling in Expo SecureStore with device-only unlocked accessibility. PIN changes/disabling require the current PIN. Five failed attempts begin exponential temporary blocking. This is a six-digit app-access PIN, not a password KDF or encryption key.
- Biometric unlock checks enrollment and requests strong authentication without device-passcode fallback. The boundary blocks initial navigation until unlock, masks background content, and locks after configured inactivity/background intervals. These lifecycle and hardware behaviors remain device-unverified; security service tests use mocked native transports.
- Credentials are excluded from SQLite backups. Restore does not remove the device lock. There is no forgotten-PIN reset workflow.
- No plaintext passwords or account credentials are stored, and local mode must not pretend an online identity was verified.
- Sensitive personal/financial values should not be logged. User-facing error mapping must avoid raw SQL and paths.
- Audit rows are append-only through triggers, but a device owner can replace/modify the database file; this is not a tamper-proof audit trail.
- Production employee permissions, secure multi-user access, hardware-backed key management, encrypted database opening/recovery, secure attachment cleanup, and threat-model review remain deferred.
