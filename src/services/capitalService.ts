import { inWriteTransaction } from '@/database/client';
import { newUuid } from '@/database/ids';
import { DomainError } from '@/domain/errors';
import { postJournal } from '@/repositories/journalRepository';
import { appendAudit, beginOperation, completeOperation } from '@/repositories/operationRepository';
import { assertPostingDateOpen } from './postingSupport';

/** A real owner contribution, distinct from sales revenue and customer payments. */
export async function recordOwnerContribution(input: {
  businessId: string;
  operationId: string;
  financialAccountId: string;
  amountMinor: number;
  transactionDate: string;
}): Promise<{ id: string; entryNumber: string }> {
  if (!Number.isSafeInteger(input.amountMinor) || input.amountMinor <= 0) {
    throw new DomainError('INVALID_MONEY', 'Owner contribution must be a positive amount in minor units.');
  }
  return inWriteTransaction(async (tx) => {
    const now = new Date().toISOString();
    const completed = await beginOperation(tx, { ...input, operationType: 'capital.contribute', now, payload: input });
    if (completed) return JSON.parse(completed.resultJson!) as { id: string; entryNumber: string };
    await assertPostingDateOpen(tx, input);
    const account = await tx.getFirstAsync<{ accountKey: string }>(
      `SELECT a.system_key AS accountKey FROM financial_accounts f
       JOIN chart_of_accounts a ON a.business_id=f.business_id AND a.id=f.ledger_account_id
       WHERE f.business_id=? AND f.id=? AND f.archived_at IS NULL AND a.account_type='asset'`,
      input.businessId, input.financialAccountId,
    );
    if (!account?.accountKey) throw new DomainError('CROSS_BUSINESS_REFERENCE', 'Financial account is unavailable in this business.');
    const result = await postJournal(tx, {
      ...input, now, description: 'Owner capital contribution', sourceType: 'owner_contribution', sourceId: input.operationId,
      lines: [
        { accountKey: account.accountKey, debitMinor: input.amountMinor, creditMinor: 0 },
        { accountKey: 'owner_capital', debitMinor: 0, creditMinor: input.amountMinor },
      ],
    });
    await appendAudit(tx, {
      id: newUuid(), ...input, action: 'capital.contributed', entityType: 'journal', entityId: result.id,
      summary: { amountMinor: input.amountMinor, financialAccountId: input.financialAccountId }, now,
    });
    await completeOperation(tx, { ...input, entityType: 'journal', entityId: result.id, result, now });
    return result;
  });
}
