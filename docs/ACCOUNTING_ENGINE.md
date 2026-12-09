# Accounting engine

## Policy and status

`businessService.ts` seeds a starter chart of accounts per business. Posted journal entries are the accounting source of truth. `journal_lines` store debit and credit as separate non-negative minor-unit columns. A database trigger checks at least two lines and equal sums when a draft entry becomes posted; other triggers prohibit mutation/deletion of posted history. Corrections use new contra entries linked through `reversal_of_id`; originals remain posted, so reports include both original and contra journals.

Pure validation and reversal helpers live in `src/domain/accounting/journal.ts`. The journal repository writes draft lines, allocates a number and posts through the balance trigger. Contributions/drawings, sales, purchases, payments, expenses, sales returns, transfers, opening balances and supported corrections are connected to local forms and tested against real SQLite. Ordinary refund, supplier purchase-return and opening-advance refund creation is excluded from the initial release; the service postings and historical records remain compatible. Reports derive from posted journals; stock valuation reconciles movements and balances. A raw journal reversal is not a substitute for a document correction with stock/allocation effects.

## Implemented postings

- Credit sale: Dr receivable; Cr revenue and applicable tax payable. Separately Dr COGS; Cr inventory.
- Customer receipt: Dr cash/bank; Cr receivable (or customer advances for unallocated funds).
- Credit stock purchase: Dr inventory; Cr payable for the full line total including tax. Recoverable input tax is not separated.
- Supplier payment: Dr payable for allocated amounts and supplier advances for any remainder; Cr payment account.
- Expense: Dr selected expense; Cr payment account. Expense-on-credit/payable posting is not implemented.
- Account transfer: Dr destination asset; Cr source asset.
- Owner capital: Dr cash/bank; Cr owner capital.
- Customer sales return: Dr sales returns/tax liability as applicable; Cr receivable/customer credit, plus cost/inventory reversal when restocked.
- Purchase return: Dr payable or supplier advances; Cr inventory at current moving-average cost, with differences posted to inventory loss or other income.
- Opening balances: post supported financial assets, inventory, receivables/payables or party advances against opening balance equity. Negative party amounts are advances; they are not negative receivables/payables.
- Positive opening debt settlement: customer Dr payment account / Cr receivable; supplier Dr payable / Cr payment account. No document allocation or new advance is created.
- Opening advance application: customer Dr customer advances / Cr receivable; supplier Dr payable / Cr supplier advances. A payment/allocation history record is created without cash movement. Refunds consume available party credit and move cash through the refund workflow.

## Opening balances, corrections and periods

Opening records are once-only per entity/warehouse and reject conflicting prior accounting or stock history. Inventory opening value must equal quantity multiplied by unit cost. Schema v3 records a review for existing v1/v2 businesses and creates no automatic opening entries, preserving existing ledger/stock totals.

`correctionService.ts` supports guarded invoice/purchase cancellation and payment, expense, transfer and owner transaction reversal. Unpaid documents without returns are the default cancellation case. One narrowly supported partially paid customer invoice may explicitly retain a receipt as advance: one exclusive partial receipt, no conflicting later party activity, reversal of the original receipt/allocation, and an equal replacement advance receipt in the same commit. Returns, multiple receipts and full cash settlements are not generally cancellable through this policy. Later stock activity and dated funds/credit checks can block correction.

`accounting_periods` records inclusive closed/reopened date ranges. Service checks and SQL triggers reject new journal/stock effects in closed periods. Close requires resolving draft journals; reopening and reclosing retain the original boundaries and append operation/audit history. A correction dated in an open later period can offset an earlier transaction. Closing is a posting lock, not an automatic year-end close, profit transfer or accountant approval. Authority is a locally supplied name/reason/confirmation, not authenticated access control.

Revenue, receipts, purchases, COGS, and profit are distinct. Trial balance must reconcile and financial reports must derive from posted entries/documents only. No assertion of certified accounting or legal compliance is made.

## Unsupported cases

Automatic year-end closing journals, general write-off/bad-debt policy, recoverable input-tax accounting, multi-currency/FX revaluation, accountant-approved chart customization, and unrestricted financial corrections are not implemented. A local audit log is not tamper-proof against a device owner with database access. Native Android/iOS runtime verification remains outstanding; Node SQLite tests do not certify accounting or platform compliance.
