import { useEffect, useRef, useState } from 'react';
import { router } from 'expo-router';
import { AppButton, AppHeader, AppText, AppTextInput, ScreenContainer, SelectField } from '@/components/ui';
import { useData, useDataActions } from '@/hooks/useData';
import { parseMinorUnits } from '@/domain/money';
import { newUuid } from '@/database/ids';
import type { CatalogInput } from '@/repositories/masterDataRepository';
import { createOrUpdateCatalogItem, getCatalogEditorItem } from '@/services/masterDataService';
import { toast } from '@/stores/uiStore';

export function ServiceEditorScreen({ id }: { id?: string }) {
  const data = useData(); const actions = useDataActions();
  const [businessId] = useState(data.business.id);
  const [stored, setStored] = useState<CatalogInput | null>(null);
  const [name, setName] = useState(''); const [code, setCode] = useState('');
  const [rate, setRate] = useState(''); const [description, setDescription] = useState('');
  const [tax, setTax] = useState(String(data.business.defaultTaxRate));
  const [categoryId, setCategoryId] = useState(id ? '' : data.categories.find(c => c.kind === 'service')?.id ?? '');
  const [unitId, setUnitId] = useState(id ? '' : data.units[0]?.id ?? '');
  const [loaded, setLoaded] = useState(!id); const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState(''); const [saving, setSaving] = useState(false);
  const [hasSaved, setHasSaved] = useState(false);
  const lock = useRef(false); const operationId = useRef(newUuid()); const savedId = useRef<string | null>(null);
  useEffect(() => {
    if (!id) return;
    let active = true;
    getCatalogEditorItem(businessId, id).then(item => {
      if (!active) return;
      if (!item || item.itemType !== 'service') throw new Error('This service is unavailable in this business.');
      setStored(item); setName(item.name); setCode(item.sku ?? ''); setRate(((item.retailPriceMinor ?? 0) / 100).toFixed(2));
      setDescription(item.description ?? ''); setTax(((item.taxRateBps ?? 0) / 100).toFixed(2));
      setCategoryId(item.categoryId ?? ''); setUnitId(item.unitId); setLoaded(true); setError('');
    }).catch(cause => { if (active) setError(cause instanceof Error ? cause.message : 'Could not load service.'); });
    return () => { active = false; };
  }, [businessId, id, attempt]);
  const save = async () => {
    if (lock.current || !loaded) return;
    lock.current = true; setSaving(true); setError('');
    try {
      if (data.business.id !== businessId) throw new Error('The active business changed. Reopen this form before saving.');
      if (!savedId.current) {
        const retailPriceMinor = parseMinorUnits(rate); const taxRateBps = parseMinorUnits(tax);
        if (!name.trim() || !unitId || retailPriceMinor < 0) throw new Error('Enter a service name, unit and non-negative rate.');
        if (taxRateBps < 0 || taxRateBps > 10000) throw new Error('Tax must be between 0% and 100%.');
        savedId.current = await createOrUpdateCatalogItem(businessId, { ...stored, itemType: 'service', name, sku: code, categoryId: categoryId || undefined, unitId, retailPriceMinor, description, taxRateBps, tracksInventory: false }, id, operationId.current);
        setHasSaved(true);
      }
      await actions.refresh(); toast.success('Service saved on this device'); router.replace('/services');
    } catch (cause) { setError(`${savedId.current ? 'Saved locally. Retry to reload. ' : ''}${cause instanceof Error ? cause.message : 'Could not save service.'}`); }
    finally { lock.current = false; setSaving(false); }
  };
  const editable = loaded && !saving && !hasSaved && data.business.id === businessId;
  return <ScreenContainer header={<AppHeader title={id ? 'Edit service' : 'New service'} />}>
    {!loaded && !error && <AppText>Loading service…</AppText>}
    {!!error && <AppText color="danger">{error}</AppText>}
    {!loaded && !!error && <AppButton label="Reload service" onPress={() => setAttempt(value => value + 1)} />}
    <AppTextInput label="Service name" value={name} editable={editable} onChangeText={setName} />
    <AppTextInput label="Code (optional)" value={code} editable={editable} onChangeText={setCode} />
    <AppTextInput label={`Rate (${data.business.currency})`} value={rate} editable={editable} onChangeText={setRate} keyboardType="decimal-pad" />
    <AppTextInput label="Tax (%)" value={tax} editable={editable} onChangeText={setTax} keyboardType="decimal-pad" />
    <SelectField label="Category" value={categoryId} onChange={value => { if (editable) setCategoryId(value); }} options={[{ value: '', label: 'Uncategorized' }, ...data.categories.filter(c => c.kind === 'service').map(c => ({ value: c.id, label: c.name }))]} />
    <SelectField label="Unit" value={unitId} onChange={value => { if (editable) setUnitId(value); }} options={data.units.map(u => ({ value: u.id, label: u.name }))} />
    <AppTextInput label="Description" value={description} editable={editable} onChangeText={setDescription} multiline />
    <AppButton label={hasSaved ? 'Reload saved service' : 'Save service'} disabled={!loaded || data.business.id !== businessId} loading={saving} onPress={save} />
  </ScreenContainer>;
}
