# Financial report query follow-up

The original full-workload results in `PERFORMANCE_REPORT.md` recorded 17.8–30.0-second repeated reports. `reportService.ts` now aggregates journal lines for the selected business before joining the account list. It retains empty accounts, account-code ordering, the posted-state/date filters, integer minor-unit sums, and the existing full ledger query and its `transaction_date, created_at, journal rowid, line rowid` ordering.

## Query plan evidence

The original compound outer join materializes `(journal_lines JOIN journal_entries)` without a business predicate inside that join. On Node SQLite 3.54.0 its plan includes:

```text
MATERIALIZE (join-1)
SCAN j
SEARCH l USING INDEX journal_party_control (business_id=?)
```

The lines lookup can repeatedly visit a business's lines for each journal while constructing a workspace-wide intermediate result. Adding a business predicate only to the outer accounts table does not constrain that materialization.

The replacement aggregates by account with `WHERE l.business_id=?` inside the subquery. Its observed plan includes:

```text
MATERIALIZE t
SEARCH l USING INDEX journal_lines_account (business_id=?)
SEARCH j USING INDEX sqlite_autoindex_journal_entries_2 (business_id=? AND id=?)
```

The account list then joins the small aggregate by account ID. Existing indexes support this plan; this report optimization requires no schema migration or new index.

## Focused reproduction

```powershell
node node_modules/jest/bin/jest.js src/services/__tests__/report.performance.test.js --runInBand --no-cache
```

The focused test runs production migrations and production report SQL through a Node in-memory SQLite adapter. It creates two businesses, 1,000 journal entries per business, and six lines per entry: 2,000 entries and 12,000 lines across the workspace. The fixture includes drafts, dates before/within/after the requested period, zero-activity accounts, tied timestamps, and different account types. Journals are balanced and pass production posting triggers. This is a SQL fixture, not the purchase/invoice/payment workload from the original report.

Assertions compare every trial/period balance row with the original query, check the accounting equation, compare every ledger ID with the original ordering expression, check business isolation and repeated complete report equality, and require an indexed business-scoped journal-line lookup in `EXPLAIN QUERY PLAN`. Timings are printed for observation; the test does not enforce a host-dependent latency threshold.

The measured run on 2026-12-04 used Node v26.13.0, SQLite 3.54.0, Windows 10.0.26300 and an AMD Ryzen 5 4500U. The original trial-balance query alone took **3,568.53 ms**, while the optimized complete report's first call took **51.75 ms**. Five subsequent complete reports took **35.81, 38.51, 36.14, 35.59, and 35.64 ms** (median **35.81 ms**). Complete-result equality assertions run outside these timing intervals. These measure different amounts of work: the optimized figure includes both balance queries, stocks, party balances, the ledger and cash flows. They establish the effect of the query shape on this fixture, not an equivalent comparison with the original file-backed service benchmark. Other validation tasks were running concurrently.

A rerun with the final query-plan assertions, while the full workload and repository checks ran concurrently, measured **9,258.60 ms** for the original balance query, **137.03 ms** for the first optimized complete report, and repeated complete reports of **117.48, 100.32, 146.04, 132.90, and 137.01 ms** (median **132.90 ms**). Both runs passed with the same query plans. Shared-host contention materially affects the absolute timings.

The existing posting/correction regression suites passed **54 tests**, including opening settlements, corrections/reversals, cash, stock, and date-range reporting. None of these host measurements represents native Android/iOS bridge or UI latency.

## Existing full-workload benchmark

The existing benchmark scripts were run unchanged at their default workload of 1,000 customers, products, invoices and receipts per business. The run completed on **2026-12-04 at 08:51:54 UTC**, passed its measurement test in **351.371 seconds**, and retained **4,020 journal entries / 12,040 journal lines** across two businesses. Its report measurements were:

| Report call | Earlier recorded run (ms) | Optimized run (ms) |
| --- | ---: | ---: |
| First complete report | 18,103.97 | 201.46 |
| Five repeated complete reports, median | 19,481.79 | 174.87 |
| Repeated complete reports, minimum–maximum | 17,833.46–29,960.53 | 142.85–291.79 |

Optimized repeated samples were **291.79, 178.33, 142.85, 168.46, and 174.87 ms**. The benchmark passed expected revenue, profit, cash, stock value, balanced journal, accounting equation, business isolation, integrity and backup-preview assertions. The retained machine-readable artifact is `%LOCALAPPDATA%\Temp\opencode\tradebase-report-optimized-20261204.json`.

This uses the same host, Node/SQLite versions, workload and unmodified harness as the earlier run. The shared working tree continued changing concurrently, however: the optimized artifact reports schema **4**, while the original report recorded schema **3**. Concurrent validation and other agents also affected host scheduling. These are observed runs rather than a controlled attribution of every timing difference to this patch; the focused old/new SQL comparison and query plans provide the isolated evidence for the query change.

The full benchmark still spent **48.9–68.2 seconds** per workspace integrity call and **14.0–23.3 seconds** on backup creation/preview calls. Those paths are outside this report-service change. No improvement in their latency, native mobile responsiveness, or supported history capacity is implied by the faster report.
