# TradeBase

TradeBase is an Expo / React Native mobile business-management application. The existing emerald-and-white interface is being retained while local-first functionality is added in `feature/local-functionality`.

## Current implementation status

- Expo SDK 58 / React Native 0.88.1 / TypeScript 6; npm is the package manager.
- `expo-sqlite` is initialized on app startup as `tradebase.db`; schema version 2 is migrated transactionally. Web SQLite uses Metro/WebAssembly and cross-origin isolation headers. Browser checks have verified onboarding, catalog persistence, stock adjustment, and CSV customer import across full page loads.
- Database schema includes business-scoped customers, suppliers, catalog, stock, sales and purchase documents, payment allocations, journals, audit events, operations and document numbering.
- Pure monetary, weighted-average costing and double-entry validation functions are covered by Jest unit tests.
- Local onboarding, business selection/profile updates, and customer, supplier, product, unit, and product-category create/update screens now use business-scoped SQLite repositories with audit records.
- Purchases, credit invoices, cash POS sales, quotations/conversion, payments/allocations, expenses, sales/purchase returns, refunds, account transfers, owner adjustments, stock adjustments/reconciliation/transfers, journal-backed reports, reminders and audit history are connected to local records.
- CSV import supports customers, suppliers, products and services with validation preview and atomic commit. CSV exports cover these records and financial listings. Documents, reports and party statements export as PDF on native and printable HTML on web.
- Workspace backup/restore exports unencrypted SQLite snapshots and validates schema, integrity, journals and inventory before replacement. Restore replaces all businesses and preferences after typed confirmation. PIN/biometric lock uses native secure storage; web has no app lock. Neither the database nor backups are encrypted.
- Jest passes 83 tests across six suites, including production services against Node SQLite; CPython's SQLite integration check covers six schema constraints. These checks do not verify native Expo bindings, biometric hardware, native sharing or airplane-mode execution.
- No cloud service or authentication credentials are required or configured.

## Run and verify

Use Node 22.13+ and npm. The SQLite service integration tests also require Node's built-in `node:sqlite` module (verified here on Node 26). Install dependencies with `npm ci`.

```sh
npm start
npm run typecheck
npx expo lint
npm test -- --runInBand
python scripts/check_local_schema.py
npm run export:web
```

`npm run android` / `npm run ios` starts Expo for a native target, but requires an installed compatible development build to test native SQLite. iOS builds require macOS or a remote build environment. A Metro/web preview is not evidence of SQLite persistence or airplane-mode operation.

## Architecture notes

- [Local database architecture](docs/LOCAL_DATABASE_ARCHITECTURE.md)
- [Schema and ERD](docs/DATABASE_SCHEMA.md) · [ERD source](docs/DATABASE_ERD.md) · [Migrations](docs/DATABASE_MIGRATIONS.md)
- [Money and rounding](docs/MONEY_AND_ROUNDING.md) · [Accounting](docs/ACCOUNTING_ENGINE.md) · [Inventory costing](docs/INVENTORY_COSTING.md)
- [Transaction workflows](docs/TRANSACTION_WORKFLOWS.md) · [Offline architecture](docs/OFFLINE_ARCHITECTURE.md)
- [Backup and restore](docs/BACKUP_RESTORE.md) · [Security](docs/SECURITY_ARCHITECTURE.md)
- [Future cloud migration](docs/FUTURE_CLOUD_SYNC_PLAN.md) · [Feature coverage](docs/FEATURE_COVERAGE.md) · [Test report](docs/TEST_REPORT.md) · [Known limitations](docs/KNOWN_LIMITATIONS.md)
- Existing UI documentation: [design system](docs/DESIGN_SYSTEM.md), [screen inventory](docs/SCREEN_INVENTORY.md), [UI architecture](docs/UI_ARCHITECTURE.md).

## Important safety notice

Phase 2 remains incomplete. Opening-balance migration, broader master-record/settings workflows, correction/cancellation workflows and native build QA remain outstanding. See the feature coverage and known limitations before using the app for real bookkeeping. Native restart, app-kill recovery, airplane mode, PDF sharing and biometric/lifecycle behavior require an installed device build.
