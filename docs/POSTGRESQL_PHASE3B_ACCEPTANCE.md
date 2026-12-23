# PostgreSQL Phase 3B acceptance

These runners use native PostgreSQL on `127.0.0.1` with synthetic fixtures. They do
not prove Supabase Auth, PostgREST, Storage HTTP transfers, signed URLs, or hosted
deployment behavior. Never apply `bootstrap-native.sql` to a Supabase project.

## Required acceptance

Run these commands only after all Phase 3B migration and SQL test authors have
finished their files. From the repository root in PowerShell:

```powershell
$runtime = 'C:\Users\Uzair M.Umair\AppData\Local\Temp\opencode\phase3a-pg17-a85c46b3d8ff'
$pgBin = Join-Path $runtime 'pgsql/bin'
$passwordFile = Join-Path $runtime 'postgres.pw'

# Creates two independent databases, applying migrations 001 through 008 in each.
./api/scripts/check-cloud.ps1 -PgBin $pgBin -PasswordFile $passwordFile -Port 55432

# Creates another database, commits historical data under 001 through 003,
# then applies 004 through 008 without resetting that database.
./api/scripts/check-cloud-upgrade.ps1 -PgBin $pgBin -PasswordFile $passwordFile -Port 55432

# Use a disposable database printed by a successful full-schema run above.
$database = 'tradebase_test_REPLACE_WITH_SUCCESSFUL_RUN_DATABASE'
./api/scripts/check-cloud-concurrency.ps1 -PgBin $pgBin -PasswordFile $passwordFile -Port 55432 -Database $database
./api/scripts/check-cloud-lifecycle-concurrency.ps1 -PgBin $pgBin -PasswordFile $passwordFile -Port 55432 -Database $database

npm test -- --runInBand
npm run lint
npm run typecheck
```

Both full-schema runners require exactly one migration for each prefix
`202612040001_` through `202612040008_`. Their explicit suite manifest is:

| Suite | Acceptance area |
| --- | --- |
| `ownership.sql` | Business ownership, membership and tenant access |
| `financial.sql` | Original financial parity, rejection, retry and immutability assertions |
| `storage.sql` | SQL metadata and Storage policy behavior |
| `security-catalog.sql` | Grants, RLS, functions and security catalog |
| `lifecycle.sql` | Archive/restore, versions, historical identity and access |
| `financial-expansion.sql` | Account, stock and supplier-credit expansion |
| `master-parity.sql` | Expanded masters, categories, units and preferences |
| `attachment-transfer.sql` | Attachment metadata/transfer authorization SQL |
| `reporting.sql` | Server reports and reconciliation |

A missing suite or migration fails preflight before database creation. There is
no automatic skip for unfinished Phase 3B coverage. `-BaselineOnly` is an explicit
001–003 diagnostic mode on `check-cloud.ps1`; it does not establish Phase 3B
acceptance. That mode exports the original bootstrap, all three migrations and
four SQL suites with `git show` from pinned commit
`954a8ad81716b5e3abf4f387c7cb015c74c4224a` into a unique directory under the approved
local `Temp/opencode` directory. It uses those exported files for both passes,
preserves their git blob bytes, and prints the retained directory. It never
overwrites workspace tests or mixes historical migrations with updated tests.
Git and the pinned commit must be available; export failure stops before any
database is created. Original financial and application tests must remain present.

## Incremental upgrade assertions

The upgrade runner commits a business, owner, customer, supplier, warehouse and
product using the original schema. Through the authenticated command boundary it
commits cash setup, an owner contribution, a purchase, an invoice and an allocated
receipt. It snapshots every existing field in all twelve original financial
tables before applying the additive migrations.

After upgrading it verifies exact row counts and the value of every original
financial field. Added columns are allowed; changes to original fields are not.
This includes operation payloads/results, journal amounts, dates, actors,
documents, allocations, balances and movements. It separately verifies:

- Existing cash journal lines resolve to the original financial account, and
  noncash lines have no financial-account attribution.
- Historical stock remains exactly `8000` quantity milli and `8000` value minor;
  historical cash remains `101000` minor.
- A committed contribution retry returns its original JSON result.
- A new bank account and transfer work after upgrade, and the server trial
  balance has a zero difference. These smoke writes run in a rolled-back
  transaction so the committed historical fixture remains inspectable.
- All nine SQL suites pass on the upgraded database.

## Concurrent-session assertions

The original concurrency runner requires observed overlapping PostgreSQL
backends, including a lock wait blocked by the first worker. It checks inventory
contention and identical-operation retries, then verifies exact committed counts,
rollback, journal balance, stock reconciliation and actor identity.

The lifecycle concurrency runner adds two independent-session cases using the
004 RPC contract:

1. A business archive holds its transaction open while an expense worker blocks
   on its lock. After archive commit the expense must exit with SQLSTATE `55000`
   and `Business is archived`.
2. After restoring the business, a customer archive holds its transaction open
   while an invoice worker blocks. After archive commit the invoice must exit
   with SQLSTATE `23514` and `Active party required`.

The runner fails if it cannot observe the actual blocker/waiter relationship. It
then checks that both rejected attempts left no operation, document or stock
write; initial operation/journal counts and cash are unchanged; and lifecycle
audit rows, actor and versions are exact. It retains its generated SQL under the
approved local `Temp/opencode` directory for inspection.

## Safety and runtime

