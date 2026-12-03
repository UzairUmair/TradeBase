# Transaction workflow contracts

## Atomic operation pattern

Every consequential write should use a caller-generated UUID operation ID and `inWriteTransaction`:

1. Look up an operation ID in the active business. If completed, return its saved result. If in progress, do not create another transaction. Reject reuse for another action.
2. Validate active-business ownership, foreign references, document state, money/quantity, and stock.
3. Insert an operation record in `started` state.
4. Write immutable document snapshots, allocations/movements, journal entries and lines, audit/activity records, and document sequence changes.
5. Post the balanced journal and mark operation completed with result metadata.
6. Commit. PDF/document generation happens after commit and may be retried without reposting.

The operation table and audit helper exist. Business creation, owner capital contribution, and journal reversal use atomic transactions. Invoice, quotation conversion, purchase, payment, expenses, returns, and transfer posting services have not yet been implemented.

## Draft and finalization

Invoice/quotation/purchase drafts must have no inventory or ledger effect. Finalization allocates official numbers atomically, snapshots business/customer/item values, applies stock and accounting postings once, and stores received/paid payments as separately allocated records. Overdue is a derived view based on due date and outstanding amount, not a stored payment status.

Finalized financial values must not be silently edited. Corrections use cancellation/reversal/credit-note/return transactions. Cross-business references must fail before persistence and are additionally restricted by composite database foreign keys wherever possible.
