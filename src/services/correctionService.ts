import { inWriteTransaction, type DatabaseTransaction } from '@/database/client';
import { newUuid } from '@/database/ids';
import { reverseJournalLines, type JournalLine } from '@/domain/accounting/journal';
import { postJournal } from '@/repositories/journalRepository';
import { appendAudit, beginOperation, completeOperation } from '@/repositories/operationRepository';
import { assertAvailableFunds, assertAvailablePartyCredit, startPosting, type PostingContext } from './postingSupport';
import { postPaymentInTransaction } from './paymentService';

export type CorrectionType = 'invoice' | 'purchase' | 'payment' | 'expense' | 'account_transfer' | 'owner_contribution' | 'owner_withdrawal';
export interface CorrectionInput extends PostingContext {
  originalType: CorrectionType;
  /** Document ID; for owner contributions/withdrawals use the journal ID. */
  originalId: string;
  reason: string;
  /** Explicit opt-in: one partially paid customer invoice, retaining the receipt as reusable advance. */
  settlementPolicy?: 'retain_customer_advance';
}
export interface PostedCorrection { id: string; originalId: string; originalType: CorrectionType; journalId: string; journalIds: string[]; retainedAdvanceMinor?: number; replacementPaymentId?: string }
interface SourceJournal { id: string; rowNumber: number; date: string; sourceId: string }
interface StoredLine extends Omit<JournalLine, 'partyType' | 'partyId'> { partyType: JournalLine['partyType'] | null; partyId: string | null }

const tables = { invoice: 'invoices', purchase: 'purchases', payment: 'payments', expense: 'expenses', account_transfer: 'account_transfers' } as const;

/** Business correction, including document/stock/allocation semantics, in one SQLite commit.
 * Posted journal originals remain posted: reports must include both sides of the reversal.
 */
export async function correctTransaction(input: CorrectionInput): Promise<PostedCorrection> {
  if (!input.reason.trim()) throw new Error('A correction reason is required.');
  if (!['invoice', 'purchase', 'payment', 'expense', 'account_transfer', 'owner_contribution', 'owner_withdrawal'].includes(input.originalType)) throw new Error('This transaction type does not support correction. Partial returns and cash settlements require their own workflows.');
  if (input.settlementPolicy && (input.settlementPolicy !== 'retain_customer_advance' || input.originalType !== 'invoice')) throw new Error('Retaining customer advance is supported only for invoice cancellation.');
  return inWriteTransaction(tx => correctInTransaction(tx, input));
}

/** Internal only: cash removal may be skipped solely for the exact replacement
 * receipt pair below. Both receipts and the document cancellation share this commit. */
