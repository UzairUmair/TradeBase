import { inReadTransaction, inWriteTransaction, type DatabaseTransaction } from '@/database/client';
import { newUuid } from '@/database/ids';
import { appendAudit, beginOperation, completeOperation } from '@/repositories/operationRepository';
import { assertDate } from './postingSupport';

export interface AccountingPeriod {
  id: string; businessId: string; startDate: string; endDate: string;
  status: 'closed' | 'reopened'; authorityName: string; reason: string;
  closedAt: string; reopenedAt: string | null; createdAt: string; updatedAt: string;
}
interface LocalAuthority {
  businessId: string; operationId: string; authorityName: string; reason: string; confirmation: string;
}
const columns = 'id,business_id AS businessId,start_date AS startDate,end_date AS endDate,status,authority_name AS authorityName,reason,closed_at AS closedAt,reopened_at AS reopenedAt,created_at AS createdAt,updated_at AS updatedAt';

export function periodConfirmation(action: 'close' | 'reopen', startDate: string, endDate: string): string {
  return `${action.toUpperCase()} ${startDate} ${endDate}`;
}

export async function listAccountingPeriods(businessId: string): Promise<AccountingPeriod[]> {
  return inReadTransaction(tx => tx.getAllAsync<AccountingPeriod>(`SELECT ${columns} FROM accounting_periods WHERE business_id=? ORDER BY start_date DESC`, businessId));
}

function validateAuthority(input: LocalAuthority, action: 'close' | 'reopen', period: { startDate: string; endDate: string }): void {
  if (!input.authorityName.trim()) throw new Error('Enter the name of the local owner or authorized bookkeeper.');
  if (!input.reason.trim()) throw new Error('Explain why this accounting period is being changed.');
  if (input.confirmation !== periodConfirmation(action, period.startDate, period.endDate)) throw new Error('Type the exact period confirmation to continue.');
}

async function finish(tx: DatabaseTransaction, input: LocalAuthority, period: AccountingPeriod, action: string, now: string): Promise<AccountingPeriod> {
  await appendAudit(tx, { ...input, id: newUuid(), action, entityType: 'accounting_period', entityId: period.id,
    summary: { startDate: period.startDate, endDate: period.endDate, authorityName: input.authorityName.trim(), reason: input.reason.trim(), authority: 'local_owner_or_bookkeeper', status: period.status }, now });
  await completeOperation(tx, { ...input, entityType: 'accounting_period', entityId: period.id, result: period, now });
  return period;
}

/** Local ownership acknowledgement; this does not represent cloud authentication. */
export async function closeAccountingPeriod(input: LocalAuthority & { startDate: string; endDate: string }): Promise<AccountingPeriod> {
  return inWriteTransaction(async tx => {
    const now = new Date().toISOString();
    const saved = await beginOperation(tx, { ...input, operationType: 'period.close', now, payload: input });
    if (saved) return JSON.parse(saved.resultJson!) as AccountingPeriod;
    assertDate(input.startDate); assertDate(input.endDate);
    if (input.endDate < input.startDate) throw new Error('Period end cannot precede its start.');
    validateAuthority(input, 'close', input);
    if (!await tx.getFirstAsync('SELECT id FROM businesses WHERE id=? AND archived_at IS NULL', input.businessId)) throw new Error('Business is unavailable.');
    const existing = await tx.getFirstAsync<AccountingPeriod>(`SELECT ${columns} FROM accounting_periods WHERE business_id=? AND start_date=? AND end_date=?`, input.businessId, input.startDate, input.endDate);
    if (existing?.status === 'closed') throw new Error('This accounting period is already closed.');
    if (await tx.getFirstAsync('SELECT id FROM accounting_periods WHERE business_id=? AND start_date<=? AND end_date>=? AND id<>?', input.businessId, input.endDate, input.startDate, existing?.id ?? '')) throw new Error('Accounting periods cannot overlap. Reuse the original period boundaries.');
    // The queue makes this draft check and the lock atomic with every posting.
    if (await tx.getFirstAsync("SELECT id FROM journal_entries WHERE business_id=? AND state='draft' AND transaction_date BETWEEN ? AND ? LIMIT 1", input.businessId, input.startDate, input.endDate)) throw new Error('Resolve draft journal entries before closing this period.');
    const period: AccountingPeriod = { id: existing?.id ?? newUuid(), businessId: input.businessId, startDate: input.startDate, endDate: input.endDate,
      status: 'closed', authorityName: input.authorityName.trim(), reason: input.reason.trim(), closedAt: now, reopenedAt: null, createdAt: existing?.createdAt ?? now, updatedAt: now };
    if (existing) await tx.runAsync("UPDATE accounting_periods SET status='closed',authority_name=?,reason=?,closed_at=?,reopened_at=NULL,updated_at=? WHERE business_id=? AND id=?", period.authorityName, period.reason, now, now, input.businessId, period.id);
    else await tx.runAsync('INSERT INTO accounting_periods (id,business_id,start_date,end_date,status,authority_name,reason,closed_at,reopened_at,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)', period.id, period.businessId, period.startDate, period.endDate, period.status, period.authorityName, period.reason, now, null, now, now);
    return finish(tx, input, period, 'period.closed', now);
  });
}

export async function reopenAccountingPeriod(input: LocalAuthority & { periodId: string }): Promise<AccountingPeriod> {
  return inWriteTransaction(async tx => {
    const now = new Date().toISOString();
    const saved = await beginOperation(tx, { ...input, operationType: `period.reopen:${input.periodId}`, now, payload: input });
    if (saved) return JSON.parse(saved.resultJson!) as AccountingPeriod;
    const period = await tx.getFirstAsync<AccountingPeriod>(`SELECT ${columns} FROM accounting_periods WHERE business_id=? AND id=?`, input.businessId, input.periodId);
    if (!period) throw new Error('Accounting period is unavailable in this business.');
    validateAuthority(input, 'reopen', period);
    if (period.status !== 'closed') throw new Error('This accounting period is already reopened.');
    await tx.runAsync("UPDATE accounting_periods SET status='reopened',authority_name=?,reason=?,reopened_at=?,updated_at=? WHERE business_id=? AND id=?", input.authorityName.trim(), input.reason.trim(), now, now, input.businessId, period.id);
    return finish(tx, input, { ...period, status: 'reopened', authorityName: input.authorityName.trim(), reason: input.reason.trim(), reopenedAt: now, updatedAt: now }, 'period.reopened', now);
  });
}
