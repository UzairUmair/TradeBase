import type { DatabaseTransaction } from '@/database/client';
import { newUuid } from '@/database/ids';
import { assertBalancedJournal, type JournalLine } from '@/domain/accounting/journal';
import { DomainError } from '@/domain/errors';

import { nextDocumentNumber } from './sequenceRepository';

export interface PostJournalInput {
  businessId: string;
  operationId: string;
  transactionDate: string;
  description: string;
  sourceType: string;
  sourceId: string;
  lines: readonly JournalLine[];
  reversalOfId?: string;
  now: string;
}

/** Caller owns the transaction, operation lifecycle, and audit row. */
export async function postJournal(tx: DatabaseTransaction, input: PostJournalInput): Promise<{ id: string; entryNumber: string }> {
  assertBalancedJournal(input.lines);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.transactionDate) ||
      !Number.isFinite(Date.parse(`${input.transactionDate}T00:00:00Z`)) ||
      new Date(`${input.transactionDate}T00:00:00Z`).toISOString().slice(0, 10) !== input.transactionDate) {
    throw new Error('Enter a valid transaction date.');
  }
  const business = await tx.getFirstAsync<{ currencyCode: string }>(
    'SELECT currency_code AS currencyCode FROM businesses WHERE id=? AND archived_at IS NULL', input.businessId,
  );
  if (!business) throw new DomainError('CROSS_BUSINESS_REFERENCE', 'The business is unavailable.');
  const accountIds = new Map<string, string>();
  for (const line of input.lines) {
    if (!accountIds.has(line.accountKey)) {
      const account = await resolvePostingAccount(tx, input.businessId, input.sourceType, line.accountKey);
      if (!account) throw new DomainError('CROSS_BUSINESS_REFERENCE', 'A journal account is unavailable in this business.');
      accountIds.set(line.accountKey, account.id);
    }
    if ((line.partyType === undefined) !== (line.partyId === undefined)) {
      throw new DomainError('CROSS_BUSINESS_REFERENCE', 'Journal party type and identifier must be provided together.');
    }
    if (line.partyType !== undefined) {
      if (line.partyType !== 'customer' && line.partyType !== 'supplier') {
        throw new DomainError('CROSS_BUSINESS_REFERENCE', 'Unsupported journal party type.');
      }
      const query = line.partyType === 'customer'
        ? 'SELECT id FROM customers WHERE business_id=? AND id=?'
        : 'SELECT id FROM suppliers WHERE business_id=? AND id=?';
      const party = await tx.getFirstAsync<{ id: string }>(query, input.businessId, line.partyId!);
      if (!party) throw new DomainError('CROSS_BUSINESS_REFERENCE', 'Journal party is unavailable in this business.');
    }
  }
  const id = newUuid();
  const entryNumber = await nextDocumentNumber(tx, input.businessId, 'journal');
  await tx.runAsync(
    `INSERT INTO journal_entries (id,business_id,operation_id,entry_number,transaction_date,description,source_type,source_id,state,currency_code,created_at,reversal_of_id)
     VALUES (?,?,?,?,?,?,?,?,'draft',?,?,?)`,
    id, input.businessId, input.operationId, entryNumber, input.transactionDate, input.description,
    input.sourceType, input.sourceId, business.currencyCode, input.now, input.reversalOfId ?? null,
  );
  for (const line of input.lines) {
    await tx.runAsync(
      `INSERT INTO journal_lines (id,business_id,journal_entry_id,account_id,party_type,party_id,debit_minor,credit_minor,memo)
       VALUES (?,?,?,?,?,?,?,?,?)`,
      newUuid(), input.businessId, id, accountIds.get(line.accountKey)!, line.partyType ?? null,
      line.partyId ?? null, line.debitMinor, line.creditMinor, line.memo ?? '',
    );
  }
  await tx.runAsync("UPDATE journal_entries SET state='posted',posted_at=? WHERE business_id=? AND id=? AND state='draft'", input.now, input.businessId, id);
  return { id, entryNumber };
}

// Cloud journals consolidate opening equity and drawings into owner_equity.
// Only a recovered chart with that exact identity can use the consolidated row.
export async function resolvePostingAccount(tx: DatabaseTransaction, businessId: string, source: string, key: string) {
  const account = await tx.getFirstAsync<{ id: string }>(
    'SELECT id FROM chart_of_accounts WHERE business_id=? AND system_key=?', businessId, key,
  );
  if (account || !((source === 'opening' && key === 'opening_balance_equity') ||
      (source === 'owner_withdrawal' && key === 'owner_drawings'))) return account;
  return tx.getFirstAsync<{ id: string }>(
    `SELECT id FROM chart_of_accounts WHERE business_id=? AND id=? AND system_key='owner_capital'
      AND account_type='equity' AND code='S:owner_equity' AND archived_at IS NULL`,
    businessId, `server-ledger:${businessId}:owner_equity`,
  );
}
