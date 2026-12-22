import { useTranslation } from 'react-i18next';
import { TriangleAlert } from 'lucide-react-native';
import { colors } from '@/theme';
import { useEffect, useRef, useState } from 'react';
import { inReadTransaction } from '@/database/client';
import { AppButton, AppText, AppTextInput, BottomSheet, Card } from '@/components/ui';
import { newUuid } from '@/database/ids';
import { useData, useDataActions } from '@/hooks/useData';
import { correctTransaction, type CorrectionType } from '@/services/correctionService';
import { assertDate } from '@/services/postingSupport';
import { todayLocal } from '@/utils/localDate';

export function CorrectionPanel({ originalType, originalId, invoiceNumber, partial, close }: { invoiceNumber?:string; partial?:boolean; close?:()=>void; originalType: CorrectionType; originalId: string }) {
  const db = useData(); const { refresh } = useDataActions();
  const { t } = useTranslation('commerceV2');
  const [reason, setReason] = useState(''); const [date, setDate] = useState(todayLocal);
  const [retainAdvance, setRetainAdvance] = useState(false);
  const [confirming, setConfirming] = useState(false); const [busy, setBusy] = useState(false);
  const [error, setError] = useState(''); const [saved, setSaved] = useState(false);
  const [wasCommitted, setWasCommitted] = useState(false);
  const [history, setHistory] = useState<{ dataset: typeof db; reason: string | null; error?: string } | null>(null);
  const operation = useRef(newUuid()); const lock = useRef(false); const committed = useRef(false);
  const cancel = originalType === 'invoice' || originalType === 'purchase';
  useEffect(() => {
    let active = true;
    inReadTransaction(tx => tx.getFirstAsync<{ reason: string }>('SELECT reason FROM transaction_corrections WHERE business_id=? AND original_type=? AND original_id=?', db.business.id, originalType, originalId)).then(row => { if (active) setHistory({ dataset: db, reason: row?.reason ?? null }); }).catch(cause => { if (active) setHistory({ dataset: db, reason: null, error: cause instanceof Error ? cause.message : 'Could not load correction history.' }); });
    return () => { active = false; };
  }, [db, originalType, originalId]);
  async function save() {
    if (lock.current) return;
    lock.current = true; setBusy(true); setError('');
    try {
      if (!committed.current) {
        await correctTransaction({ businessId: db.business.id, originalType, originalId, operationId: operation.current, transactionDate: date, reason, settlementPolicy: retainAdvance ? 'retain_customer_advance' : undefined });
        committed.current = true;
        setWasCommitted(true);
      }
      await refresh(); setSaved(true);
    } catch (cause) { setError(`${committed.current ? 'Correction saved. Retry to reload. ' : ''}${cause instanceof Error ? cause.message : 'Could not save correction.'}`); }
    finally { lock.current = false; setBusy(false); }
  }
  if (saved) return <Card><AppText>Correction saved. The original record and its history are retained.</AppText></Card>;
  if (history?.dataset !== db) return <AppText>Loading correction history…</AppText>;
  if (history.reason) return <Card><AppText variant="title">{cancel ? 'Document cancelled' : 'Transaction reversed'}</AppText><AppText>{history.reason}</AppText><AppText>The original record and its history are retained.</AppText></Card>;
  if (history.error) return <AppText color="danger">{history.error}</AppText>;
  let validDate = true;
  try { assertDate(date); } catch { validDate = false; }
  const form = <Card style={{gap:12}}>
    {close && <TriangleAlert color={colors.warning}/>}
    <AppText variant="title">{invoiceNumber ?? (cancel ? 'Cancel document' : 'Reverse transaction')}</AppText>
    <AppText>{cancel ? 'Documents without returns or later stock movements can be cancelled. Paid documents require a supported settlement choice.' : 'The transaction will be offset and its history retained. Dependent activity may prevent reversal.'}</AppText>
    {originalType === 'invoice' && <><AppButton label={retainAdvance ? 'Retain customer advance: yes' : 'Retain customer advance: no'} variant="secondary" disabled={busy || wasCommitted} onPress={() => { setRetainAdvance(value => !value); setConfirming(false); }}/><AppText>{retainAdvance ? 'For one receipt partially paying only this invoice: preserve the original receipt and allocations as reversed history, and create a replacement receipt as reusable customer advance. Cash stays unchanged. Returns, multiple receipts and later dependent activity are rejected.' : 'Default: only unpaid invoices can be cancelled. For a partially paid invoice, you may explicitly retain its receipt as customer advance.'}</AppText></>}
    <AppTextInput label="Correction date (YYYY-MM-DD)" value={date} editable={!busy && !wasCommitted} onChangeText={value => { setDate(value); setConfirming(false); }}/>
    <AppTextInput label="Reason" required multiline value={reason} editable={!busy && !wasCommitted} onChangeText={value => { setReason(value); setConfirming(false); }}/>
    {confirming && <AppText>Confirm this correction? The original transaction will remain in your records with an offsetting entry.</AppText>}
    {!!error && <AppText color="danger">{error}</AppText>}
    {close && !wasCommitted && <AppButton label={t('keepBill')} disabled={busy} onPress={close}/>}
    <AppButton label={wasCommitted ? 'Reload corrected records' : confirming ? 'Confirm correction' : cancel ? 'Cancel document…' : 'Reverse transaction…'} variant="dangerOutline" disabled={!wasCommitted && (!reason.trim() || !validDate || (close !== undefined && Boolean(partial)!==retainAdvance))} loading={busy} onPress={() => { if (confirming || committed.current) void save(); else setConfirming(true); }}/>
  </Card>;
  return close ? <BottomSheet visible title={t('cancelTitle')} onClose={()=>{if(!lock.current && !committed.current) close();}}>{form}</BottomSheet> : form;
}

