# TradeBase

TradeBase is an Expo / React Native mobile business-management application. The existing emerald-and-white interface is being retained while local-first functionality is added in `feature/local-functionality`.

## Current implementation status

- Expo SDK 58 / React Native 0.88.1 / TypeScript 6; npm is the package manager.
- `expo-sqlite` is initialized on native startup as `tradebase.db`; schema version 2 is migrated transactionally.
- Database schema includes business-scoped customers, suppliers, catalog, stock, sales and purchase documents, payment allocations, journals, audit events, operations and document numbering.
- Pure monetary, weighted-average costing and double-entry validation functions are covered by Jest unit tests.
- CPython's SQLite integration check exercises migration SQL constraints. This is not a native Expo build/device verification.
- Existing screens still use the phase-one in-memory fixtures and must not yet be used for real bookkeeping. Screen-to-repository integration, posting workflows, backup/restore and offline native runtime verification remain incomplete.
- No cloud service or authentication credentials are required or configured.

## Run and verify

Use Node 22.13+ and npm. The SQLite service integration tests also require Node's built-in `node:sqlite` module (verified here on Node 26). Install dependencies with `npm ci`.

```sh
npm start
npm run typecheck
npx expo lint
npm test -- --runInBand
python scripts/check_local_schema.py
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

The current feature screens have not yet been connected to the local repositories. Do not enter actual customer or financial data until that integration, transaction workflow testing, backup/restore, and native build QA are completed.
