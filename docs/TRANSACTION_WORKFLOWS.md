# Transaction workflow contracts

## Atomic operation pattern

Every consequential write should use a caller-generated UUID operation ID and `inWriteTransaction`:

1. Look up an operation ID in the active business. If completed, return its saved result. If in progress, do not create another transaction. Reject reuse for another action.
2. Validate active-business ownership, foreign references, document state, money/quantity, and stock.
3. Insert an operation record in `started` state.
4. Write immutable document snapshots, allocations/movements, journal entries and lines, audit/activity records, and document sequence changes.
5. Post the balanced journal and mark operation completed with result metadata.
6. Commit. PDF/document generation happens after commit and may be retried without reposting.

Business creation, contributions/drawings, purchases, invoices/POS settlement, quotations/conversion, payments/allocations, expenses, sales/purchase returns, advance refunds, account transfers, stock operations and CSV imports use queued atomic service writes with operation/audit records. A representative six-transaction production-service test reconciles stock, journals, cash, party balances and profit.

## Draft and finalization

Invoice/quotation/purchase drafts must have no inventory or ledger effect. Finalization allocates official numbers atomically, snapshots business/customer/item values, applies stock and accounting postings once, and stores received/paid payments as separately allocated records. Overdue is a derived view based on due date and outstanding amount, not a stored payment status.

Finalized financial values must not be silently edited. Available correction paths include credit notes/returns and separately posted advance refunds. A journal reversal service exists, but comprehensive financial cancellation/reversal UI and expense corrections remain unavailable. Cross-business references must fail before persistence and are additionally restricted by composite database foreign keys wherever possible.

Purchases and invoices currently post final documents directly; comprehensive financial draft editing is not implemented. Quotations have no financial effect until atomic conversion. Purchase returns credit the original bill amounts and issue stock at current moving-average cost; differences post to inventory loss or other income. Refunds settle existing party advances, with dated checks preventing later allocations from spending the same credit. Warehouse transfers conserve stock value without a journal; stock movements cannot be backdated before later item/warehouse movements.
