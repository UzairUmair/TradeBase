import { inWriteTransaction } from '@/database/client';
import { newUuid } from '@/database/ids';
import { postJournal } from '@/repositories/journalRepository';
import { nextDocumentNumber } from '@/repositories/sequenceRepository';
import { assertPositiveMinor, financialLedger, finishPosting, startPosting, type PostingContext } from './postingSupport';

export interface ExpenseInput extends PostingContext {
  financialAccountId: string;
  expenseAccountKey?: string;
  categoryId?: string;
  title: string;
  amountMinor: number;
  payee?: string;
  description?: string;
}
export interface PostedExpense { id: string; number: string; totalMinor: number; journalId: string }
export async function postExpense(input: ExpenseInput): Promise<PostedExpense> {
  return inWriteTransaction(async (tx) => {
    const now = new Date().toISOString();
    const started = await startPosting<PostedExpense>(tx, input, 'expense.post', now);
    if (started.saved) return started.saved;
    assertPositiveMinor(input.amountMinor);
    if (!input.title.trim()) throw new Error('Expense title is required.');
    const cashKey = await financialLedger(tx, input.businessId, input.financialAccountId);
    const expenseKey = input.expenseAccountKey ?? 'other_expense';
    const account = await tx.getFirstAsync<{ id: string }>("SELECT id FROM chart_of_accounts WHERE business_id=? AND system_key=? AND account_type='expense' AND archived_at IS NULL", input.businessId, expenseKey);
    if (!account) throw new Error('Expense account is unavailable in this business.');
    if (input.categoryId && !await tx.getFirstAsync("SELECT id FROM categories WHERE business_id=? AND id=? AND kind='expense' AND archived_at IS NULL", input.businessId, input.categoryId)) throw new Error('Expense category is unavailable in this business.');
    const id = newUuid();
    const number = await nextDocumentNumber(tx, input.businessId, 'expense');
    await tx.runAsync(`INSERT INTO expenses (id,business_id,expense_number,operation_id,category_id,expense_account_id,financial_account_id,currency_code,transaction_date,title,payee,description,amount_minor,state,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,'posted',?)`, id, input.businessId, number, input.operationId, input.categoryId ?? null, account.id, input.financialAccountId, started.currencyCode, input.transactionDate, input.title.trim(), input.payee?.trim() ?? '', input.description?.trim() ?? '', input.amountMinor, now);
    const journal = await postJournal(tx, { ...input, description: input.title.trim(), sourceType: 'expense', sourceId: id, lines: [{ accountKey: expenseKey, debitMinor: input.amountMinor, creditMinor: 0 }, { accountKey: cashKey, debitMinor: 0, creditMinor: input.amountMinor }], now });
    const result = { id, number, totalMinor: input.amountMinor, journalId: journal.id };
    await finishPosting(tx, input, 'expense.posted', 'expense', result, now);
    return result;
  });
}
