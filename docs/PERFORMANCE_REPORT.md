# Local SQLite performance measurements

## Scope

Evidence status on **2026-12-04**: the application now registers schema **6** (periods 4, managed attachments 5, product variants 6). The full measurement below is a **historical schema 3 baseline**, not a measurement of the final Phase 2D tree. A later schema 4 run measured the optimized report query; its results are summarized below and detailed in [REPORT_QUERY_PERFORMANCE.md](REPORT_QUERY_PERFORMANCE.md). No schema 6 full-workload benchmark or native-device performance result is claimed.

This benchmark measures production database migrations, services, dataset loaders and selectors on a Windows host using Node's SQLite implementation. It does not measure Android/iOS, Expo's native bridge, Hermes, React rendering, input latency, startup bundling, or file sharing. No mobile throughput or latency claim follows from these numbers.

The opt-in workload lives in `scripts/benchmark-local.measure.js`, with a separate configuration in `scripts/benchmark-local.jest.cjs`. Its filename does not match the default Jest suite. No production service, schema or application database is modified. Each run creates a new `tradebase-performance-*` temporary directory under the approved temporary `opencode` directory and removes its own database and snapshots afterward, including when assertions fail.

## Reproduce

Use the already-installed project dependencies and Node with `node:sqlite` support. Run from the repository root:

```powershell
# Full workload: 1,000 customers, products, invoices and receipts PER business.
node node_modules/jest/bin/jest.js --config scripts/benchmark-local.jest.cjs --runInBand --no-cache

# Optional smaller diagnostic run; do not compare it directly to the full run.
$env:TRADEBASE_BENCHMARK_ROWS = '100'
node node_modules/jest/bin/jest.js --config scripts/benchmark-local.jest.cjs --runInBand --no-cache
Remove-Item Env:TRADEBASE_BENCHMARK_ROWS
```

To retain machine-readable results, set `TRADEBASE_BENCHMARK_OUTPUT` to a new output file before invoking the command. The script refuses to overwrite an existing file. Without it, JSON results are printed. Clear either benchmark environment variable when finished if it was set in the interactive shell. The script accepts 1–1,000 rows per entity per business and has a ten-minute timeout. Default Jest discovery was checked to exclude the benchmark.

## Workload and adapter

Two synthetic businesses use identical master names/SKUs with independent IDs. Each has 1,000 customers and 1,000 tracked products imported through production `previewImport` and `commitImport`, plus one supplier created through the master-data service. Purchases receive two units of every product at a cost of 5,000 minor units per unit, in batches of 100 purchase lines. Each product is then sold once on a one-line credit invoice for 10,000 minor units, with a 5,000-minor-unit receipt allocated to that invoice. Purchases are dated January 1, 2026; invoices/receipts span February in nondecreasing date order. Every customer retains half the invoice balance. No fake financial or stock SQL is used.

The adapter replaces Expo SQLite transport with a file-backed `DatabaseSync` connection, preparing each SQL statement on demand and exposing the async methods expected by production code. Production foreign keys, WAL setup, migrations, serialized transaction queue, journals, allocations, snapshots and integrity checks run unchanged. Serialization uses Node SQLite's backup API and a temporary file; deserialization writes a temporary candidate file. This differs from Expo's native serialization/deserialization path, so backup times include this adapter's extra filesystem work. UUIDs use Node crypto. Native file delivery is replaced with a function that throws if used; restore is not performed.

Measurement uses `performance.now()` around awaited calls. Repeated samples run sequentially against the same database without forced cache clearing or forced garbage collection. Initialization measures first database open/migrations after Jest and module loading, excluding test-runner startup and transformation. “First” dataset/report/search calls are first calls to those functions at that measurement point, not cold OS-cache measurements. Dataset loading already generates notifications and warms some selectors before the first global search.

The benchmark asserts exact entity counts, selected-business invoice/customer references, balanced journals, expected revenue/profit/cash/stock value, the accounting equation, a clean workspace integrity report, and a backup preview containing both businesses. These checks validate the measured workload rather than substituting for broader acceptance tests.

## Historical schema 3 baseline results

The run uses Node v26.13.0 on Windows 10.0.26300, x64, an AMD Ryzen 5 4500U with six logical processors, approximately 5.87 GiB total system RAM, and Node SQLite 3.54.0. This is a shared working tree based on `02c7b4f` with concurrent uncommitted application changes; the commit alone does not identify the complete measured source state.

Completed on **2026-12-04 at 08:01:15 UTC**. The opt-in suite passed in **361.994 seconds** (one measurement test). The database used schema version **3**, WAL, `synchronous=2` (FULL), and 4,096-byte pages. No SQLite tuning was applied for the benchmark.

Final workspace counts:

| Records | Workspace count |
| --- | ---: |
| Businesses | 2 |
| Customers / tracked products | 2,000 each |
| Invoices / invoice lines | 2,000 each |
| Payments / payment allocations | 2,000 each |
| Purchases / purchase lines | 20 / 2,000 |
| Journal entries / journal lines | 4,020 / 12,040 |
| Stock movements / stock balances | 4,000 / 2,000 |
| Operations / audit rows | 4,028 each |

