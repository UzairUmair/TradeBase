# TradeBase

TradeBase is a local-first Expo and React Native business-management application. The app stores workspace data in SQLite and uses Firebase sign-in with a Cloudflare Worker, Neon and private R2 for configured cloud features. See the [current development checkpoint](docs/CURRENT_CHECKPOINT.md) for verified release scope.

## Repository layout

| Folder | Contents |
| --- | --- |
| `app/` | Expo Router routes and layouts |
| `src/` | Client UI, SQLite, business logic, and client-side authentication and sync |
| [`api/`](api/README.md) | Worker API, Neon SQL, and legacy Supabase migrations and functions |
| `modules/` | Local native Expo modules |
| `assets/` · `design-references/` | App assets and design references |
| [`scripts/`](scripts/README.md) | App tooling, browser checks and sign-in tests |
| [`docs/`](docs/README.md) | Documentation by topic, release history and verification evidence |

## Local application foundation

- Expo SDK 58 / React Native 0.88.1 / TypeScript 6; npm is the package manager.
- `expo-sqlite` is initialized on app startup as `tradebase.db`; schema upgrades are defined in [the migration chain](src/database/migrations.ts). Web SQLite uses Metro/WebAssembly and cross-origin isolation headers. Browser checks have verified onboarding, catalog persistence, stock adjustment, and CSV customer import across full page loads.
- Database schema includes business-scoped customers, suppliers, catalog, stock, sales and purchase documents, payment allocations, journals, audit events, operations and document numbering.
- Pure monetary, weighted-average costing and double-entry validation functions are covered by Jest unit tests.
- Local onboarding, business selection/profile updates, and customer, supplier, product, unit, and product-category create/update screens now use business-scoped SQLite repositories with audit records.
- Purchases, credit invoices, cash POS sales, quotations/conversion, payments/allocations, expenses, sales/purchase returns, refunds, account transfers, owner adjustments, stock adjustments/reconciliation/transfers, journal-backed reports, reminders and audit history are connected to local records.
- CSV import supports customers, suppliers, products and services with validation preview and atomic commit. CSV exports cover these records and financial listings. Documents, reports and party statements export as PDF on native and printable HTML on web.
- Workspace backup/restore exports unencrypted SQLite snapshots and validates schema, integrity, journals and inventory before replacement. Restore replaces all businesses and preferences after typed confirmation. PIN/biometric lock uses native secure storage; web has no app lock. Neither the database nor backups are encrypted.
- Jest covers the application and SQLite services, and the Python check covers schema constraints. See the development checkpoint for installed-device evidence.

## Run and verify

Use Node 22.13+ and npm. The SQLite service integration tests also require Node's built-in `node:sqlite` module (verified here on Node 26). Install dependencies with `npm ci`.

```sh
npm start
npm run typecheck
npx expo lint
npm test -- --runInBand
npm ci --prefix api/worker
npm run test:api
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
