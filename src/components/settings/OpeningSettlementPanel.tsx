import { useEffect, useRef, useState } from 'react';
import { AppButton, AppText, AppTextInput, Card, DateField, SelectField } from '@/components/ui';
import { newUuid } from '@/database/ids';
import { formatMinorUnits, parseMinorUnits } from '@/domain/money';
import { useData, useDataActions } from '@/hooks/useData';
import { listOpeningSettlements, settleOpeningBalance, consumeOpeningAdvance, type OpeningSettlementInput, type SettleableOpening } from '@/services/openingSettlementService';
import { assertDate, assertPositiveMinor } from '@/services/postingSupport';
import { useAppStore } from '@/stores/appStore';
import { todayLocal } from '@/utils/localDate';

export function OpeningSettlementPanel() {
  const data = useData(); const actions = useDataActions();
  const activeBusinessId = useAppStore(state => state.activeBusinessId);
  const [businessId] = useState(activeBusinessId);
  const [rows, setRows] = useState<SettleableOpening[]>([]);
  const [openingId, setOpeningId] = useState(''); const [accountId, setAccountId] = useState('');
  const [advanceAction, setAdvanceAction] = useState('apply'); const [documentId, setDocumentId] = useState('');
  const [date, setDate] = useState(todayLocal); const [amount, setAmount] = useState(''); const [reason, setReason] = useState('');
  const [review, setReview] = useState<OpeningSettlementInput | null>(null);
  const [confirmation, setConfirmation] = useState(''); const [error, setError] = useState('');
  const [busy, setBusy] = useState(false); const [attempted, setAttempted] = useState(false);
  const [posted, setPosted] = useState(false); const [refreshed, setRefreshed] = useState(false);
  const locked = useRef(false); const saved = useRef(false);
  const changed = !businessId || activeBusinessId !== businessId || data.business.id !== businessId;
  const money = (minor: number) => `${data.business.currency} ${formatMinorUnits(minor)}`;
  const name = (row: SettleableOpening) => (row.partyType === 'customer' ? data.customers : data.suppliers).find(p => p.id === row.partyId)?.name ?? row.partyId;
  useEffect(() => {
    let mounted = true;
    if (businessId) listOpeningSettlements(businessId).then(value => { if (mounted) setRows(value); }).catch(cause => { if (mounted) setError(cause instanceof Error ? cause.message : 'Could not load opening balances.'); });
    return () => { mounted = false; };
  }, [businessId]);
  const selected = rows.find(row => row.id === (review?.openingBalanceId ?? openingId));
  const advance = !!selected && selected.amountMinor < 0;
  const documents = selected?.partyType === 'customer' ? data.invoices.filter(d => d.customerId === selected.partyId && d.state === 'final') : data.purchases.filter(d => d.supplierId === selected?.partyId && d.state === 'final');
  const prepare = () => {
    setError('');
    try {
      if (changed || !businessId) throw new Error('The active business changed. Reopen this screen.');
      if (!selected) throw new Error('Choose an opening balance.');
      if ((!advance || advanceAction === 'refund') && !data.accounts.some(a => a.id === accountId)) throw new Error('Choose a financial account.');
      assertDate(date); const amountMinor = parseMinorUnits(amount); assertPositiveMinor(amountMinor);
      if (!reason.trim()) throw new Error('Enter a settlement reason.');
      if (advance && advanceAction === 'apply' && !documents.some(d => d.id === documentId)) throw new Error('Choose an invoice or purchase for this party.');
      if (amountMinor > selected.remainingMinor) throw new Error('Amount exceeds the remaining opening balance.');
      setReview({ businessId, operationId: newUuid(), openingBalanceId: selected.id, financialAccountId: accountId, transactionDate: date, amountMinor, reason: reason.trim(), documentId: advance && advanceAction === 'apply' ? documentId : undefined });
      setConfirmation('');
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Check the settlement details.'); }
  };
  const post = async () => {
    if (locked.current || !review || refreshed) return;
    if (changed) return setError('Return to the original business before retrying.');
    if (!saved.current && confirmation !== 'SETTLE') return setError('Type SETTLE to confirm.');
    locked.current = true; setBusy(true); setAttempted(true); setError('');
    try {
      if (!saved.current) { await (advance ? consumeOpeningAdvance(review) : settleOpeningBalance(review)); saved.current = true; setPosted(true); }
      await actions.refresh();
      if (businessId) setRows(await listOpeningSettlements(businessId));
      setRefreshed(true);
    } catch (cause) { setError(`${saved.current ? 'Settlement posted. Retry to reload. ' : ''}${cause instanceof Error ? cause.message : 'Could not settle opening balance.'}`); }
    finally { locked.current = false; setBusy(false); }
  };
  return <>
    <Card><AppText variant="title">Settle opening balances</AppText><AppText>Receive or pay historical debt. Apply opening advances to invoices or purchases without moving cash, or refund the unused credit.</AppText></Card>
    {changed && <AppText color="danger">The active business changed. Reopen this screen.</AppText>}
    {!review ? <>
      <SelectField label="Opening balance" required searchable value={openingId} options={rows.filter(r => r.remainingMinor > 0).map(r => ({ value: r.id, label: `${r.amountMinor < 0 ? 'Advance ·' : r.partyType === 'customer' ? 'Receive from' : 'Pay'} ${name(r)} · ${money(r.remainingMinor)}` }))} onChange={value => { setOpeningId(value); setDocumentId(''); }} />
      {selected && <AppText>Opening date: {selected.date} · Remaining: {money(selected.remainingMinor)}</AppText>}
      {!rows.some(r => r.remainingMinor > 0) && <AppText>No opening balances remain to settle.</AppText>}
      {advance && <SelectField label="Use advance" value={advanceAction} options={[{ value: 'apply', label: 'Apply to invoice / purchase' }, { value: 'refund', label: selected?.partyType === 'customer' ? 'Refund customer' : 'Receive supplier refund' }]} onChange={setAdvanceAction} />}
      {advance && advanceAction === 'apply' && <SelectField label={selected?.partyType === 'customer' ? 'Invoice' : 'Purchase'} required searchable value={documentId} options={documents.map(d => ({ value: d.id, label: d.number }))} onChange={setDocumentId} />}
      {(!advance || advanceAction === 'refund') && <SelectField label="Cash / bank account" required value={accountId} options={data.accounts.map(a => ({ value: a.id, label: a.name }))} onChange={setAccountId} />}
      <DateField label="Settlement date" required value={date} onChange={setDate} />
      <AppTextInput label="Amount" required value={amount} onChangeText={setAmount} keyboardType="decimal-pad" prefix={data.business.currency} helper="Digits and a decimal point, up to two decimal places; no commas." />
      <AppTextInput label="Reason / reference" required value={reason} onChangeText={setReason} multiline />
      <AppButton label="Review settlement" disabled={changed} onPress={prepare} />
    </> : <Card tone={posted ? 'mint' : 'warning'}>
      <AppText variant="title">{posted ? 'Settlement posted' : 'Confirm settlement'}</AppText>
      <AppText>{advance ? review.documentId ? 'Apply advance for' : 'Refund advance for' : selected?.partyType === 'customer' ? 'Receive from' : 'Pay'} {selected ? name(selected) : review.openingBalanceId}: {money(review.amountMinor)}</AppText>
      <AppText>{review.documentId ? `Document: ${documents.find(d => d.id === review.documentId)?.number} · No cash movement` : `Account: ${data.accounts.find(a => a.id === review.financialAccountId)?.name}`} · Date: {review.transactionDate}</AppText>
      <AppText>Reason: {review.reason}</AppText>
      {!posted && <AppTextInput label="Type SETTLE to confirm" value={confirmation} onChangeText={setConfirmation} editable={!busy} autoCapitalize="characters" autoCorrect={false} />}
      {!refreshed && <AppButton label={posted ? 'Reload settlement' : attempted ? 'Retry same settlement' : 'Post settlement'} loading={busy} disabled={changed} onPress={post} />}
      {!attempted && <AppButton label="Edit details" variant="secondary" onPress={() => setReview(null)} />}
      {attempted && !posted && <AppText>Retries preserve the reviewed details and operation to avoid duplicate payments. Reopen this screen to change a rejected settlement.</AppText>}
      {refreshed && <AppButton label="Settle another opening debt" variant="secondary" disabled={changed} onPress={() => { saved.current = false; setReview(null); setPosted(false); setRefreshed(false); setAttempted(false); setAmount(''); setReason(''); setConfirmation(''); }} />}
    </Card>}
    {!!error && <AppText color="danger" accessibilityLiveRegion="polite">{error}</AppText>}
  </>;
}