All timings below are **milliseconds**, with range representing the observed minimum–maximum. For an even sample count, the harness reports the upper middle sample as `medianMs`, rather than averaging the middle pair. Repeated posting samples span a growing database; they are not repeated execution of one idempotent operation.

| Operation | Samples | First | Middle sample | Range |
| --- | ---: | ---: | ---: | ---: |
| Empty database open and migrations | 1 | 48.84 | 48.84 | — |
| Both business datasets, first load | 1 | 773.76 | 773.76 | — |
| Both business datasets, repeated load | 5 | 615.73 | 615.73 | 582.75–686.69 |
| One business dataset, repeated load | 5 | 288.90 | 288.90 | 281.22–293.00 |
| One-business full-year financial report, first | 1 | 18,103.97 | 18,103.97 | — |
| One-business full-year financial report, repeated | 5 | 19,481.79 | 19,481.79 | 17,833.46–29,960.53 |
| Workspace integrity scan | 3 | 24,324.52 | 19,373.76 | 15,307.06–24,324.52 |
| Workspace backup creation, including validation | 3 | 15,615.40 | 14,888.16 | 14,624.25–15,615.40 |
| Existing backup validation/preview | 3 | 27,673.80 | 27,673.80 | 15,343.65–29,921.64 |

CSV preview validates 1,000 rows before insertion; commit revalidates and imports those rows in one transaction. Business 2 follows business 1 with warmed modules but more workspace data; differences are observations, not proof of a cache effect.

| CSV operation, 1,000 records | Samples | Business 1 middle / range | Business 2 middle / range |
| --- | ---: | ---: | ---: |
| Customer preview | 3 each | 29.43 / 22.25–58.67 | 9.18 / 8.98–9.47 |
| Customer commit | 1 each | 341.78 | 111.05 |
| Product preview | 3 each | 21.79 / 20.48–30.29 | 12.77 / 12.35–25.01 |
| Product commit | 1 each | 232.16 | 103.02 |

Business creation took 13.09 and 4.13 ms. Ten 100-line purchases per business took 411.13 and 305.60 ms in total. The 1,000 invoice/receipt pairs took 17,927.55 and 22,582.23 ms per business, including loop overhead. Individual production posting calls were measured separately inside those batches:

| Posting operation | Samples | Middle sample | Range |
| --- | ---: | ---: | ---: |
| Business 1 invoice | 1,000 | 7.55 | 4.23–87.64 |
| Business 1 partial receipt | 1,000 | 7.36 | 3.98–44.58 |
| Business 2 invoice | 1,000 | 9.77 | 2.60–125.98 |
| Business 2 partial receipt | 1,000 | 10.99 | 2.60–90.65 |

The first production `globalSearch(singleDataset, 'customer')` took **131.52 ms**, including metadata computation for matching customers. Repeat query timings use the same dataset object. `SKU-0000` exercises SKU matching in the production selector; the title-only screen expression does not search SKU fields and returns no matches for that query. These are different search semantics, not equivalent implementations.

| Search computation | Samples | Middle sample | Range |
| --- | ---: | ---: | ---: |
| Production selector, `customer` | 10 | 14.45 | 10.60–21.79 |
| Production selector, `product` | 10 | 2.77 | 2.32–17.01 |
| Production selector, `SKU-0000` | 10 | 2.48 | 2.10–3.09 |
| Production selector, no match | 10 | 1.85 | 1.82–2.10 |
| Copied screen expression, `customer` | 10 | 0.72 | 0.60–1.71 |
| Copied screen expression, `product` | 10 | 0.52 | 0.39–0.61 |
| Copied screen expression, `SKU-0000` | 10 | 0.39 | 0.38–2.17 |
| Copied screen expression, no match | 10 | 0.40 | 0.35–0.56 |

The validated workspace snapshot was **26,996,736 bytes (25.75 MiB)**, already **80.46% of the 32 MiB database limit**, which still applies within the current complete archive format. Both businesses' datasets serialized to **9,051,443 JSON bytes (8.63 MiB)**. Neither size is a mobile heap estimate, and no linear capacity extrapolation was tested. Backup creation and preview succeeded; the integrity report had `ok: true` and no issues. The report assertions confirmed, per business, revenue of 10,000,000 minor units, profit/cash/remaining stock value of 5,000,000 minor units each, equal debits and credits, and assets equal liabilities plus equity.

Node process RSS was 301.12 MiB before the workload and 166.46 MiB after it; heap used was 175.30 and 112.62 MiB respectively. External memory rose from 7.09 to 32.81 MiB. The lower final heap/RSS reflects uncontrolled garbage collection and process/runtime behavior; it must not be interpreted as the workload freeing that much application data or as proof of low peak memory. No memory baseline subtraction or peak sampling was performed.