async function correctInTransaction(tx: DatabaseTransaction, input: CorrectionInput, replacementReceipt?: { accountId: string; amountMinor: number }): Promise<PostedCorrection> {
    const now = new Date().toISOString();
    const started = await startPosting<PostedCorrection>(tx, input, `correction:${input.originalType}:${input.originalId}`, now);
    if (started.saved) return started.saved;
    if (await tx.getFirstAsync('SELECT id FROM transaction_corrections WHERE business_id=? AND original_type=? AND original_id=?', input.businessId, input.originalType, input.originalId)) throw new Error('This transaction has already been corrected.');
    const owner = input.originalType === 'owner_contribution' || input.originalType === 'owner_withdrawal';
    const original = await tx.getFirstAsync<SourceJournal>(`SELECT id,rowid AS rowNumber,transaction_date AS date,source_id AS sourceId FROM journal_entries WHERE business_id=? AND (source_type=? OR (?='payment' AND source_type IN ('opening_settlement','opening_advance_application'))) AND ${owner ? 'id' : 'source_id'}=? AND state='posted' AND reversal_of_id IS NULL`, input.businessId, input.originalType, input.originalType, input.originalId);
    if (!original) throw new Error('The original posted transaction is unavailable in this business.');
    if (input.transactionDate < original.date) throw new Error('Correction date cannot precede the original transaction.');
    const journals = [original];
    if (!owner) {
      const table = tables[input.originalType as keyof typeof tables];
      const doc = await tx.getFirstAsync<{ state?: string }>(`SELECT * FROM ${table} WHERE business_id=? AND id=?`, input.businessId, input.originalId);
      if (!doc || (doc.state && doc.state !== (input.originalType === 'invoice' || input.originalType === 'purchase' ? 'finalized' : 'posted'))) throw new Error('The original document is unavailable or already corrected.');
    }
    let settlement: { retainedAdvanceMinor: number; replacementPaymentId: string } | undefined;
    if (input.originalType === 'invoice' || input.originalType === 'purchase') {
      settlement = await cancelDocument(tx, input, original, now);
    } else if (input.originalType === 'payment') {
      const payment = await tx.getFirstAsync<{ partyId: string | null; partyType: 'customer' | 'supplier' }>('SELECT party_id AS partyId,party_type AS partyType FROM payments WHERE business_id=? AND id=?', input.businessId, input.originalId);
      if (!payment?.partyId) throw new Error('Walk-in cash settlement reversal is unsupported. Correct the complete cash sale through a supported workflow.');
      const later = await tx.getFirstAsync(`SELECT j.id FROM journal_entries j JOIN journal_lines l ON l.business_id=j.business_id AND l.journal_entry_id=j.id WHERE j.business_id=? AND l.party_type=? AND l.party_id=? AND j.rowid>? AND NOT (j.source_type='payment_allocation' AND j.source_id=?) LIMIT 1`, input.businessId, payment.partyType, payment.partyId, original.rowNumber, input.originalId);
      if (later) throw new Error('Later party activity prevents safe payment reversal. Reverse dependent activity first.');
      const allocations = await tx.getAllAsync<{ invoiceId: string | null; purchaseId: string | null }>('SELECT invoice_id AS invoiceId,purchase_id AS purchaseId FROM payment_allocations WHERE business_id=? AND payment_id=?', input.businessId, input.originalId);
      for (const allocation of allocations) {
        const incoming = !!allocation.invoiceId;
        if (await tx.getFirstAsync(`SELECT id FROM ${incoming ? 'sales_returns' : 'purchase_returns'} WHERE business_id=? AND ${incoming ? 'invoice_id' : 'purchase_id'}=? LIMIT 1`, input.businessId, allocation.invoiceId ?? allocation.purchaseId!)) throw new Error('A return on an allocated document prevents safe payment reversal. Partial returns and refunds are unsupported here.');
      }
      journals.push(...await tx.getAllAsync<SourceJournal>("SELECT id,rowid AS rowNumber,transaction_date AS date,source_id AS sourceId FROM journal_entries WHERE business_id=? AND source_type='payment_allocation' AND source_id=? AND state='posted' ORDER BY rowid", input.businessId, input.originalId));
    }
    const allLines: JournalLine[][] = [];
    for (const journal of journals) {
      if (input.transactionDate < journal.date) throw new Error('Correction date cannot precede a later allocation.');
      if (await tx.getFirstAsync('SELECT id FROM journal_entries WHERE business_id=? AND reversal_of_id=?', input.businessId, journal.id)) throw new Error('An original journal has already been reversed. A raw journal reversal cannot be used as document cancellation.');
      const rows = await tx.getAllAsync<StoredLine>(`SELECT a.system_key AS accountKey,l.debit_minor AS debitMinor,l.credit_minor AS creditMinor,l.party_type AS partyType,l.party_id AS partyId,l.memo FROM journal_lines l JOIN chart_of_accounts a ON a.business_id=l.business_id AND a.id=l.account_id WHERE l.business_id=? AND l.journal_entry_id=? ORDER BY l.rowid`, input.businessId, journal.id);
      allLines.push(rows.map(line => ({ ...line, partyType: line.partyType ?? undefined, partyId: line.partyId ?? undefined })));
    }
    // A reversal can remove cash or unused advances. Check the combined effect,
    // including allocation journals, against the correction date and later history.
    const cash = await tx.getAllAsync<{ id: string; key: string }>('SELECT f.id,a.system_key AS key FROM financial_accounts f JOIN chart_of_accounts a ON a.business_id=f.business_id AND a.id=f.ledger_account_id WHERE f.business_id=?', input.businessId);
    if (replacementReceipt && (input.originalType !== 'payment' || !cash.some(account => account.id === replacementReceipt.accountId))) throw new Error('Replacement receipt account is unavailable.');
    for (const account of cash) {
      const reduction = allLines.flat().filter(l => l.accountKey === account.key).reduce((n, l) => n + l.debitMinor - l.creditMinor, 0);
      if (replacementReceipt && reduction !== (account.id === replacementReceipt.accountId ? replacementReceipt.amountMinor : 0)) throw new Error('Original receipt cash does not match the exact replacement amount and account.');
      if (reduction > 0 && !replacementReceipt) await assertAvailableFunds(tx, input, account.id, reduction);
    }
    const advances = new Map<string, { partyType: 'customer' | 'supplier'; partyId: string; amount: number }>();
    for (const line of allLines.flat()) {
      if (!line.partyId || !line.partyType || !['customer_advances', 'supplier_advances'].includes(line.accountKey)) continue;
      const key = `${line.partyType}:${line.partyId}`;
      const value = advances.get(key) ?? { partyType: line.partyType, partyId: line.partyId, amount: 0 };
      value.amount += line.partyType === 'customer' ? line.creditMinor - line.debitMinor : line.debitMinor - line.creditMinor;
      advances.set(key, value);
    }
    for (const value of advances.values()) if (value.amount > 0) await assertAvailablePartyCredit(tx, input, value.partyType, value.partyId, value.amount);
    const journalIds: string[] = [];
    for (let index = 0; index < journals.length; index++) {
      // The schema permits one journal per operation. Allocation reversals use
      // child operations committed in this same transaction and parent result.
      const operationId = index === 0 ? input.operationId : newUuid();
      if (index > 0) await beginOperation(tx, { ...input, operationId, parentOperationId: input.operationId, operationType: `correction.journal:${input.operationId}:${journals[index]!.id}`, now, payload: { ...input, journalId: journals[index]!.id } });
      const reversal = await postJournal(tx, { ...input, operationId, now, description: input.reason.trim(), sourceType: 'transaction_correction', sourceId: input.originalId, reversalOfId: journals[index]!.id, lines: reverseJournalLines(allLines[index]!) });
      if (index > 0) await completeOperation(tx, { ...input, operationId, entityType: 'journal', entityId: reversal.id, result: { ...reversal, parentOperationId: input.operationId }, now });
      journalIds.push(reversal.id);
    }
    if (input.originalType === 'payment' || input.originalType === 'expense') await tx.runAsync(`UPDATE ${tables[input.originalType]} SET state='reversed',reversed_at=? WHERE business_id=? AND id=?`, now, input.businessId, input.originalId);
    const result: PostedCorrection = { id: newUuid(), originalId: input.originalId, originalType: input.originalType, journalId: journalIds[0]!, journalIds, ...settlement };
    const correctionType = input.originalType === 'invoice' || input.originalType === 'purchase' ? 'cancellation' : 'reversal';
    await tx.runAsync('INSERT INTO transaction_corrections (id,business_id,original_type,original_id,correction_type,reason,operation_id,correction_journal_id,created_at) VALUES (?,?,?,?,?,?,?,?,?)', result.id, input.businessId, input.originalType, input.originalId, correctionType, input.reason.trim(), input.operationId, result.journalId, now);
    await appendAudit(tx, { ...input, id: newUuid(), action: `${input.originalType}.${correctionType}`, entityType: input.originalType, entityId: input.originalId, summary: { reason: input.reason.trim(), correctionId: result.id, journalId: result.journalId, reversedJournals: journalIds.length, ...(settlement ?? {}) }, now });
    await tx.runAsync('INSERT INTO activity_events (id,business_id,operation_id,event_type,title,entity_type,entity_id,created_at) VALUES (?,?,?,?,?,?,?,?)', newUuid(), input.businessId, input.operationId, `${input.originalType}.${correctionType}`, input.reason.trim(), input.originalType, input.originalId, now);
    await completeOperation(tx, { ...input, entityType: 'transaction_correction', entityId: result.id, result, now });
    return result;
}

