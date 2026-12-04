import { useCallback, useEffect, useRef, useState } from 'react';
import { AppButton, AppText, AppTextInput, Card, DateField } from '@/components/ui';
import { newUuid } from '@/database/ids';
import { closeAccountingPeriod, listAccountingPeriods, periodConfirmation, reopenAccountingPeriod, type AccountingPeriod } from '@/services/accountingPeriodService';
import { assertDate } from '@/services/postingSupport';
import { useAppStore } from '@/stores/appStore';
import { todayLocal } from '@/utils/localDate';

type Request = Parameters<typeof closeAccountingPeriod>[0] & { periodId?: string };

export function AccountingPeriodsPanel() {
  const activeBusinessId = useAppStore(state => state.activeBusinessId);
  const [businessId] = useState(activeBusinessId);
  const [periods, setPeriods] = useState<AccountingPeriod[]>([]);
  const [selected, setSelected] = useState<AccountingPeriod | null>(null);
  const [startDate, setStartDate] = useState(todayLocal);
  const [endDate, setEndDate] = useState(todayLocal);
  const [authorityName, setAuthorityName] = useState('');
  const [reason, setReason] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [pending, setPending] = useState<Request | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const writing = useRef(false);
  const changed = activeBusinessId !== businessId;
  const action = selected?.status === 'closed' ? 'reopen' : 'close';
  const expected = periodConfirmation(action, startDate, endDate);
  const reload = useCallback(async () => { if (businessId) setPeriods(await listAccountingPeriods(businessId)); }, [businessId]);
  useEffect(() => {
    let active = true;
    if (businessId) void listAccountingPeriods(businessId).then(rows => { if (active) setPeriods(rows); }).catch(cause => { if (active) setError(cause instanceof Error ? cause.message : 'Could not load periods.'); });
    return () => { active = false; };
  }, [businessId]);

  const submit = async () => {
    if (writing.current || changed || !businessId) return;
    writing.current = true; setBusy(true); setError(''); setMessage('');
    try {
      let request = pending;
      if (!request) {
        assertDate(startDate); assertDate(endDate);
        if (endDate < startDate) throw new Error('Period end cannot precede its start.');
        if (!authorityName.trim() || !reason.trim()) throw new Error('Enter your authority name and the reason for this change.');
        if (confirmation !== expected) throw new Error('Type the exact confirmation shown below.');
        request = { businessId, operationId: newUuid(), startDate, endDate, authorityName, reason, confirmation, ...(action === 'reopen' && selected ? { periodId: selected.id } : {}) };
        setPending(request);
      }
      if (request.periodId) await reopenAccountingPeriod({ ...request, periodId: request.periodId });
      else await closeAccountingPeriod(request);
      await reload();
      setPending(null); setSelected(null); setReason(''); setConfirmation('');
      setMessage('Accounting period updated. The change and your reason are recorded in audit history.');
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not update the accounting period.'); }
    finally { writing.current = false; setBusy(false); }
  };
  const choose = (period: AccountingPeriod | null) => {
    setPending(null); setSelected(period); setReason(''); setConfirmation(''); setError(''); setMessage('');
    if (period) { setStartDate(period.startDate); setEndDate(period.endDate); }
  };

  return <>
    <Card>
      <AppText variant="title">Protect completed accounts</AppText>
      <AppText>Closed dates include both the start and end day. New accounting and stock postings dated in the period are blocked, including backdated entries, opening balances and corrections. Post corrections on an open date, or reopen the period deliberately.</AppText>
      <AppText>Only the local business owner or a bookkeeper authorized by them should close or reopen periods. Entering your name acknowledges that local authority; it is recorded with your reason on this device.</AppText>
    </Card>
    {changed && <AppText color="danger">The business changed. Reopen this screen before making changes.</AppText>}
    {periods.map(period => <Card key={period.id}>
      <AppText variant="title">{period.startDate} — {period.endDate}</AppText>
      <AppText>{period.status === 'closed' ? 'Closed' : 'Reopened'} · {period.authorityName}</AppText>
      <AppText>{period.reason}</AppText>
      <AppText>Last changed: {period.updatedAt}</AppText>
      <AppButton label={period.status === 'closed' ? 'Review reopening' : 'Review closing again'} disabled={busy || !!pending || changed} onPress={() => choose(period)} />
    </Card>)}
    {!periods.length && <AppText>No closed accounting periods yet.</AppText>}
    <AppText variant="title">{selected ? `${action === 'close' ? 'Close again' : 'Reopen'} selected period` : 'Close a period'}</AppText>
    {selected ? <AppText>{startDate} through {endDate}, inclusive</AppText> : <>
      <DateField label="Start date" value={startDate} onChange={value => { if (!pending) setStartDate(value); }} />
      <DateField label="End date" value={endDate} onChange={value => { if (!pending) setEndDate(value); }} />
    </>}
    <AppTextInput label="Local owner / authorized bookkeeper name" value={authorityName} editable={!pending && !busy} onChangeText={setAuthorityName} />
    <AppTextInput label="Reason for closing or reopening" value={reason} editable={!pending && !busy} onChangeText={setReason} multiline />
    <AppText>Type exactly: {expected}</AppText>
    <AppTextInput label="Period confirmation" value={confirmation} editable={!pending && !busy} onChangeText={setConfirmation} autoCapitalize="none" />
    {!!error && <AppText color="danger">{error}</AppText>}
    {!!message && <AppText>{message}</AppText>}
    {!!pending && <AppText>This attempt is preserved. Retry uses the same operation and safely reloads a change that already completed.</AppText>}
    <AppButton label={pending ? 'Retry saved attempt' : action === 'close' ? 'Close period' : 'Reopen period'} disabled={busy || changed || !businessId} onPress={() => { void submit(); }} />
    <AppButton label="Start a new review" variant="secondary" disabled={busy || changed} onPress={() => choose(null)} />
  </>;
}