Raw samples and environment metadata were retained on the measurement host at `%LOCALAPPDATA%\Temp\opencode\tradebase-performance-20261204-run1.json`; the isolated synthetic database was cleaned up after the suite. The report preserves the principal figures without requiring access to that temporary artifact.

## Later report-query evidence and current browser scope

The later full-workload run completed on **2026-12-04 at 08:51:54 UTC**, passing its measurement test in **351.371 seconds** with schema **4** and the same workload/harness. The first complete report took **201.46 ms**; five repeated reports had a median of **174.87 ms**, range **142.85–291.79 ms**. Production report SQL now aggregates business-scoped journal lines before joining accounts. Focused old/new query comparisons, equality assertions and query-plan checks are documented in [REPORT_QUERY_PERFORMANCE.md](REPORT_QUERY_PERFORMANCE.md). The shared tree and concurrent host work changed between full runs, so these observations are not a controlled attribution of every timing difference.

The later run still measured **48.9–68.2 seconds** per workspace integrity call and **14.0–23.3 seconds** per backup creation/preview call. Faster reports do not establish improved scan/backup latency. The historical report table above must not be read as current report-service timing.

The current schema 6 production browser scenario on port **8083**, business **Phase2D Restore Acceptance**, downloaded a **750,756-byte encrypted archive** with one managed **747-byte image**. It completed authenticated preview, confirmed workspace replacement, hard navigation/reload and restored attachment download/hash verification. Its portable-baseline restored accounting result was assets **124,500**, liabilities **16,000**, equity **108,500**, delta **0**, with a clean health check. A single-byte ciphertext tamper failed authentication with the correct key. Latest local recovery preview showed **758,803 bytes**, schema **6**, one business and one attachment; confirmed restoration and a hard navigation recovered the post-export **234** expense, producing two expenses totaling **1,734**. The lead's subsequent portable-baseline re-restore is pending. This is functional runtime evidence only: no export/restore/recovery/health latency or peak memory was timed. See [TEST_REPORT.md](TEST_REPORT.md) for inputs and verification boundaries.

## Follow-up priorities supported by these runs

Integrity checks and snapshot validation remain the clearest measured latency concerns. They deserve per-query profiling and query-plan inspection before claiming readiness for larger histories. Report-query optimization has separate follow-up evidence; neither run establishes production native timing or final schema 6 performance. No product limits were increased by these measurements.

Integrity/backup operations also use the shared queue, so long operations can delay other database work even if a progress label is displayed. On this adapter the SQL executes synchronously in Node; the benchmark does not model the native thread/bridge scheduling that determines mobile responsiveness. The health panel's asynchronous effect passed lint unchanged; that confirms the React hook pattern, not scan latency or main-thread behavior on a device.

The 25.75 MiB snapshot is a separate capacity concern: assess storage growth and the existing backup limit with more varied workloads before increasing supported business/history sizes. Keep actual physical-device measurements and large-history query improvements as subsequent work. This run changes no product limits.

## Architectural implications and limits

`loadDatasets` materializes every supplied business's complete dataset in sequence within a read transaction. It retains customers, products, invoice and purchase lines, payments/allocations, stock movements, ledger data, activity/audit data and derived notifications. The application uses these snapshots rather than paging records from SQLite per screen. Loading one business and loading both businesses are measured separately; neither is a database-only query because mapping and notification/selector computation are included.

Some loader paths repeatedly filter all line rows for each document and find catalog rows for each product. Growing history can therefore increase JavaScript work faster than a simple row count implies. Selector memoization is keyed by dataset object identity; replacing a snapshot discards its effective cache reuse. Timings from repeat searches over the same object must not be treated as equivalent to the first search after every refresh.

`globalSearch` is a production selector that searches seven record groups and computes result metadata. The current `WorkspaceScreen` instead constructs and filters title-only customer/product/invoice rows inline. The harness measures both: the latter is an explicitly copied computation microbenchmark, not a mounted screen or an exported service. Neither measurement includes list layout or rendering. Result caps in `globalSearch` limit displayed rows but do not avoid all matching/metadata work.

Reports return a full period ledger alongside aggregates. Backup validation checks the full workspace, including business control reconciliations; it is not just a header read. Repeated scans/previews can compete with ordinary reads/writes on the shared connection. This run does not simulate concurrent interaction, long-running contention, low storage, or memory pressure. Backup creation is also bounded by the application's 32 MiB limit, which is not removed by this benchmark.

The fixture covers stock purchases, credit sales and partial receipts with one invoice line and one allocation each. It does not cover thousands of lines per invoice, returns/corrections, attachments, long notes, encrypted backup envelopes, or years of varied activity. Process memory readings include Jest, transpilation, loaded modules, multiple dataset samples and selector caches; they are not mobile heap budgets or peak measurements. Serialized JSON size is an indicator of snapshot payload only, not actual heap usage. Shared-host scheduling, filesystem caching and garbage collection affect timing variation. No performance threshold or regression gate is asserted from this single host run.