async function cancelDocument(tx: DatabaseTransaction, input: CorrectionInput, original: SourceJournal, now: string): Promise<{ retainedAdvanceMinor: number; replacementPaymentId: string } | undefined> {
  const sale = input.originalType === 'invoice';
  const table = sale ? 'invoices' : 'purchases';
  const column = sale ? 'invoice_id' : 'purchase_id';
  const paid = await tx.getFirstAsync(`SELECT a.id FROM payment_allocations a JOIN payments p ON p.business_id=a.business_id AND p.id=a.payment_id WHERE a.business_id=? AND a.${column}=? AND p.state='posted' LIMIT 1`, input.businessId, input.originalId);
  if (paid && input.settlementPolicy !== 'retain_customer_advance') throw new Error('Only unpaid documents can be cancelled by default. Reverse their payments first or explicitly retain customer advance on a supported partially paid invoice.');
  if (await tx.getFirstAsync(`SELECT id FROM ${sale ? 'sales_returns' : 'purchase_returns'} WHERE business_id=? AND ${column}=? LIMIT 1`, input.businessId, input.originalId)) throw new Error('Documents with returns cannot be cancelled. Partial returns and refunds are unsupported here.');
  let settlement: { retainedAdvanceMinor: number; replacementPaymentId: string } | undefined;
  if (paid) settlement = await retainCustomerAdvance(tx, input, original);
  const movements = await tx.getAllAsync<{ rowNumber: number; itemId: string; warehouseId: string; quantity: number; value: number; unitCost: number }>('SELECT rowid AS rowNumber,catalog_item_id AS itemId,warehouse_id AS warehouseId,quantity_delta_milli AS quantity,value_delta_minor AS value,unit_cost_snapshot_minor AS unitCost FROM stock_movements WHERE business_id=? AND source_type=? AND source_id=? ORDER BY rowid', input.businessId, input.originalType, input.originalId);
  for (const movement of movements) {
    if (await tx.getFirstAsync('SELECT id FROM stock_movements WHERE business_id=? AND catalog_item_id=? AND warehouse_id=? AND rowid>? LIMIT 1', input.businessId, movement.itemId, movement.warehouseId, movement.rowNumber)) throw new Error('Later stock activity prevents safe cancellation for this item and warehouse.');
    const balance = await tx.getFirstAsync<{ quantity: number; value: number }>('SELECT quantity_milli AS quantity,inventory_value_minor AS value FROM stock_balances WHERE business_id=? AND catalog_item_id=? AND warehouse_id=?', input.businessId, movement.itemId, movement.warehouseId);
    if (!balance) throw new Error('Original stock balance is unavailable.');
    const quantity = balance.quantity - movement.quantity; const value = balance.value - movement.value;
    if (!Number.isSafeInteger(quantity) || !Number.isSafeInteger(value) || quantity < 0 || value < 0 || (quantity === 0 && value !== 0)) throw new Error('Original stock movement cannot be safely restored.');
    await tx.runAsync('UPDATE stock_balances SET quantity_milli=?,inventory_value_minor=?,updated_at=? WHERE business_id=? AND catalog_item_id=? AND warehouse_id=?', quantity, value, now, input.businessId, movement.itemId, movement.warehouseId);
    await tx.runAsync("INSERT INTO stock_movements (id,business_id,catalog_item_id,warehouse_id,operation_id,movement_type,quantity_delta_milli,value_delta_minor,unit_cost_snapshot_minor,source_type,source_id,transaction_date,created_at,reason) VALUES (?,?,?,?,?,'reversal',?,?,?,'transaction_correction',?,?,?,?)", newUuid(), input.businessId, movement.itemId, movement.warehouseId, input.operationId, -movement.quantity, -movement.value, movement.unitCost, input.originalId, input.transactionDate, now, input.reason.trim());
  }
  await tx.runAsync(`UPDATE ${table} SET state='cancelled',updated_at=? WHERE business_id=? AND id=?`, now, input.businessId, input.originalId);
  return settlement;
}

