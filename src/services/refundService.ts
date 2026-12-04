import { inWriteTransaction } from '@/database/client';
import { newUuid } from '@/database/ids';
import { postJournal } from '@/repositories/journalRepository';
import { nextDocumentNumber } from '@/repositories/sequenceRepository';
import { assertAvailableFunds, assertAvailablePartyCredit, assertPositiveMinor, financialLedger, finishPosting, startPosting, type PostingContext } from './postingSupport';

export interface RefundInput extends PostingContext {
  partyType: 'customer' | 'supplier';
  partyId: string;
  financialAccountId: string;
  amountMinor: number;
  note?: string;
}

/** Settles existing advances. Does not change the credit already applied to an invoice/bill. */
export async function postRefund(input: RefundInput): Promise<{ id: string; number: string; totalMinor: number; journalId: string }> {
  return inWriteTransaction(async tx => {
    const now = new Date().toISOString();
    const started = await startPosting<{ id: string; number: string; totalMinor: number; journalId: string }>(tx, input, 'refund.post', now);
    if (started.saved) return started.saved;
    assertPositiveMinor(input.amountMinor);
    if (!['customer', 'supplier'].includes(input.partyType)) throw new Error('Choose customer or supplier.');
    const customer = input.partyType === 'customer';
    if (!await tx.getFirstAsync(`SELECT id FROM ${customer ? 'customers' : 'suppliers'} WHERE business_id=? AND id=? AND archived_at IS NULL`, input.businessId, input.partyId)) throw new Error('Refund party is unavailable in this business.');
    const cashKey = await financialLedger(tx, input.businessId, input.financialAccountId);
    const advanceKey = customer ? 'customer_advances' : 'supplier_advances';
    await assertAvailablePartyCredit(tx, input, input.partyType, input.partyId, input.amountMinor);
    if (customer) await assertAvailableFunds(tx, input, input.financialAccountId, input.amountMinor);
    const id = newUuid();
    const number = await nextDocumentNumber(tx, input.businessId, 'payment');
    await tx.runAsync(`INSERT INTO payments (id,business_id,payment_number,operation_id,direction,party_type,party_id,financial_account_id,currency_code,payment_method,transaction_date,amount_minor,state,note,created_at) VALUES (?,?,?,?,?,?,?,?,?,'other',?,?,'posted',?,?)`, id, input.businessId, number, input.operationId, customer ? 'out' : 'in', input.partyType, input.partyId, input.financialAccountId, started.currencyCode, input.transactionDate, input.amountMinor, input.note?.trim() ?? '', now);
    const journal = await postJournal(tx, { ...input, description: `${customer ? 'Customer' : 'Supplier'} refund ${number}`, sourceType: 'refund', sourceId: id, now, lines: [
      { accountKey: cashKey, debitMinor: customer ? 0 : input.amountMinor, creditMinor: customer ? input.amountMinor : 0 },
      { accountKey: advanceKey, debitMinor: customer ? input.amountMinor : 0, creditMinor: customer ? 0 : input.amountMinor, partyType: input.partyType, partyId: input.partyId },
    ] });
    const result = { id, number, totalMinor: input.amountMinor, journalId: journal.id };
    await finishPosting(tx, input, 'refund.posted', 'payment', result, now);
    return result;
  });
}
