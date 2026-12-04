import { inWriteTransaction, type DatabaseTransaction } from '@/database/client';
import { newUuid } from '@/database/ids';
import type { JournalLine } from '@/domain/accounting/journal';
import { postJournal } from '@/repositories/journalRepository';
import { nextDocumentNumber } from '@/repositories/sequenceRepository';
import { assertAvailablePartyCredit, assertPositiveMinor, financialLedger, finishPosting, startPosting, type PostingContext } from './postingSupport';

export interface PaymentInput extends PostingContext {
  direction: 'in' | 'out';
  partyId: string | null;
  financialAccountId: string;
  amountMinor: number;
  method?: 'cash' | 'bank' | 'card' | 'cheque' | 'easypaisa' | 'jazzcash' | 'other';
  reference?: string;
  note?: string;
  allocations?: readonly { documentId: string; amountMinor: number }[];
}
export interface PostedPayment { id: string; number: string; totalMinor: number; allocatedMinor: number; journalId: string }

export async function postPayment(input: PaymentInput): Promise<PostedPayment> {
  return inWriteTransaction((tx) => postPaymentInTransaction(tx, input));
}

/** Used by cash-sale posting so the sale and settlement commit together. */
export async function postPaymentInTransaction(tx: DatabaseTransaction, input: PaymentInput): Promise<PostedPayment> {
    const now = new Date().toISOString();
    const started = await startPosting<PostedPayment>(tx, input, 'payment.post', now);
    if (started.saved) return started.saved;
    assertPositiveMinor(input.amountMinor);
    if (!['in', 'out'].includes(input.direction)) throw new Error('Choose incoming or outgoing payment.');
    const incoming = input.direction === 'in';
    const partyType = incoming ? input.partyId ? 'customer' : 'other' : 'supplier';
    const partyTable = incoming ? 'customers' : 'suppliers';
    if ((!incoming && !input.partyId) || (input.partyId && !await tx.getFirstAsync(`SELECT id FROM ${partyTable} WHERE business_id=? AND id=? AND archived_at IS NULL`, input.businessId, input.partyId))) throw new Error('Payment party is unavailable in this business.');
    const cashKey = await financialLedger(tx, input.businessId, input.financialAccountId);
    const allocations = input.allocations ?? [];
    if (new Set(allocations.map((line) => line.documentId)).size !== allocations.length) throw new Error('Combine duplicate payment allocations.');
    let allocatedMinor = 0;
    for (const allocation of allocations) {
      assertPositiveMinor(allocation.amountMinor);
      allocatedMinor += allocation.amountMinor;
      if (!Number.isSafeInteger(allocatedMinor) || allocatedMinor > input.amountMinor) throw new Error('Allocations exceed the payment amount.');
      const table = incoming ? 'invoices' : 'purchases';
      const partyColumn = incoming ? 'customer_id' : 'supplier_id';
      const docColumn = incoming ? 'invoice_id' : 'purchase_id';
      const returnTable = incoming ? 'sales_returns' : 'purchase_returns';
      const doc = await tx.getFirstAsync<{ total: number; date: string }>(`SELECT total_minor AS total,transaction_date AS date FROM ${table} WHERE business_id=? AND id=? AND ${partyColumn} IS ? AND state='finalized'`, input.businessId, allocation.documentId, input.partyId);
      if (!doc) throw new Error('Allocation document is unavailable for this party.');
      if (input.transactionDate < doc.date) throw new Error('Payment date cannot precede the allocated document.');
      const paid = await tx.getFirstAsync<{ amount: number }>(`SELECT COALESCE(SUM(a.amount_minor),0) AS amount FROM payment_allocations a JOIN payments p ON p.business_id=a.business_id AND p.id=a.payment_id WHERE a.business_id=? AND a.${docColumn}=? AND p.state='posted'`, input.businessId, allocation.documentId);
      const returned = await tx.getFirstAsync<{ amount: number }>(`SELECT COALESCE(SUM(total_minor-refund_minor),0) AS amount FROM ${returnTable} WHERE business_id=? AND ${docColumn}=?`, input.businessId, allocation.documentId);
      if (allocation.amountMinor > doc.total - (paid?.amount ?? 0) - (returned?.amount ?? 0)) throw new Error('Allocation exceeds the outstanding document balance after returns.');
    }
    if (!input.partyId && allocatedMinor !== input.amountMinor) throw new Error('Walk-in payments must be fully allocated to an invoice.');
    const id = newUuid();
    const number = await nextDocumentNumber(tx, input.businessId, 'payment');
    await tx.runAsync(`INSERT INTO payments (id,business_id,payment_number,operation_id,direction,party_type,party_id,financial_account_id,currency_code,payment_method,method_reference,transaction_date,amount_minor,state,note,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,'posted',?,?)`, id, input.businessId, number, input.operationId, input.direction, partyType, input.partyId, input.financialAccountId, started.currencyCode, input.method ?? 'cash', input.reference?.trim() ?? '', input.transactionDate, input.amountMinor, input.note?.trim() ?? '', now);
    for (const allocation of allocations) await tx.runAsync('INSERT INTO payment_allocations (id,business_id,payment_id,invoice_id,purchase_id,amount_minor,created_at) VALUES (?,?,?,?,?,?,?)', newUuid(), input.businessId, id, incoming ? allocation.documentId : null, incoming ? null : allocation.documentId, allocation.amountMinor, now);
    const lines: JournalLine[] = [{ accountKey: cashKey, debitMinor: incoming ? input.amountMinor : 0, creditMinor: incoming ? 0 : input.amountMinor }];
    const party = input.partyId ? { partyType: incoming ? 'customer' as const : 'supplier' as const, partyId: input.partyId } : {};
    if (allocatedMinor) lines.push({ accountKey: incoming ? 'accounts_receivable' : 'accounts_payable', debitMinor: incoming ? 0 : allocatedMinor, creditMinor: incoming ? allocatedMinor : 0, ...party });
    const advance = input.amountMinor - allocatedMinor;
    if (advance) lines.push({ accountKey: incoming ? 'customer_advances' : 'supplier_advances', debitMinor: incoming ? 0 : advance, creditMinor: incoming ? advance : 0, ...party });
    const journal = await postJournal(tx, { ...input, description: `Payment ${number}`, sourceType: 'payment', sourceId: id, lines, now });
    const result = { id, number, totalMinor: input.amountMinor, allocatedMinor, journalId: journal.id };
    await finishPosting(tx, input, 'payment.posted', 'payment', result, now);
    return result;
}

