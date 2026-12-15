import { inWriteTransaction } from '@/database/client';
import { newUuid } from '@/database/ids';
import { reverseJournalLines, type JournalLine } from '@/domain/accounting/journal';
import { DomainError } from '@/domain/errors';
import { postJournal } from '@/repositories/journalRepository';
import { appendAudit, beginOperation, completeOperation } from '@/repositories/operationRepository';
import { assertPostingDateOpen } from './postingSupport';

/** Correct posted history by appending an exact reversal; the source stays immutable. */
export async function reverseJournal(input: {
  businessId: string;
  operationId: string;
  journalId: string;
  transactionDate: string;
  reason: string;
}): Promise<{ id: string; entryNumber: string }> {
  if (!input.reason.trim()) throw new Error('A reversal reason is required.');
  return inWriteTransaction(async (tx) => {
    const now = new Date().toISOString();
    const completed = await beginOperation(tx, { ...input, operationType: `journal.reverse:${input.journalId}`, now, payload: input });
    if (completed) return JSON.parse(completed.resultJson!) as { id: string; entryNumber: string };
    await assertPostingDateOpen(tx, input);
    const source = await tx.getFirstAsync<{ id: string }>(
      "SELECT id FROM journal_entries WHERE business_id=? AND id=? AND state='posted'", input.businessId, input.journalId,
    );
    if (!source) throw new DomainError('CROSS_BUSINESS_REFERENCE', 'The posted journal is unavailable in this business.');
    const prior = await tx.getFirstAsync<{ id: string }>(
      'SELECT id FROM journal_entries WHERE business_id=? AND reversal_of_id=?', input.businessId, input.journalId,
    );
    if (prior) throw new DomainError('DUPLICATE_OPERATION', 'This journal has already been reversed.');
    const lines = await tx.getAllAsync<Omit<JournalLine, 'partyType' | 'partyId'> & { partyType: JournalLine['partyType'] | null; partyId: string | null }>(
      `SELECT a.system_key AS accountKey,l.debit_minor AS debitMinor,l.credit_minor AS creditMinor,
              l.party_type AS partyType,l.party_id AS partyId,l.memo
       FROM journal_lines l JOIN chart_of_accounts a ON a.business_id=l.business_id AND a.id=l.account_id
       WHERE l.business_id=? AND l.journal_entry_id=? ORDER BY l.id`, input.businessId, input.journalId,
    );
    const result = await postJournal(tx, {
      ...input, now, description: input.reason.trim(), sourceType: 'journal_reversal', sourceId: input.journalId,
      reversalOfId: input.journalId,
      lines: reverseJournalLines(lines.map((line) => ({ ...line, partyType: line.partyType ?? undefined, partyId: line.partyId ?? undefined }))),
    });
    await appendAudit(tx, {
      id: newUuid(), ...input, action: 'journal.reversed', entityType: 'journal', entityId: result.id,
      summary: { originalJournalId: input.journalId }, now,
    });
    await completeOperation(tx, { ...input, entityType: 'journal', entityId: result.id, result, now });
    return result;
  });
}
