import { useEffect, useRef, useState } from 'react';
import { AppButton, AppText, AppTextInput, Card, SelectField } from '@/components/ui';
import { useDataActions } from '@/hooks/useData';
import { newUuid } from '@/database/ids';
import { parseMinorUnits } from '@/domain/money';
import { getDocumentPreferences, saveDocumentPreferences } from '@/services/masterDataService';
import { storedPaymentMethods, type StoredPaymentMethod } from '@/services/paymentPreferences';

export function DocumentPreferencesPanel({ businessId }: { businessId: string }) {
  const actions = useDataActions();
  const [data, setData] = useState<Awaited<ReturnType<typeof getDocumentPreferences>> | null>(null);
  const [method, setMethod] = useState<StoredPaymentMethod>('cash'); const [tax, setTax] = useState('0');
  const [prefixes, setPrefixes] = useState<Record<string, string>>({});
  const [error, setError] = useState(''); const [message, setMessage] = useState(''); const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0); const [saved, setSaved] = useState(false);
  const lock = useRef(false); const operationId = useRef(newUuid());
  useEffect(() => {
    let active = true;
    getDocumentPreferences(businessId).then(value => {
      if (!active) return;
      setData(value); setMethod(value.defaultPaymentMethod); setTax((value.defaultTaxRateBps / 100).toFixed(2));
      setPrefixes(Object.fromEntries(value.sequences.map(row => [row.documentType, row.prefix]))); setError('');
    }).catch(cause => { if (active) setError(String(cause)); });
    return () => { active = false; };
  }, [businessId, attempt]);
  const save = async () => {
    if (lock.current || !data) return;
    lock.current = true; setBusy(true); setError(''); setMessage('');
    let committed = saved;
    try {
      if (!committed) {
        await saveDocumentPreferences(businessId, { defaultPaymentMethod: method, defaultTaxRateBps: parseMinorUnits(tax), prefixes }, operationId.current);
        committed = true; setSaved(true);
      }
      await actions.refresh(); setData(await getDocumentPreferences(businessId));
      setMessage('Preferences saved on this device.'); setSaved(false); operationId.current = newUuid();
    } catch (cause) { setError(`${committed ? 'Saved locally. Retry to reload. ' : ''}${cause instanceof Error ? cause.message : 'Could not save preferences.'}`); }
    finally { lock.current = false; setBusy(false); }
  };
  const editable = !!data && !busy && !saved;
  return <>
    <AppText>Choose the default method for new payments and the default tax for newly created catalog items. Existing payments, item tax rates and document totals keep their saved values.</AppText>
    <AppText>Payment methods are fixed. The selected financial account still determines which account receives or pays the money.</AppText>
    {!!error && <AppText color="danger">{error}</AppText>}{!!message && <AppText>{message}</AppText>}
    <AppButton label="Reload preferences" variant="secondary" disabled={busy} onPress={() => saved ? save() : setAttempt(value => value + 1)} />
    <SelectField label="Default payment method" value={method} options={storedPaymentMethods.map(value => ({ value, label: value === 'easypaisa' ? 'Easypaisa' : value === 'jazzcash' ? 'JazzCash' : value.charAt(0).toUpperCase() + value.slice(1) }))} onChange={value => { if (editable) setMethod(value as StoredPaymentMethod); }} />
    <AppTextInput label="Default tax (%)" value={tax} editable={editable} onChangeText={setTax} keyboardType="decimal-pad" />
    <AppText>Prefix changes apply to future numbers. Existing documents and reserved ranges keep their original prefixes.</AppText>
    {data?.sequences.map(row => <Card key={row.documentType}>
      <AppTextInput label={`${row.documentType.replace(/_/g, ' ')} prefix`} value={prefixes[row.documentType] ?? ''} editable={editable} onChangeText={value => setPrefixes(current => ({ ...current, [row.documentType]: value }))} />
      {row.documentType !== 'invoice' && row.documentType !== 'purchase' && <AppText>Saved on this device.</AppText>}
      {data.usesNumberReservations && (row.documentType === 'invoice' || row.documentType === 'purchase')
        ? <AppText>Applies to the next numbering range.</AppText>
        : <AppText>Next: {(prefixes[row.documentType] ?? row.prefix).trim().toUpperCase()}-{String(row.nextNumber).padStart(row.width, '0')}</AppText>}
    </Card>)}
    <AppButton label={saved ? 'Reload saved preferences' : 'Save preferences'} disabled={!data} loading={busy} onPress={save} />
  </>;
}
