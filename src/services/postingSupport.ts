import type { DatabaseTransaction } from '@/database/client';
import { newUuid } from '@/database/ids';
import { DomainError } from '@/domain/errors';
import { appendAudit, beginOperation, completeOperation } from '@/repositories/operationRepository';
import type { EvidenceRow } from '@/sync/evidence';

export interface PostingContext { businessId: string; operationId: string; transactionDate: string; /** Internal compound-command child, never dispatched independently. */ parentOperationId?: string }

export function assertDate(value: string): void {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(Date.parse(`${value}T00:00:00Z`)) || new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) !== value) throw new Error('Enter a valid transaction date.');
}

export function assertPositiveMinor(value: number): void {
  if (!Number.isSafeInteger(value) || value <= 0) throw new DomainError('INVALID_MONEY', 'Amount must be a positive safe integer in minor units.');
}

/** Must run inside the posting transaction, after completed-operation lookup. */
export async function assertPostingDateOpen(tx: DatabaseTransaction, input: Pick<PostingContext, 'businessId' | 'transactionDate'>): Promise<void> {
  assertDate(input.transactionDate);
  const period = await tx.getFirstAsync<{ startDate: string; endDate: string }>("SELECT start_date AS startDate,end_date AS endDate FROM accounting_periods WHERE business_id=? AND status='closed' AND ? BETWEEN start_date AND end_date LIMIT 1", input.businessId, input.transactionDate);
  if (period) throw new Error(`Accounting period ${period.startDate} to ${period.endDate} is closed. Reopen it before posting.`);
}

export async function startPosting<T>(tx: DatabaseTransaction, input: PostingContext, action: string, now: string): Promise<{ saved?: T; currencyCode: string }> {
  const completed = await beginOperation(tx, { ...input, operationType: action, now, payload: input });
  if (completed?.state === 'completed') {
    if (!completed.resultJson) throw new Error('Completed operation is missing its result.');
    return { saved: JSON.parse(completed.resultJson) as T, currencyCode: '' };
  }
  await assertPostingDateOpen(tx, input);
  const business = await tx.getFirstAsync<{ currencyCode: string }>('SELECT currency_code AS currencyCode FROM businesses WHERE id=? AND archived_at IS NULL', input.businessId);
  if (!business) throw new DomainError('CROSS_BUSINESS_REFERENCE', 'The business is unavailable.');
  return business;
}

export async function financialLedger(tx: DatabaseTransaction, businessId: string, accountId: string): Promise<string> {
  const account = await tx.getFirstAsync<{ key: string }>(`SELECT a.system_key AS key FROM financial_accounts f JOIN chart_of_accounts a ON a.business_id=f.business_id AND a.id=f.ledger_account_id WHERE f.business_id=? AND f.id=? AND f.archived_at IS NULL AND a.archived_at IS NULL`, businessId, accountId);
  if (!account) throw new DomainError('CROSS_BUSINESS_REFERENCE', 'Financial account is unavailable in this business.');
  return account.key;
}

/** Check dated funds and every later day, so backdating cannot overdraw later history. */
export async function assertAvailableFunds(tx: DatabaseTransaction, input: PostingContext, accountId: string, amountMinor: number): Promise<void> {
  const rows = await tx.getAllAsync<{ date: string; delta: number }>(`SELECT j.transaction_date AS date,SUM(l.debit_minor-l.credit_minor) AS delta FROM financial_accounts f JOIN journal_lines l ON l.business_id=f.business_id AND l.account_id=f.ledger_account_id JOIN journal_entries j ON j.business_id=l.business_id AND j.id=l.journal_entry_id WHERE f.business_id=? AND f.id=? AND j.state='posted' GROUP BY j.transaction_date ORDER BY j.transaction_date`, input.businessId, accountId);
  let balance = 0n;
  for (const row of rows.filter((row) => row.date <= input.transactionDate)) balance += BigInt(row.delta);
  if (balance < BigInt(amountMinor)) throw new Error('The account has insufficient funds on the transaction date.');
  for (const row of rows.filter((row) => row.date > input.transactionDate)) {
    balance += BigInt(row.delta);
    if (balance < BigInt(amountMinor)) throw new Error('This backdated transaction would overdraw a later account balance.');
  }
}

