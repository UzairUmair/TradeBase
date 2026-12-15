# Transaction workflow contracts

Initial-release creation scope (December 9): ordinary customer refunds, supplier
purchase returns and opening-advance refunds are excluded from the UI. Supported
sales returns can reduce outstanding balances or produce customer credit. The
refund/purchase-return service contracts described below remain for historical
records, pending commands, reports and compatibility tests.

## Atomic operation pattern

Every consequential write should use a caller-generated UUID operation ID and `inWriteTransaction`:

1. Look up an operation ID in the active business. If completed, return its saved result. If in progress, do not create another transaction. Reject reuse for another action.
2. `beginOperation` inserts/resumes the operation in `started` state if no completed result was returned.
3. Validate ownership, open accounting date, foreign references, document state, money/quantity, funds/credit and stock. Failures roll back the operation record with the financial effects.
4. Write immutable document snapshots, allocations/movements, journal entries and lines, audit/activity records, and document sequence changes.
5. Post the balanced journal and mark operation completed with result metadata.
6. Commit. PDF/document generation happens after commit and may be retried without reposting.

Business creation, contributions/drawings, purchases, invoices/POS settlement, quotations/conversion, payments/allocations, expenses, sales/purchase returns, advance refunds, account transfers, stock operations, opening entries/settlements, supported corrections, period changes, master preferences and CSV imports use queued service writes with operation/audit records. Attachment metadata uses queued writes but does not currently use the operation/audit pattern, and external file storage is not atomic with SQLite. Real SQLite integration tests exercise these contracts; a passing service test is not evidence of native runtime verification.

## Draft and finalization

Invoice/quotation/purchase drafts must have no inventory or ledger effect. Invoice/purchase posting allocates official numbers atomically, snapshots document/line values, and applies stock and accounting postings once. A cash sale records a separate payment/allocation inside its transaction; later collections/payments use the payment workflow. Overdue is derived from due date and outstanding amount, not a stored payment status.

Finalized financial values must not be silently edited. Returns/credit notes and advance refunds remain separate workflows. The correction service/UI supports guarded invoice/purchase cancellation and payment, expense, transfer and owner transaction reversals. It writes contra journals and stock reversals where needed, marks affected document/payment/expense state, preserves original allocations/history, and records one correction per original. Unpaid documents without returns are the default cancellation case. The explicit retained-customer-advance policy is limited to one exclusive partial receipt and no conflicting later activity; full cash settlements, multiple receipts and documents with returns are unsupported. Later stock activity or insufficient dated funds/credit can block a correction. Cross-business references are validated by services and composite FKs where available.

Purchases and invoices currently post final documents directly; comprehensive financial draft editing is not implemented. Quotations have no financial effect until atomic conversion. Purchase returns credit the original bill amounts and issue stock at current moving-average cost; differences post to inventory loss or other income. Refunds settle existing party advances, with dated checks preventing later allocations from spending the same credit. Warehouse transfers conserve stock value without a journal; stock movements cannot be backdated before later item/warehouse movements.

## Opening balances and advances

Opening balances are once-only setup entries, not editable master fields or synthetic sales/purchases. Party/account history and item/warehouse stock history are checked before posting. Positive customer/supplier amounts create receivables/payables; negative amounts create customer/supplier advances. Financial-account openings must be non-negative, and inventory value must match quantity × unit cost. Nonzero openings balance against opening equity; zero-value opening inventory can still have stock effects. Schema v3 preserves existing v1/v2 journals and stock without inventing opening entries.

Positive opening debt is settled directly against AR/AP by `settleOpeningBalance`, without invoice/purchase allocations. Negative opening advances can be applied to an eligible same-party document in the initial-release UI; historical refund compatibility remains in the service. Application creates a distinct payment/allocation record with method `other` and source `opening_advance_application`, but no cash journal line; reports must not count it as a cash receipt/payment. Availability checks include the application date and later history. Opening settlement corrections are handled through the guarded payment correction workflow.

## Period locks and master records

Posting checks inclusive closed dates after completed-operation lookup, so a completed retry can return its saved result after a period closes. Period changes require a local authority name, reason and exact typed confirmation; closing rejects draft journals in the interval. Date boundaries cannot overlap or be changed/deleted. SQL triggers guard journal and stock writes in closed periods. Corrections can post on an open later date while retaining original history. Closing does not create year-end journals or authenticated roles.

Service edits retain the catalog ID and existing document snapshots. Category assignment validates active business/kind. Variant creation atomically inserts a separate catalog child and a permanent parent link; stock remains independent by child ID and warehouse, with no automatic split of parent stock. Archiving retains history and applies stock/open-document guards. Payment/tax/number preferences persist in existing business settings and sequences; prefix changes retain counters and existing numbers.

## Attachments and workspace recovery

Attachments support PNG, JPEG, WebP and PDF with signature/name/size/hash checks. Services validate business/entity ownership, store immutable bytes by SHA-256 before inserting metadata, and archive metadata without deleting historical bytes. A database rollback cannot roll back a filesystem/browser-storage write, so failed additions can leave unreferenced bytes.

Inclusive workspace export/restore verifies referenced bytes, including archived records. Restore validates matching schema/migration history and integrity, retains a recovery archive, stages files before database replacement, and attempts rollback if replacement fails. Raw SQLite export is blocked when attachment records exist; raw restore requires explicit legacy opt-in and cannot restore attachment-bearing databases. Attachment changes do not post journal/stock effects and are not period-locked financial operations.
