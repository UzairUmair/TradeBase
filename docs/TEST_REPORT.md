# Test report

## Current automated results

- `npm test -- --runInBand`: 83 tests pass across six suites.
- `npm run typecheck`: passes.
- `npm run lint`: zero errors, three existing warnings in localization and fixture files.
- `python scripts/check_local_schema.py`: six checks pass.
- `npm run export:web`: successful Expo web bundle.

Production service integration runs migrations and real SQL against Node's built-in `node:sqlite` behind an Expo connection adapter. Backup tests adapt binary snapshot transport using actual Node SQLite files. Security service tests mock SecureStore and biometric APIs and use Node crypto. None of these adapters proves native Expo API behavior.

Coverage includes business defaults/isolation, master records, concurrent retry protection, sequence/operation rollback, capital/reversal, purchases, credit/POS sales, quotations/conversion, payment allocations, expenses, both return directions, refunds and later consumption of advances, stock operations, date guards, journal reports/dashboard, preferences/reminder reads/audit, backup validation/restore, CSV parsing/escaping/atomic imports and supplier terms, and escaped HTML/document totals. Disk close/reopen preserves posting/report/retry results in the Node transport.

## Representative six-transaction scenario

All amounts below use PKR with two decimal places. On 2026-12-03: contribute 1,000 capital; purchase 10 units at 50 on supplier credit; invoice 4 units at 100 on customer credit; receive/allocate 250; pay 50 rent; return/restock 1 sold unit with a 100 credit note. Expected closing values: cash 1,200, receivables 50, payables 500, stock 7 units valued at 350, net revenue 300, cost plus expense 200, profit 100, assets 1,600, liabilities 500, equity 1,100. All six journals balance. Oversell, excess allocation and over-return attempts fail without mutation.

The original acceptance values were not recovered, so this is an explicitly representative scenario.

## Browser observations

Using the `Phase 2 Browser Verification` business: local onboarding, catalog persistence across a full load, stock adjustment to 10 units, and CSV customer validation/commit/reload have been observed. A fresh navigation to Customers after import showed `CSV Browser Customer` with its saved phone number. Customer CSV export produced a completed 174-byte download. Web backup export produced a completed 647,168-byte SQLite download. Independent Python reads of that downloaded file returned integrity `ok`, zero foreign-key violations, schema v2 and one imported verification customer. This demonstrates browser persistence and file delivery for these paths only. Restore and broader financial form acceptance remain to be checked separately.

## Not verified

No installed Android/iOS build or physical-device acceptance run is available. Native SQLite bindings, restart/app-kill recovery, airplane-mode execution, native file transport, PDF output, SecureStore persistence, biometrics, lifecycle masking/auto-lock and interrupted-restore recovery remain unverified. No Maestro run was performed. SQLCipher is not configured. Web build success does not prove offline loading of a cold browser session.
