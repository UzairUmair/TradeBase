import { inReadTransaction, inWriteTransaction, type Database } from '@/database/client';
import { newUuid } from '@/database/ids';
import { postJournal } from '@/repositories/journalRepository';
import { appendAudit } from '@/repositories/operationRepository';
import { nextDocumentNumber } from '@/repositories/sequenceRepository';
import { allocatePayment, openingAdvanceRemaining } from './paymentService';
import { postRefund } from './refundService';
import { assertAvailableFunds, assertPositiveMinor, financialLedger, finishPosting, startPosting, type PostingContext } from './postingSupport';

export interface OpeningSettlementInput extends PostingContext {
  openingBalanceId: string;
  financialAccountId: string;
  amountMinor: number;
  reason: string;
  /** Negative openings: apply to this document, or omit to refund the credit. */
  documentId?: string;
}
export interface OpeningSettlementResult {
  id: string; number: string; totalMinor: number; journalId: string;
  openingBalanceId: string; partyType: 'customer' | 'supplier'; partyId: string;
}
export interface SettleableOpening {
  id: string; partyType: 'customer' | 'supplier'; partyId: string;
  amountMinor: number; date: string; remainingMinor: number;
}

// Include contra journals via reversal_of_id. Originals remain posted, so both
// sides must participate; never infer remaining debt from document allocations.
async function effects(db: Database, businessId: string, partyType: string, partyId: string) {
  return db.getAllAsync<{ date: string; amount: number }>(`SELECT j.transaction_date AS date,SUM(${partyType === 'customer' ? 'l.credit_minor-l.debit_minor' : 'l.debit_minor-l.credit_minor'}) AS amount
    FROM journal_entries j JOIN journal_lines l ON l.business_id=j.business_id AND l.journal_entry_id=j.id
    JOIN chart_of_accounts a ON a.business_id=l.business_id AND a.id=l.account_id
    LEFT JOIN journal_entries original ON original.business_id=j.business_id AND original.id=j.reversal_of_id
    WHERE j.business_id=? AND j.state='posted' AND l.party_type=? AND l.party_id=? AND a.system_key=?
    AND (j.source_type='opening_settlement' OR original.source_type='opening_settlement') GROUP BY j.transaction_date ORDER BY j.transaction_date`, businessId, partyType, partyId, partyType === 'customer' ? 'accounts_receivable' : 'accounts_payable');
}

export async function listOpeningSettlements(businessId: string): Promise<SettleableOpening[]> {
  return inReadTransaction(async db => {
    const rows = await db.getAllAsync<Omit<SettleableOpening, 'remainingMinor'>>(`SELECT id,entity_type AS partyType,entity_id AS partyId,amount_minor AS amountMinor,transaction_date AS date FROM opening_balances WHERE business_id=? AND entity_type IN ('customer','supplier') AND amount_minor<>0 ORDER BY transaction_date,id`, businessId);
    return Promise.all(rows.map(async row => ({ ...row, remainingMinor: row.amountMinor < 0 ? await openingAdvanceRemaining(db, businessId, row.partyType, row.partyId, -row.amountMinor) : row.amountMinor - (await effects(db, businessId, row.partyType, row.partyId)).reduce((n, e) => n + e.amount, 0) })));
  });
}

/** Opening advances already exist in the ledger: reuse the allocation/refund engines. */
export async function consumeOpeningAdvance(input: OpeningSettlementInput) {
  if (!input.reason.trim()) throw new Error('Explain this opening advance use.');
  // Opening records are immutable. Each engine checks available dated credit in
  // its own atomic write transaction; never nest the shared connection queue.
  const opening = await inReadTransaction(tx => tx.getFirstAsync<{ partyType: 'customer' | 'supplier'; partyId: string; date: string; amount: number }>("SELECT entity_type AS partyType,entity_id AS partyId,transaction_date AS date,-amount_minor AS amount FROM opening_balances WHERE business_id=? AND id=? AND entity_type IN ('customer','supplier') AND amount_minor<0", input.businessId, input.openingBalanceId));
    if (!opening) throw new Error('Choose a customer or supplier opening advance in this business.');
    if (input.transactionDate < opening.date) throw new Error('Advance use cannot precede the opening balance.');
    if (input.documentId) return allocatePayment({ ...input, paymentId: input.openingBalanceId, allocations: [{ documentId: input.documentId, amountMinor: input.amountMinor }] });
    return postRefund({ ...input, partyType: opening.partyType, partyId: opening.partyId, note: `Opening advance ${input.openingBalanceId}: ${input.reason.trim()}` });
}

