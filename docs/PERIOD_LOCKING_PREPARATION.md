# Period locking: proposed minimum policy

Preparation only. No period lock, schema change, or posting restriction is implemented by this document. Database health checks detect selected inconsistencies; they do not close accounting periods.

## Current enforcement inspected

`src/services/postingSupport.ts` validates transaction dates and business availability in `startPosting`, after returning a stored result for a completed operation. `src/repositories/journalRepository.ts` validates the date again when posting journals. Neither checks a closed-through date. `assertStockDate` prevents posting before a later stock movement for the same item and warehouse, which is a costing constraint rather than an accounting period lock.

`src/services/correctionService.ts` dates reversal journals and stock movements with the correction date and prevents corrections from preceding originals/dependent activity. It also changes original source-document states. Period protection must therefore consider both dated ledger entries and any historical reports derived from mutable source states.

## Proposed policy for a future implementation

- Keep one inclusive closed-through calendar date per business, in the same `YYYY-MM-DD` convention as transaction dates. Reject a new financial or stock effect whose transaction date is on or before that date. A different business's close must have no effect. Wall-clock timestamps and device time zones must not choose the posting date implicitly.
- Enforce inside the same serialized write transaction as the posting, before allocating document numbers or changing financial/stock records. Read the authoritative persisted setting for every attempt. A UI date restriction alone is insufficient. Keep a journal-level guard as defense for direct repository callers, plus service guards for zero-value openings, stock-only movements and other workflows that can bypass journals.
- Preserve idempotency: a completed operation returns its original result even if its date was closed after it succeeded. An incomplete/new operation must pass the current period check; failures roll back completely. Never create a new operation ID merely to bypass a rejection.
- Cover invoices, purchases, payments and allocations, expenses, transfers, owner contributions/withdrawals, opening balances, returns/refunds, stock adjustments/transfers, journal reversals and business corrections. Draft edits may remain available only if they cannot affect posted balances, allocations, valuation, or historical reports.
- Preserve original postings when correcting a closed period. Prefer a supported compensating entry dated in an open period, retaining the original date, source link and correction reason. Do not allow a later correction date to bypass existing funds, party-credit, stock-dependency or costing constraints. If cancellation/source-state updates would restate a closed-period report, block that workflow until reports can preserve the historical result. Do not advertise all current corrections as safe across a close.
- Closing requires explicit confirmation of business and inclusive cutoff, reconciliation and a verified recoverable backup. Check database integrity first, while recognizing that integrity checks alone cannot prove reconciliation. Apply close validation and persistence atomically with respect to postings. The minimum initial implementation allows only advancing the cutoff. Reopening requires a separately designed authorization and audit workflow; no silent override.
- Audit cutoff changes with business, prior/new cutoff, timestamp, reason, and an actor identity appropriate to the local app. The existing local app lock is not an administrator role or a tamper-proof authorization system. Do not claim protection against direct file edits or replacement of the database.
- Treat restore/import as replacement of policy and history together. A restored older snapshot can roll back a close; it must not be described as preserving a newer lock automatically. Define preview, confirmation, consistency validation, and rollback behavior before supporting this with period locking.

## Required validation before enabling

Test the cutoff day, the following day, invalid/leap dates, independent businesses, and closing concurrently with a queued posting. Verify completed retries succeed without duplicate effects and rejected attempts leave no journal, movement, sequence, allocation or audit side effects. Exercise zero-value entries and direct journal callers, plus closed-period corrections with stock/funds dependencies. Capture reports before closing and after allowed open-period corrections to prove closed-period figures remain unchanged. Cover restore/restart persistence and missing or malformed lock settings explicitly; do not silently treat malformed persisted policy as unlocked.

Persisted policy representation, authorization, report semantics and restore rules remain design decisions for a future scoped implementation. No additional schema is proposed here.
