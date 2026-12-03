# Known limitations

1. Existing screens still use fictional in-memory datasets. This app is not ready for actual business records.
2. SQLite schema/bootstrap (through migration v2) is added for native platforms but not built or runtime-tested on Android/iOS; web startup remains a preview, not the shared native DB.
3. Create-business service is not wired to onboarding or persistent business switching in the UI.
4. Customer/supplier/catalog repositories and all posted financial workflow services still need implementation and integration.
5. Dashboard, ledgers and reports remain fixture-driven; PDF generation, CSV import/export, backup/restore, local notifications, and durable attachments are not implemented.
6. Security lock screens are simulations. Plain SQLite is not encrypted; SQLCipher, secure key management, PIN lockout and biometrics are not configured.
7. Current schema has no migration checksum, complete recurrence/notification/attachment tables, comprehensive account-to-party constraints, period locks, or full immutable document/payment triggers. These require tested additive migrations before production data use.
8. No 32-module source specification document was present in the inspected repository; existing docs cover the phase-one UI, screen inventory, and UI QA.
9. Work is isolated on `feature/local-functionality` and has not been committed or pushed, as requested. No pull request has been created.

These are explicit blockers to the requested completion criteria; compilation and unit tests alone do not make this a complete business system.