async function retainCustomerAdvance(tx: DatabaseTransaction, input: CorrectionInput, original: SourceJournal) {
  const invoice = await tx.getFirstAsync<{ customerId: string | null; total: number }>('SELECT customer_id AS customerId,total_minor AS total FROM invoices WHERE business_id=? AND id=?', input.businessId, input.originalId);
  const receipts = await tx.getAllAsync<{ id: string; amount: number; accountId: string; partyId: string; direction: string; historicalMethodMissing: number; method: 'cash' | 'bank' | 'card' | 'cheque' | 'easypaisa' | 'jazzcash' | 'other' }>(`SELECT DISTINCT p.id,p.amount_minor AS amount,p.financial_account_id AS accountId,p.party_id AS partyId,p.direction,p.historical_method_missing AS historicalMethodMissing,p.payment_method AS method FROM payments p JOIN payment_allocations a ON a.business_id=p.business_id AND a.payment_id=p.id WHERE p.business_id=? AND a.invoice_id=? AND p.state='posted'`, input.businessId, input.originalId);
  const receipt = receipts[0];
  if (receipt?.historicalMethodMissing) throw new Error('The original receipt did not record its payment method. Reverse and record the payment separately before cancelling this invoice.');
  if (!invoice?.customerId || receipts.length !== 1 || !receipt || receipt.direction !== 'in' || receipt.partyId !== invoice.customerId || receipt.amount >= invoice.total) throw new Error('Retain advance requires one customer receipt partially paying this invoice. Full cash settlements and multiple receipts are unsupported.');
  const allocations = await tx.getAllAsync<{ invoiceId: string | null; amount: number }>('SELECT invoice_id AS invoiceId,amount_minor AS amount FROM payment_allocations WHERE business_id=? AND payment_id=?', input.businessId, receipt.id);
  if (allocations.length !== 1 || allocations[0]!.invoiceId !== input.originalId || allocations[0]!.amount !== receipt.amount) throw new Error('Retain advance requires the receipt to be allocated wholly and exclusively to this invoice.');
  const later = await tx.getFirstAsync(`SELECT j.id FROM journal_entries j JOIN journal_lines l ON l.business_id=j.business_id AND l.journal_entry_id=j.id WHERE j.business_id=? AND l.party_type='customer' AND l.party_id=? AND j.rowid>? AND NOT (j.source_type IN ('payment','payment_allocation') AND j.source_id=?) LIMIT 1`, input.businessId, invoice.customerId, original.rowNumber, receipt.id);
  if (later) throw new Error('Later customer activity prevents safe cancellation with retained advance.');
  // Reverse the old receipt (and any allocation journal), retain every allocation
  // row as history, then replace the exact cash amount/account with an advance.
  await correctInTransaction(tx, { businessId: input.businessId, operationId: newUuid(), parentOperationId: input.operationId, transactionDate: input.transactionDate, originalType: 'payment', originalId: receipt.id, reason: `Retain customer advance: ${input.reason.trim()}` }, { accountId: receipt.accountId, amountMinor: receipt.amount });
  const replacement = await postPaymentInTransaction(tx, { businessId: input.businessId, operationId: newUuid(), parentOperationId: input.operationId, transactionDate: input.transactionDate, direction: 'in', partyId: invoice.customerId, financialAccountId: receipt.accountId, amountMinor: receipt.amount, method: receipt.method, note: `Advance retained from cancelled invoice ${input.originalId}; replaces receipt ${receipt.id}. ${input.reason.trim()}` });
  return { retainedAdvanceMinor: receipt.amount, replacementPaymentId: replacement.id };
}
