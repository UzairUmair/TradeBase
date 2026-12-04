# Accounting engine

## Policy and status

The schema creates a starter chart of accounts per business in `businessService.ts`. Journal entries are the planned accounting source of truth. `journal_lines` store debit and credit as separate non-negative minor-unit columns. A database trigger checks at least two lines and equal sums when a draft entry becomes posted; other triggers prohibit mutation/deletion of posted history. Correcting entries must use a new reversal/adjustment entry.

Pure validation and reversal helpers live in `src/domain/accounting/journal.ts`. The journal repository writes draft lines, allocates a number and posts through the balance trigger. Contributions/drawings, sales, purchases, payments, expenses, returns, refunds and transfers are connected to local forms and tested against real SQLite. Reports derive from posted journals; stock valuation reconciles movements and balances. The exact-once journal reversal service exists separately; full financial cancellation/reversal UI and dedicated opening-balance migration remain incomplete.

## Intended postings

- Credit sale: Dr receivable; Cr revenue and applicable tax payable. Separately Dr COGS; Cr inventory.
- Customer receipt: Dr cash/bank; Cr receivable (or customer advances for unallocated funds).
- Credit purchase: Dr inventory / eligible recoverable tax; Cr payable.
- Supplier payment: Dr payable; Cr cash/bank.
- Expense: Dr selected expense; Cr payment account or payable.
- Account transfer: Dr destination asset; Cr source asset.
- Owner capital: Dr cash/bank; Cr owner capital.
- Customer sales return: Dr sales returns/tax liability as applicable; Cr receivable/customer credit, plus cost/inventory reversal when restocked.

Revenue, receipts, purchases, COGS, and profit are distinct. Trial balance must reconcile and financial reports must derive from posted entries/documents only. No assertion of certified accounting or legal compliance is made.

## Unsupported cases

Opening balance migration workflow, period close/locking, write-off policy, bad debt, tax recoverability rules, multi-currency, FX revaluation, and accountant-approved chart customization are not implemented. A local audit log is not tamper-proof against a device owner with database access.
