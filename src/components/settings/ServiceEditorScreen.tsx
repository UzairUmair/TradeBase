import { useCallback, useEffect, useRef, useState } from 'react';
import { router, useFocusEffect } from 'expo-router';
import { AppButton, AppHeader, AppText, AppTextInput, LoadingState, ScreenContainer, SectionHeader, SelectField, StickyFooter } from '@/components/ui';
import { useData, useDataActions } from '@/hooks/useData';
import { DomainError } from '@/domain/errors';
import { formatMinorUnits, parseMinorUnits } from '@/domain/money';
import { newUuid } from '@/database/ids';
import type { CatalogInput } from '@/repositories/masterDataRepository';
import { createOrUpdateCatalogItem, getCatalogEditorItem } from '@/services/masterDataService';
import { toast } from '@/stores/uiStore';

import { useTranslation } from 'react-i18next';
import { serviceEditorCopy } from './serviceEditorCopy';

type Failure = 'unavailable' | 'loadError' | 'required' | 'numbers' | 'taxRange' | 'saveError' | 'refreshError';

export function ServiceEditorScreen({ id }: { id?: string }) {
  const { i18n } = useTranslation();
  const copy = serviceEditorCopy(i18n.language);
  const data = useData(); const actions = useDataActions();
  const [businessId] = useState(data.business.id);
  const [stored, setStored] = useState<CatalogInput | null>(null);
  const [name, setName] = useState(''); const [code, setCode] = useState('');
  const [rate, setRate] = useState(''); const [description, setDescription] = useState('');
  const [tax, setTax] = useState(String(data.business.defaultTaxRate));
  const [categoryId, setCategoryId] = useState(id ? '' : data.categories.find(c => c.kind === 'service')?.id ?? '');
  const [unitId, setUnitId] = useState(id ? '' : data.units[0]?.id ?? '');
  const [loaded, setLoaded] = useState(!id); const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState<Failure | null>(null); const [saving, setSaving] = useState(false);
  const [hasSaved, setHasSaved] = useState(false);
  const lock = useRef(false); const operationId = useRef(newUuid()); const savedId = useRef<string | null>(null);
  useEffect(() => {
    if (!id) return;
    let active = true;
    getCatalogEditorItem(businessId, id).then(item => {
      if (!active) return;
      if (!item || item.itemType !== 'service') return setError('loadError');
      setStored(item); setName(item.name); setCode(item.sku ?? ''); setRate(formatMinorUnits(item.retailPriceMinor ?? 0));
      setDescription(item.description ?? ''); setTax(formatMinorUnits(item.taxRateBps ?? 0));
      setCategoryId(item.categoryId ?? ''); setUnitId(item.unitId); setLoaded(true); setError(null);
    }).catch(() => { if (active) setError('loadError'); });
    return () => { active = false; };
  }, [businessId, id, attempt]);
  const changed = data.business.id !== businessId;
  const focusVersion = useRef(0);
  useFocusEffect(useCallback(() => {
    return () => { focusVersion.current += 1; };
  }, []));
  const save = async () => {
    if (lock.current || !loaded || changed) return;
    const version = focusVersion.current;
    lock.current = true; setSaving(true); setError(null);
    try {
      if (!savedId.current) {
        let retailPriceMinor: number;
        let taxRateBps: number;
        try {
          retailPriceMinor = parseMinorUnits(rate);
          taxRateBps = parseMinorUnits(tax);
        } catch {
          return setError('numbers');
        }
        if (!name.trim() || !unitId || retailPriceMinor < 0) return setError('required');
        if (taxRateBps < 0 || taxRateBps > 10000) return setError('taxRange');
        savedId.current = await createOrUpdateCatalogItem(businessId, { ...stored, itemType: 'service', name, sku: code, categoryId: categoryId || undefined, unitId, retailPriceMinor, description, taxRateBps, tracksInventory: false }, id, operationId.current);
        setHasSaved(true);
      }
      await actions.refresh();
      if (version !== focusVersion.current) return;
      toast.success(copy.saved);
      router.replace('/services');
    } catch (cause) {
      const unavailable = cause instanceof DomainError && cause.code === 'CROSS_BUSINESS_REFERENCE';
      setError(savedId.current ? 'refreshError' : unavailable ? 'unavailable' : 'saveError');
    } finally {
      lock.current = false; setSaving(false);
    }
  };
  const header = <AppHeader title={id ? copy.edit : copy.add} />;
  if (changed) return <ScreenContainer header={header}><AppText color="danger">{copy.changed}</AppText></ScreenContainer>;
  if (!loaded) return (
    <ScreenContainer header={header}>
      {error ? <>
        <AppText color="danger">{copy.loadError}</AppText>
        <AppButton label={copy.retry} onPress={() => {
          setError(null);
          setAttempt(value => value + 1);
        }} />
      </> : <LoadingState label={copy.loading} />}
    </ScreenContainer>
  );
  const editable = !saving && !hasSaved;
  return <ScreenContainer header={header} footer={<>
    {error && <AppText color="danger" style={{ paddingHorizontal: 20 }}>{copy[error]}</AppText>}
    <StickyFooter>
      <AppButton block style={{ flex: 1 }} label={hasSaved ? copy.reload : copy.save} disabled={saving} loading={saving} onPress={save} />
    </StickyFooter>
  </>}>
    <AppTextInput label={copy.name} value={name} editable={editable} onChangeText={setName} />
    <SelectField disabled={!editable} label={copy.unit} value={unitId} onChange={value => { if (editable) setUnitId(value); }} options={data.units.map(u => ({ value: u.id, label: u.name }))} />
    <AppTextInput label={`${copy.rate} (${data.business.currency})`} value={rate} editable={editable} onChangeText={setRate} keyboardType="decimal-pad" />
    <AppTextInput label={copy.tax} value={tax} editable={editable} onChangeText={setTax} keyboardType="decimal-pad" />
    <SectionHeader title={copy.optional} />
    <AppTextInput label={copy.code} value={code} editable={editable} onChangeText={setCode} />
    <SelectField disabled={!editable} label={copy.category} value={categoryId} onChange={value => { if (editable) setCategoryId(value); }} options={[{ value: '', label: copy.none }, ...data.categories.filter(c => c.kind === 'service').map(c => ({ value: c.id, label: c.name }))]} />
    <AppTextInput label={copy.description} value={description} editable={editable} onChangeText={setDescription} multiline />
  </ScreenContainer>;
}