export async function resolveWarehouse(tx: DatabaseTransaction, businessId: string, warehouseId?: string): Promise<string> {
  let id = warehouseId;
  if (!id) {
    const setting = await tx.getFirstAsync<{ value: string }>("SELECT value_json AS value FROM business_settings WHERE business_id=? AND key='default_warehouse_id'", businessId);
    id = setting ? JSON.parse(setting.value) as string : undefined;
  }
  if (!id || !await tx.getFirstAsync('SELECT id FROM warehouses WHERE business_id=? AND id=? AND archived_at IS NULL', businessId, id)) throw new DomainError('CROSS_BUSINESS_REFERENCE', 'Warehouse is unavailable in this business.');
  return id;
}

/** Credit may already be consumed by later allocations/refunds, even when a receipt is unallocated. */
export async function assertAvailablePartyCredit(tx: DatabaseTransaction, input: PostingContext, partyType: 'customer' | 'supplier', partyId: string, amountMinor: number): Promise<void> {
  const customer = partyType === 'customer';
  const rows = await tx.getAllAsync<{ date: string; delta: number }>(`SELECT j.transaction_date AS date,SUM(${customer ? 'l.credit_minor-l.debit_minor' : 'l.debit_minor-l.credit_minor'}) AS delta FROM journal_lines l JOIN journal_entries j ON j.business_id=l.business_id AND j.id=l.journal_entry_id JOIN chart_of_accounts a ON a.business_id=l.business_id AND a.id=l.account_id WHERE l.business_id=? AND l.party_type=? AND l.party_id=? AND a.system_key=? AND j.state='posted' GROUP BY j.transaction_date ORDER BY j.transaction_date`, input.businessId, partyType, partyId, customer ? 'customer_advances' : 'supplier_advances');
  let available = 0n;
  for (const row of rows.filter(r => r.date <= input.transactionDate)) available += BigInt(row.delta);
  if (available < BigInt(amountMinor)) throw new Error('Amount exceeds available party credit on this date.');
  for (const row of rows.filter(r => r.date > input.transactionDate)) {
    available += BigInt(row.delta);
    if (available < BigInt(amountMinor)) throw new Error('This posting would consume credit already used by a later posting.');
  }
}

export async function finishPosting(tx: DatabaseTransaction, input: PostingContext, action: string, entityType: string, result: { id: string; number: string; totalMinor: number }, now: string, entityId = result.id, masterBefore?: EvidenceRow): Promise<void> {
  await appendAudit(tx, { id: newUuid(), ...input, action, entityType, entityId, summary: { number: result.number, totalMinor: result.totalMinor }, now });
  await tx.runAsync('INSERT INTO activity_events (id,business_id,operation_id,event_type,title,entity_type,entity_id,created_at) VALUES (?,?,?,?,?,?,?,?)', newUuid(), input.businessId, input.operationId, action, `${entityType} ${result.number}`, entityType, entityId, now);
  await completeOperation(tx, { ...input, entityType, entityId, result, now, masterBefore });
}

export async function assertStockDate(tx: DatabaseTransaction, input: PostingContext, itemId: string, warehouseId: string): Promise<void> {
  const later = await tx.getFirstAsync('SELECT id FROM stock_movements WHERE business_id=? AND catalog_item_id=? AND warehouse_id=? AND transaction_date>? LIMIT 1', input.businessId, itemId, warehouseId, input.transactionDate);
  if (later) throw new Error('Stock transactions cannot predate an existing movement for this item and warehouse.');
}
