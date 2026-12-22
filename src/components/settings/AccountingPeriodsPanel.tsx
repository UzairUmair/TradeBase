import { useTranslation } from 'react-i18next';
import { useEffect, useRef, useState } from 'react';
import { AppButton, AppText, AppTextInput, Card, DateField, LoadingState } from '@/components/ui';
import { newUuid } from '@/database/ids';
import { closeAccountingPeriod, listAccountingPeriods, periodConfirmation, reopenAccountingPeriod, type AccountingPeriod } from '@/services/accountingPeriodService';
import { assertDate } from '@/services/postingSupport';
import { useAppStore } from '@/stores/appStore';
import { todayLocal } from '@/utils/localDate';

type Request = Parameters<typeof closeAccountingPeriod>[0] & { periodId?: string };

export function AccountingPeriodsPanel() {
  const { i18n } = useTranslation();
  const text = (en: string, ur: string) => i18n.language.startsWith('ur') ? ur : en;
  const [loadAttempt, setLoadAttempt] = useState(0);
  const activeBusinessId = useAppStore(state => state.activeBusinessId);
  const [businessId] = useState(activeBusinessId);
  const [periods, setPeriods] = useState<AccountingPeriod[] | null | undefined>(undefined);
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
  const [lastBusiness, setLastBusiness] = useState(activeBusinessId);
  if (lastBusiness !== activeBusinessId) {
    setLastBusiness(activeBusinessId);
    setPeriods(undefined);
  }
  const action = selected?.status === 'closed' ? 'reopen' : 'close';
  const expected = periodConfirmation(action, startDate, endDate);
  const refresh = () => {
    setPeriods(undefined);
    setLoadAttempt(value => value + 1);
  };
  useEffect(() => {
    let active = true;
    if (!changed && businessId) void listAccountingPeriods(businessId).then(rows => { if (active) setPeriods(rows); }).catch(() => { if (active) setPeriods(null); });
    return () => { active = false; };
  }, [businessId, changed, loadAttempt]);

  const submit = async () => {
    if (writing.current || !periods || changed || !businessId) return;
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
      refresh();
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
    {changed || !businessId ? <AppText color="danger">{text('Reopen this screen with the correct business selected.', 'درست کاروبار منتخب کر کے یہ صفحہ دوبارہ کھولیں۔')}</AppText>
      : periods === undefined ? <LoadingState compact label={text('Loading accounting periods…', 'حسابی ادوار لوڈ ہو رہے ہیں…')} />
      : periods === null ? <Card>
        <AppText color="danger">{text('Could not load accounting periods.', 'حسابی ادوار لوڈ نہیں ہو سکے۔')}</AppText>
        <AppButton label={text('Try again', 'دوبارہ کوشش کریں')} onPress={refresh} />
      </Card> : <>
    {periods.map(period => <Card key={period.id}>
      <AppText variant="title">{period.startDate} — {period.endDate}</AppText>
      <AppText>{period.status === 'closed' ? 'Closed' : 'Reopened'} · {period.authorityName}</AppText>
      <AppText>{period.reason}</AppText>
      <AppText>Last changed: {period.updatedAt}</AppText>
      <AppButton label={period.status === 'closed' ? 'Review reopening' : 'Review closing again'} disabled={busy || !!pending || changed} onPress={() => choose(period)} />
    </Card>)}
    {!busy && !periods.length && <AppText>{text('No closed accounting periods yet.', 'ابھی کوئی حسابی دور بند نہیں ہوا۔')}</AppText>}
    <AppText variant="title">{selected ? `${action === 'close' ? 'Close again' : 'Reopen'} selected period` : 'Close a period'}</AppText>
    {selected || pending ? <AppText>{startDate} through {endDate}, inclusive</AppText> : <>
      <DateField label="Start date" value={startDate} onChange={value => { if (!pending) setStartDate(value); }} />
      <DateField label="End date" value={endDate} onChange={value => { if (!pending) setEndDate(value); }} />
    </>}
    <AppTextInput label="Local owner / authorized bookkeeper name" value={authorityName} editable={!pending && !busy} onChangeText={setAuthorityName} />
    <AppTextInput label="Reason for closing or reopening" value={reason} editable={!pending && !busy} onChangeText={setReason} multiline />
    <AppText>Type exactly: {expected}</AppText>
    <AppTextInput label="Period confirmation" value={confirmation} editable={!pending && !busy} onChangeText={setConfirmation} autoCapitalize="none" />
    {!!error && <AppText color="danger">{error}</AppText>}
    {!!message && <AppText>{message}</AppText>}
    {!!pending && !busy && <AppText>{text('Retry uses the same saved details and operation ID.', 'دوبارہ کوشش میں وہی محفوظ تفصیلات اور کارروائی کی شناخت استعمال ہوں گی۔')}</AppText>}
    <AppButton loading={busy} label={busy ? text('Updating period…', 'حسابی دور تبدیل ہو رہا ہے…')
      : pending ? text('Retry saved attempt', 'محفوظ کوشش دہرائیں')
      : action === 'close' ? text('Close period', 'دور بند کریں') : text('Reopen period', 'دور دوبارہ کھولیں')} disabled={busy || changed || !businessId} onPress={() => { void submit(); }} />
    <AppButton label="Start a new review" variant="secondary" disabled={busy || changed} onPress={() => choose(null)} />
    </>}
  </>;
}
