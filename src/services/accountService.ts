import { inWriteTransaction } from '@/database/client';
import { newUuid } from '@/database/ids';
import { postJournal } from '@/repositories/journalRepository';
import { assertAvailableFunds, assertPositiveMinor, financialLedger, finishPosting, startPosting, type PostingContext } from './postingSupport';

export async function createFinancialAccount(input: PostingContext & { name: string; type: 'cash' | 'bank' | 'wallet' }) {
  return inWriteTransaction(async (tx) => {
    const now = new Date().toISOString();
    const started = await startPosting<{ id: string; number: string; totalMinor: number }>(tx, input, 'account.create', now);
    if (started.saved) return started.saved;
    if (!input.name.trim() || !['cash', 'bank', 'wallet'].includes(input.type)) throw new Error('Enter an account name and choose cash, bank or wallet.');
    const id = newUuid();
    const ledgerId = newUuid();
    const key = `financial_${id}`;
    await tx.runAsync("INSERT INTO chart_of_accounts (id,business_id,code,name,account_type,normal_side,system_key) VALUES (?,?,?,?,'asset','debit',?)", ledgerId, input.businessId, key, input.name.trim(), key);
    await tx.runAsync('INSERT INTO financial_accounts (id,business_id,name,account_type,currency_code,ledger_account_id,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)', id, input.businessId, input.name.trim(), input.type, started.currencyCode, ledgerId, now, now);
    const result = { id, number: input.name.trim(), totalMinor: 0 };
    await finishPosting(tx, input, 'account.created', 'account', result, now);
    return result;
  });
}

export async function postAccountTransfer(input: PostingContext & { fromAccountId: string; toAccountId: string; amountMinor: number; note?: string }) {
  return inWriteTransaction(async (tx) => {
    const now = new Date().toISOString();
    const started = await startPosting<{ id: string; number: string; totalMinor: number; journalId: string }>(tx, input, 'account.transfer', now);
    if (started.saved) return started.saved;
    assertPositiveMinor(input.amountMinor);
    if (input.fromAccountId === input.toAccountId) throw new Error('Select two different accounts.');
    const fromKey = await financialLedger(tx, input.businessId, input.fromAccountId);
    const toKey = await financialLedger(tx, input.businessId, input.toAccountId);
    if (fromKey === toKey) throw new Error('The selected accounts share a ledger.');
    await assertAvailableFunds(tx, input, input.fromAccountId, input.amountMinor);
    const id = newUuid();
    await tx.runAsync('INSERT INTO account_transfers (id,business_id,operation_id,from_account_id,to_account_id,amount_minor,currency_code,transaction_date,created_at) VALUES (?,?,?,?,?,?,?,?,?)', id, input.businessId, input.operationId, input.fromAccountId, input.toAccountId, input.amountMinor, started.currencyCode, input.transactionDate, now);
    const journal = await postJournal(tx, { ...input, now, description: input.note?.trim() || 'Account transfer', sourceType: 'account_transfer', sourceId: id, lines: [
      { accountKey: toKey, debitMinor: input.amountMinor, creditMinor: 0 },
      { accountKey: fromKey, debitMinor: 0, creditMinor: input.amountMinor },
    ] });
    const result = { id, number: journal.entryNumber, totalMinor: input.amountMinor, journalId: journal.id };
    await finishPosting(tx, input, 'account.transferred', 'account_transfer', result, now);
    return result;
  });
}

export async function postOwnerAdjustment(input: PostingContext & { financialAccountId: string; kind: 'deposit' | 'withdrawal'; amountMinor: number; note?: string }) {
  return inWriteTransaction(async (tx) => {
    const now = new Date().toISOString();
    const started = await startPosting<{ id: string; number: string; totalMinor: number }>(tx, input, 'owner.adjust', now);
    if (started.saved) return started.saved;
    assertPositiveMinor(input.amountMinor);
    if (!['deposit', 'withdrawal'].includes(input.kind)) throw new Error('Choose an owner deposit or withdrawal.');
    const key = await financialLedger(tx, input.businessId, input.financialAccountId);
    const deposit = input.kind === 'deposit';
    if (!deposit) await assertAvailableFunds(tx, input, input.financialAccountId, input.amountMinor);
    const journal = await postJournal(tx, { ...input, now, description: input.note?.trim() || `Owner ${input.kind}`, sourceType: deposit ? 'owner_contribution' : 'owner_withdrawal', sourceId: input.operationId, lines: [
      { accountKey: key, debitMinor: deposit ? input.amountMinor : 0, creditMinor: deposit ? 0 : input.amountMinor },
      { accountKey: deposit ? 'owner_capital' : 'owner_drawings', debitMinor: deposit ? 0 : input.amountMinor, creditMinor: deposit ? input.amountMinor : 0 },
    ] });
    const result = { id: journal.id, number: journal.entryNumber, totalMinor: input.amountMinor };
    await finishPosting(tx, input, 'owner.adjusted', 'journal', result, now);
    return result;
  });
}