export async function allocatePayment(input: PostingContext & { paymentId: string; allocations: readonly { documentId: string; amountMinor: number }[] }): Promise<PostedPayment> {
  return inWriteTransaction(async (tx) => {
    const now = new Date().toISOString();
    const started = await startPosting<PostedPayment>(tx, input, `payment.allocate:${input.paymentId}`, now);
    if (started.saved) return started.saved;
    const payment = await tx.getFirstAsync<{ number: string; direction: 'in' | 'out'; partyId: string | null; amount: number; date: string }>("SELECT payment_number AS number,direction,party_id AS partyId,amount_minor AS amount,transaction_date AS date FROM payments WHERE business_id=? AND id=? AND state='posted' AND ((direction='in' AND party_type='customer') OR (direction='out' AND party_type='supplier'))", input.businessId, input.paymentId);
    if (!payment?.partyId) throw new Error('Choose a posted party payment.');
    if (input.transactionDate < payment.date) throw new Error('Allocation date cannot precede its payment.');
    if (!input.allocations.length || new Set(input.allocations.map((line) => line.documentId)).size !== input.allocations.length) throw new Error('Select unique allocation documents.');
    const incoming = payment.direction === 'in';
    const allocated = (await tx.getFirstAsync<{ amount: number }>('SELECT COALESCE(SUM(amount_minor),0) AS amount FROM payment_allocations WHERE business_id=? AND payment_id=?', input.businessId, input.paymentId))?.amount ?? 0;
    let total = 0;
    for (const allocation of input.allocations) {
      assertPositiveMinor(allocation.amountMinor);
      total += allocation.amountMinor;
      if (!Number.isSafeInteger(total) || total > payment.amount - allocated) throw new Error('Allocation exceeds the unallocated payment amount.');
      const table = incoming ? 'invoices' : 'purchases';
      const docColumn = incoming ? 'invoice_id' : 'purchase_id';
      const doc = await tx.getFirstAsync<{ total: number; date: string }>(`SELECT total_minor AS total,transaction_date AS date FROM ${table} WHERE business_id=? AND id=? AND ${incoming ? 'customer_id' : 'supplier_id'}=? AND state='finalized'`, input.businessId, allocation.documentId, payment.partyId);
      if (!doc) throw new Error('Allocation document is unavailable for this party.');
      if (input.transactionDate < doc.date) throw new Error('Allocation date cannot precede its document.');
      const paid = (await tx.getFirstAsync<{ amount: number }>(`SELECT COALESCE(SUM(a.amount_minor),0) AS amount FROM payment_allocations a JOIN payments p ON p.business_id=a.business_id AND p.id=a.payment_id WHERE a.business_id=? AND a.${docColumn}=? AND p.state='posted'`, input.businessId, allocation.documentId))?.amount ?? 0;
      const returned = (await tx.getFirstAsync<{ amount: number }>(`SELECT COALESCE(SUM(total_minor-refund_minor),0) AS amount FROM ${incoming ? 'sales_returns' : 'purchase_returns'} WHERE business_id=? AND ${docColumn}=?`, input.businessId, allocation.documentId))?.amount ?? 0;
      if (allocation.amountMinor > doc.total - paid - returned) throw new Error('Allocation exceeds the outstanding document balance after returns.');
    }
    await assertAvailablePartyCredit(tx, input, incoming ? 'customer' : 'supplier', payment.partyId, total);
    for (const allocation of input.allocations) await tx.runAsync('INSERT INTO payment_allocations (id,business_id,payment_id,invoice_id,purchase_id,amount_minor,created_at) VALUES (?,?,?,?,?,?,?)', newUuid(), input.businessId, input.paymentId, incoming ? allocation.documentId : null, incoming ? null : allocation.documentId, allocation.amountMinor, now);
    const party = { partyType: incoming ? 'customer' as const : 'supplier' as const, partyId: payment.partyId };
    const journal = await postJournal(tx, { ...input, description: `Allocate ${payment.number}`, sourceType: 'payment_allocation', sourceId: input.paymentId, lines: [
      { accountKey: incoming ? 'customer_advances' : 'accounts_payable', debitMinor: total, creditMinor: 0, ...party },
      { accountKey: incoming ? 'accounts_receivable' : 'supplier_advances', debitMinor: 0, creditMinor: total, ...party },
    ], now });
    const result = { id: input.paymentId, number: payment.number, totalMinor: total, allocatedMinor: allocated + total, journalId: journal.id };
    await finishPosting(tx, input, 'payment.allocated', 'payment', result, now);
    return result;
  });
}
