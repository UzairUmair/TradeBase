import { useEffect, useRef, useState } from 'react';
import { AppButton, AppText, AppTextInput, Card, SelectField } from '@/components/ui';
import { useDataActions } from '@/hooks/useData';
import { newUuid } from '@/database/ids';
import { parseMinorUnits } from '@/domain/money';
import { getDocumentPreferences, saveDocumentPreferences } from '@/services/masterDataService';
import { storedPaymentMethods, type StoredPaymentMethod } from '@/services/paymentPreferences';

export function DocumentPreferencesPanel({ businessId }: { businessId: string }) {
  return <DocumentForm key={businessId} businessId={businessId} />;
}

type Preferences = Awaited<ReturnType<typeof getDocumentPreferences>>;
type Activity = 'initial' | 'reload' | 'save' | 'committedReload' | null;

function DocumentForm({ businessId }: { businessId: string }) {
  const actions = useDataActions();
  const [data, setData] = useState<Preferences | null>(null);
  const [method, setMethod] = useState<StoredPaymentMethod>('cash'); const [tax, setTax] = useState('0');
  const [prefixes, setPrefixes] = useState<Record<string, string>>({});
  const [error, setError] = useState(''); const [message, setMessage] = useState('');
  const [activity, setActivity] = useState<Activity>('initial');
  const [saved, setSaved] = useState(false);
  const lock = useRef(true);
  const request = useRef<{ payload: string; id: string } | null>(null);

  function populate(value: Preferences) {
    setData(value);
    setMethod(value.defaultPaymentMethod);
    setTax((value.defaultTaxRateBps / 100).toFixed(2));
    setPrefixes(Object.fromEntries(value.sequences.map(row => [row.documentType, row.prefix])));
  }

  useEffect(() => {
    let active = true;
    getDocumentPreferences(businessId).then(value => {
      if (active) populate(value);
    }).catch(cause => { if (active) setError(String(cause)); })
      .finally(() => {
        if (active) { lock.current = false; setActivity(null); }
      });
    return () => { active = false; };
  }, [businessId]);

  async function run(action: 'reload' | 'save' | 'committedReload') {
    if (lock.current || (action === 'save' && !data)) return;
    lock.current = true;
    setActivity(action);
    setError('');
    setMessage('');
    let committed = saved;
    try {
      if (action === 'save' && !committed) {
        const input = { defaultPaymentMethod: method, defaultTaxRateBps: parseMinorUnits(tax), prefixes };
        const payload = JSON.stringify(input);
        // Only an unchanged retry can reuse a request ID.
        if (request.current?.payload !== payload) request.current = { payload, id: newUuid() };
        await saveDocumentPreferences(businessId, input, request.current.id);
        committed = true;
        setSaved(true);
      }
      if (committed) await actions.refresh();
      populate(await getDocumentPreferences(businessId));
      if (committed) {
        setMessage('Preferences saved on this device.');
        setSaved(false);
        request.current = null;
      }
    } catch (cause) {
      const fallback = action === 'save' && !committed ? 'Could not save preferences.' : 'Could not load preferences.';
      setError(`${committed ? 'Saved locally. Retry to reload. ' : ''}${cause instanceof Error ? cause.message : fallback}`);
    } finally {
      lock.current = false;
      setActivity(null);
    }
  }
  const busy = activity !== null;
  const editable = !!data && !busy && !saved;
  function beginEdit() {
    if (!editable || lock.current) return false;
    setMessage('');
    return true;
  }
  return <>
    <AppText>Choose the default method for new payments and the default tax for newly created catalog items. Existing payments, item tax rates and document totals keep their saved values.</AppText>
    <AppText>Payment methods are fixed. The selected financial account still determines which account receives or pays the money.</AppText>
    {!!error && <AppText color="danger">{error}</AppText>}{!!message && <AppText>{message}</AppText>}
    {activity === 'initial' ? <AppText>Loading preferences…</AppText> :
      <AppButton label="Reload preferences" variant="secondary" disabled={busy}
        loading={activity === 'reload'} onPress={() => run('reload')} />}
    <SelectField disabled={!editable} label="Default payment method" value={method} options={storedPaymentMethods.map(value => ({ value, label: value === 'easypaisa' ? 'Easypaisa' : value === 'jazzcash' ? 'JazzCash' : value.charAt(0).toUpperCase() + value.slice(1) }))} onChange={value => { if (beginEdit()) setMethod(value as StoredPaymentMethod); }} />
    <AppTextInput label="Default tax (%)" value={tax} editable={editable} onChangeText={value => { if (beginEdit()) setTax(value); }} keyboardType="decimal-pad" />
    <AppText>Prefix changes apply to future numbers. Existing documents and reserved ranges keep their original prefixes.</AppText>
    {data?.sequences.map(row => <Card key={row.documentType}>
      <AppTextInput label={`${row.documentType.replace(/_/g, ' ')} prefix`} value={prefixes[row.documentType] ?? ''} editable={editable} onChangeText={value => { if (beginEdit()) setPrefixes(current => ({ ...current, [row.documentType]: value })); }} />
      {row.documentType !== 'invoice' && row.documentType !== 'purchase' && <AppText>Saved on this device.</AppText>}
      {data.usesNumberReservations && (row.documentType === 'invoice' || row.documentType === 'purchase')
        ? <AppText>Applies to the next numbering range.</AppText>
        : <AppText>Next: {(prefixes[row.documentType] ?? row.prefix).trim().toUpperCase()}-{String(row.nextNumber).padStart(row.width, '0')}</AppText>}
    </Card>)}
    <AppButton label={saved && activity !== 'save' ? 'Reload saved preferences' : 'Save preferences'}
      disabled={!data || busy} loading={activity === 'save' || activity === 'committedReload'}
      onPress={() => run(saved ? 'committedReload' : 'save')} />
  </>;
}
