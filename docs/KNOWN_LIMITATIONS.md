# Known limitations

1. Phase 2 remains incomplete. The main local posting services are connected, but passing compilation and SQLite integration is not native production acceptance.
2. Native Android/iOS open/reopen, app-kill recovery, airplane mode, file picker/sharing/PDF, biometric hardware and lock lifecycle behavior have not been verified on an installed build.
3. The database and exported backups/files are unencrypted. Native app lock controls UI access, not file access. Web has no PIN/biometric app lock. The salted PIN digest uses SHA-256 and secure storage, not a password-based database encryption key.
4. Dedicated opening cash/party/inventory migration is incomplete. Businesses start at zero; owner contributions and purchases are available but must not be misrepresented as historical opening-balance migration.
5. Posted expense corrections, full financial cancellation/reversal UI, draft financial editing, recurrence scheduling, sales targets, variants/batches, and broader category/unit/archive/settings workflows remain incomplete.
6. CSV import creates four kinds of master records only, rejects duplicates, and does not restore stock, transaction history, attachments or balances. Formula-safe export may prefix text with an apostrophe; CSV is not a lossless backup format.
7. Backup restore replaces the entire workspace, including all businesses and preferences, and accepts only the exact supported schema within 32 MiB. Backups do not package external attachments or device lock credentials. Keep a separate current backup before restoring. Native transport and recovery during an interrupted replacement remain unverified.
8. Document exports use stored financial totals and current business/party contact profiles; contact history and complete per-line tax presentation are not historical snapshots. Native PDF output/print layout needs device QA.
9. In-app reminders are local record-derived views. Scheduled system notifications are not configured. Employee roles, online authentication and cloud synchronization are not implemented.
10. Plain SQLite audit history is not tamper-proof against a device owner. SQLCipher, period locks, attachment lifecycle management and broader immutable document constraints need further work.
11. The original six-transaction acceptance inputs were unavailable. Tests explicitly document a representative capital/purchase/sale/receipt/expense/return scenario; they do not establish equivalence to unknown original inputs.
12. Initial foundation commit is `c64ec2e`; continuation changes remain uncommitted on `feature/local-functionality`. Nothing has been pushed or merged.