/** Transfer and owner postings have no document detail route; expose them on the account. */
export function AccountCorrections({ accountId }: { accountId: string }) {
  const db = useData();
  const [loaded, setLoaded] = useState<{ dataset: typeof db; rows: { id: string; type: CorrectionType; number: string }[]; error?: string } | null>(null);
  useEffect(() => {
    let active = true;
    inReadTransaction(tx => tx.getAllAsync<{ id: string; type: CorrectionType; number: string }>(`SELECT DISTINCT CASE WHEN j.source_type='account_transfer' THEN j.source_id ELSE j.id END AS id,j.source_type AS type,j.entry_number AS number FROM journal_entries j JOIN journal_lines l ON l.business_id=j.business_id AND l.journal_entry_id=j.id JOIN financial_accounts f ON f.business_id=l.business_id AND f.ledger_account_id=l.account_id WHERE j.business_id=? AND f.id=? AND j.state='posted' AND j.source_type IN ('account_transfer','owner_contribution','owner_withdrawal') AND NOT EXISTS (SELECT 1 FROM journal_entries r WHERE r.business_id=j.business_id AND r.reversal_of_id=j.id) ORDER BY j.transaction_date DESC,j.rowid DESC`, db.business.id, accountId)).then(rows => { if (active) setLoaded({ dataset: db, rows }); }).catch(cause => { if (active) setLoaded({ dataset: db, rows: [], error: cause instanceof Error ? cause.message : 'Could not load correctable transactions.' }); });
    return () => { active = false; };
  }, [db, accountId]);
  if (loaded?.dataset !== db) return <AppText>Loading correctable account transactions…</AppText>;
  return <>{loaded.error && <AppText color="danger">{loaded.error}</AppText>}{loaded.rows.map(row => <Card key={`${row.type}:${row.id}`}><AppText>{row.number} · {row.type.replace(/_/g, ' ')}</AppText><CorrectionPanel originalType={row.type} originalId={row.id}/></Card>)}</>;
}
