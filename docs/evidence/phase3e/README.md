# Phase 3E evidence index

The current genuine Firebase/backend acceptance is in `verification-free/`:

- `signup-report.json`: fresh unverified signup, automatic canonical provisioning,
  cloud business creation and a PKR 15 production SQLite expense.
- `live-report.json`: 12 genuine hosted/browser checks, including business switching,
  restoration, logout, independent UUIDs, hosted RLS and local workspace isolation.
- `login-320.png`, `login-390.png`, `registration-320.png`,
  `registration-390.png`, `forgot-password-320.png`, `forgot-password-390.png` and
  `login-urdu-390.png`: actual current public screens.
- `create-first-business.png`, `first-business-dashboard.png`,
  `local-expense-saved.png`, `local-expense-record.png`, `second-business-dashboard.png`,
  `first-business-restored.png` and `independent-account-businesses.png`: actual
  business and local financial workflows.
- `stale-server-report.json`: one unintended verification-email request from an
  initial stale Metro bundle. All corrected-build runs recorded zero requests;
  subsequent email-action requests are blocked by the runner.

Screenshots and reports outside that directory are historical intermediate UI,
configuration and synthetic-provider evidence. `firebase-bridge-local-report.json`
records the earlier staged state and is superseded by the December 8 checkpoint.
The separate Google return regression uses synthetic identity/backend responses;
its real Firebase return iframe and popup cancellation do not establish actual
Google account consent. `live-blocker.png` records an intermediate runner failure,
which the final passing live report supersedes.

No evidence establishes Firebase recovery delivery/reset, native device behavior,
hosted attachment gateway completion, financial sync or production readiness.
Private credentials, Firebase subjects, bearer tokens and business UUID inventories
remain outside the repository; public reports expose sanitized result metadata.