The runners hard-code loopback and generate new `tradebase_test_...` databases.
The concurrency runners accept only that disposable naming prefix. No runner
accepts a hosted URL, resets an existing database, drops retained databases,
changes PATH or installs a service. Passwords are loaded from a file into the
child-process environment and never printed. Previous password, connection
timeout and PostgreSQL options are restored on exit. Failure stops the run;
created databases are retained for inspection.

The approved PostgreSQL 17 runtime was restarted using `pg_ctl` with
`-h 127.0.0.1 -p 55432`; its new server log is
`$runtime/phase3b-postgres.log`. It is intentionally left running for the lead
session.

## Evidence recorded by this implementation session

Final lead acceptance on 2026-12-04 passed **all eight migrations and all nine SQL suites twice**, in `tradebase_test_a373faeed119_1` and `tradebase_test_a373faeed119_2`. Both final contention runners also passed: original inventory/idempotency contention on `_2`, and lifecycle archive/posting contention on `_1`, with observed backend blocking and exact rollback/count/balance/actor assertions. Lifecycle fixture SQL is retained in `Temp/opencode/phase3b-lifecycle-695d044ea69b47f89a527efcb8575e03`.

The final finance author independently passed the complete historical upgrade plus all nine suites in `tradebase_test_upgrade_3a59e238a24f`. The lead's final application run passed **223 tests in 18 suites**, clean lint/typecheck and production web export. Earlier intermediate failures recorded below were resolved before these final runs. Hosted service checks remain separate in [HTTP acceptance](CLOUD_HTTP_ACCEPTANCE.md).

The lead subsequently reran the complete incremental upgrade independently in `tradebase_test_upgrade_4a7d11b838df`: committed pre-004 financial rows/fields, original retries, cash attribution, exact stock/cash totals, new bank transfer and balanced trial-balance report, and all nine upgraded acceptance suites passed. This database is retained for inspection.

On 2026-12-04, a frozen copy of migrations, tests and runners from `954a8ad` was
materialized under:

```text
C:\Users\Uzair M.Umair\AppData\Local\Temp\opencode\phase3a-pg17-a85c46b3d8ff\phase3b-baseline-7348bfe5
```

| Check | Recorded result |
| --- | --- |
| Frozen 001–003 migration/SQL acceptance, pass 1 | PASS: `tradebase_test_3a209432d3e0_1` |
| Frozen 001–003 migration/SQL acceptance, pass 2 | PASS: `tradebase_test_3a209432d3e0_2` |
| Frozen inventory and identical-retry concurrent sessions | PASS on `tradebase_test_3a209432d3e0_2`, including observed blocking and final assertions |
| Updated runner with explicit `-BaselineOnly`, both passes | PASS: `tradebase_test_073d32e0c255_1` and `tradebase_test_073d32e0c255_2` |
| Pinned `-BaselineOnly` after workspace ownership/storage suites were adapted | PASS twice: `tradebase_test_af58fb34125f_1` and `tradebase_test_af58fb34125f_2`; all eight exports match pinned git blobs byte-for-byte; all five workspace harness/test hashes unchanged |
| PowerShell parser, all three owned runners | PASS |
| Missing Phase 3B suite preflight | Correctly rejected missing `attachment-transfer.sql` before database creation while its author was still working |
| Application Jest run during parallel implementation | PASS: 16 suites, 202 tests (`npm test -- --runInBand`); no tests removed by this task |
| Fresh application lint and typecheck after upgrade/concurrency checks | PASS: `npm run lint` with no warnings; `npm run typecheck` with no errors |
| Full 001–008 clean SQL runs | Final lead PASS twice: `tradebase_test_a373faeed119_1` and `_2` |
| Incremental upgrade fixture, original rows/fields and exact stock/cash totals | PASS on fresh `tradebase_test_upgrade_1302bf2ba83d`, including historical retry, cash attribution, new bank transfer and trial balance |
| SQL suites on upgraded database | Final PASS: all nine suites in `tradebase_test_upgrade_3a59e238a24f`; the earlier reporting assertion was updated to recognize valid committed quantity-only movements |
| Inventory and identical-retry concurrency after 001–008 upgrade | PASS on `tradebase_test_upgrade_1302bf2ba83d`, including observed blocking and final assertions |
| Lifecycle concurrent-session execution after 001–008 upgrade | PASS on `tradebase_test_upgrade_1302bf2ba83d`, both observed archive/posting races and all final assertions |

The frozen SQL run log is `phase3b-baseline-7348bfe5/baseline.log`; the updated
baseline runner log is `$runtime/phase3b-runner-baseline.log`; the incremental
upgrade run log is `$runtime/phase3b-upgrade.log`. The reproducible pinned
baseline run log is `$runtime/phase3b-pinned-baseline.log`, with its eight exports
retained under the approved temp directory in
`phase3b-baseline-d1230642f48c43aea7448c557f700495`. The lifecycle race SQL is
retained under the approved temp directory in
`phase3b-lifecycle-285a4a13fcb54cefa1f4e44a951b86ec`. A running server,
file presence or parser success must not be reported as full Phase 3B acceptance.

An earlier intermediate application check encountered attachment-test warnings
and type errors while that author was still editing. Both fresh lint and
typecheck runs subsequently passed. The lead should still run the final checks
after the remaining SQL revisions finish; the previously reported 179-test
baseline does not substitute for final Phase 3B acceptance.