/** Settle historical AR/AP directly, without creating document allocations or advances. */
export async function settleOpeningBalance(input: OpeningSettlementInput): Promise<OpeningSettlementResult> {
  if (!input.reason.trim()) throw new Error('Explain this opening balance settlement.');
  return inWriteTransaction(async tx => {
    const now = new Date().toISOString();
    const started = await startPosting<OpeningSettlementResult>(tx, input, `opening.settle:${input.openingBalanceId}`, now);
    if (started.saved) return started.saved;
    assertPositiveMinor(input.amountMinor);
    const opening = await tx.getFirstAsync<Omit<SettleableOpening, 'remainingMinor'>>(`SELECT id,entity_type AS partyType,entity_id AS partyId,amount_minor AS amountMinor,transaction_date AS date FROM opening_balances WHERE business_id=? AND id=? AND entity_type IN ('customer','supplier') AND amount_minor>0`, input.businessId, input.openingBalanceId);
    if (!opening) throw new Error('Choose a positive customer receivable or supplier payable opening balance in this business.');
    if (input.transactionDate < opening.date) throw new Error('Settlement date cannot precede the opening balance.');
    const customer = opening.partyType === 'customer';
    if (!await tx.getFirstAsync(`SELECT id FROM ${customer ? 'customers' : 'suppliers'} WHERE business_id=? AND id=? AND archived_at IS NULL`, input.businessId, opening.partyId)) throw new Error('Opening party is unavailable in this business.');
    const history = await effects(tx, input.businessId, opening.partyType, opening.partyId);
    let remaining = BigInt(opening.amountMinor);
    for (const e of history.filter(e => e.date <= input.transactionDate)) remaining -= BigInt(e.amount);
    if (BigInt(input.amountMinor) > remaining) throw new Error('Settlement exceeds the remaining opening balance on this date.');
    for (const e of history.filter(e => e.date > input.transactionDate)) {
      remaining -= BigInt(e.amount);
      if (BigInt(input.amountMinor) > remaining) throw new Error('Settlement would exceed the opening balance after later settlements.');
    }
    const cashKey = await financialLedger(tx, input.businessId, input.financialAccountId);
    if (!customer) await assertAvailableFunds(tx, input, input.financialAccountId, input.amountMinor);
    const id = newUuid(); const number = await nextDocumentNumber(tx, input.businessId, 'payment');
    const memo = `Opening balance ${opening.id}: ${input.reason.trim()}`;
    await tx.runAsync(`INSERT INTO payments (id,business_id,payment_number,operation_id,direction,party_type,party_id,financial_account_id,currency_code,payment_method,method_reference,transaction_date,amount_minor,state,note,created_at) VALUES (?,?,?,?,?,?,?,?,?,'cash','',?,?,'posted',?,?)`, id, input.businessId, number, input.operationId, customer ? 'in' : 'out', opening.partyType, opening.partyId, input.financialAccountId, started.currencyCode, input.transactionDate, input.amountMinor, memo, now);
    const journal = await postJournal(tx, { ...input, now, sourceType: 'opening_settlement', sourceId: id, description: memo, lines: [
      { accountKey: cashKey, debitMinor: customer ? input.amountMinor : 0, creditMinor: customer ? 0 : input.amountMinor, memo },
      { accountKey: customer ? 'accounts_receivable' : 'accounts_payable', debitMinor: customer ? 0 : input.amountMinor, creditMinor: customer ? input.amountMinor : 0, partyType: opening.partyType, partyId: opening.partyId, memo },
    ] });
    const result: OpeningSettlementResult = { id, number, totalMinor: input.amountMinor, journalId: journal.id, openingBalanceId: opening.id, partyType: opening.partyType, partyId: opening.partyId };
    await finishPosting(tx, input, 'opening.settled', 'payment', result, now);
    await appendAudit(tx, { ...input, id: newUuid(), action: 'opening.settlement.reference', entityType: 'payment', entityId: id, summary: { ...result, reason: input.reason.trim() }, now });
    return result;
  });
}
