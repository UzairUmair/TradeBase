# Test report

## Executed in this workspace

Latest results: TypeScript passes; Jest passes 58 tests across four suites; Python SQLite passes six tests. Expo lint finishes with zero errors and three warnings in existing localization/fixture files. Jest integration uses Node's built-in `node:sqlite` (available in this workspace's Node 26) behind an Expo transport adapter. The integration suite requires a Node release that supplies `node:sqlite`.

The production business, capital and journal reversal services are exercised against real SQLite. Coverage includes atomic defaults, concurrent operation retries, exact reversal, duplicate reversal rejection, cross-business financial-account rejection, invalid-date rollback, sequence rollback and reads waiting for unfinished writes. This remains distinct from testing Expo's native bindings.

- Jest unit tests: financial functions cover integer currency parsing/formatting, deterministic allocations, tax-exclusive/inclusive calculations, outstanding balance, partial returns, weighted-average receipt/issue, journal balancing/reversal, and trial balance. The existing fixture tests are also still present.
- Python standard-library SQLite integration tests (`python scripts/check_local_schema.py`): execute the current migration SQL with foreign keys enabled; verify schema integrity, cross-business customer FK rejection, business-scoped SKU uniqueness, journal posting balance/immutability, and return quantity limits.
- TypeScript check (`npm run typecheck`) and Expo lint (`npx expo lint`) are run before changes are declared stable.

## Not executed / not proven

- No installed Android/iOS development build or physical device is available in this workspace. Expo SQLite native open, close/reopen persistence, app-kill recovery, airplane mode, native file sharing/PDF, biometric APIs, SQLCipher, and local attachment persistence are not verified.
- Python SQLite tests validate SQL semantics, not Expo's native bindings or app workflow services.
- Required 6-transaction acceptance scenario is not implemented as a persistent SQLite service integration test. Do not treat the pure cost/invoice tests as passing that acceptance criterion.
- No Maestro/E2E test or device restart test was executed.
