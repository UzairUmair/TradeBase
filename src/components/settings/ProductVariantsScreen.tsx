import { useEffect, useRef, useState } from 'react';
import { router } from 'expo-router';
import { AppButton, AppHeader, AppText, AppTextInput, Card, LoadingState, FinancialAmount, ScreenContainer } from '@/components/ui';
import { useData, useDataActions } from '@/hooks/useData';
import { parseMinorUnits } from '@/domain/money';
import { newUuid } from '@/database/ids';
import { createProductVariant, listProductVariants } from '@/services/masterDataService';

import { useTranslation } from 'react-i18next';
import { variantEditorCopy } from './variantEditorCopy';

export function ProductVariantsScreen({ parentId }: { parentId: string }) {
  const data = useData();
  const [businessId] = useState(data.business.id);
  const parent = data.products.find(product => product.id === parentId);
  const { i18n } = useTranslation();
  const t = variantEditorCopy(i18n.language);
  return <ScreenContainer header={<AppHeader title={t.title} />}>
    {!parent || businessId !== data.business.id ? <AppText>{t.missing}</AppText> : <>
      <AppText variant="h2">{parent.name}</AppText>
      <AppText>{t.description}</AppText>
      <VariantEditor key={parentId} businessId={businessId} parentId={parentId} t={t} />
    </>}
  </ScreenContainer>;
}

type Rows = Awaited<ReturnType<typeof listProductVariants>>;

function VariantEditor({ businessId, parentId, t }: {
  businessId: string; parentId: string; t: ReturnType<typeof variantEditorCopy>;
}) {
  const actions = useDataActions();
  const [rows, setRows] = useState<Rows | null>(null);
  const [label, setLabel] = useState(''); const [sku, setSku] = useState(''); const [barcode, setBarcode] = useState('');
  const [purchase, setPurchase] = useState(''); const [retail, setRetail] = useState(''); const [wholesale, setWholesale] = useState('');
  const [phase, setPhase] = useState<'initial' | 'reload' | 'saving' | 'ready' | 'failed' | 'saveFailed'>('initial');
  const [attempt, setAttempt] = useState(0);
  const [operationId, setOperationId] = useState(() => newUuid());
  const [saved, setSaved] = useState(false);
  const committed = useRef<string | null>(null);
  const lock = useRef(true);
  const refresh = useRef(actions.refresh);
  useEffect(() => { refresh.current = actions.refresh; }, [actions.refresh]);

  useEffect(() => {
    let active = true;
    async function read() {
      try {
        const result = await listProductVariants(businessId, parentId);
        if (!active) return;
        if (typeof result?.available !== 'boolean' || !Array.isArray(result.variants) ||
          result.variants.some(row => !row?.id || row.parentId !== parentId || typeof row.label !== 'string' ||
            typeof row.sku !== 'string' || !Number.isSafeInteger(row.retailPriceMinor) || !Number.isSafeInteger(row.quantityMilli))) {
          throw new Error('Invalid variant list');
        }
        if (committed.current !== null) {
          if (!result.available || !result.variants.some(row => row.id === committed.current)) throw new Error('Variant not visible');
          await refresh.current();
          if (!active) return;
          setOperationId(newUuid());
          committed.current = null; setSaved(false);
          setLabel(''); setSku(''); setBarcode(''); setPurchase(''); setRetail(''); setWholesale('');
        }
        setRows(result);
        setPhase('ready');
      } catch {
        if (active) setPhase('failed');
      } finally {
        if (active) lock.current = false;
      }
    }
    void read();
    return () => { active = false; };
  }, [businessId, parentId, attempt]);

  const reload = () => {
    if (lock.current) return;
    lock.current = true;
    setPhase('reload');
    setAttempt(value => value + 1);
  };
  const editable = !!rows?.available && (phase === 'ready' || phase === 'saveFailed');
  const save = async () => {
    if (!editable || lock.current || committed.current !== null) return;
    lock.current = true;
    setPhase('saving');
    try {
      committed.current = await createProductVariant(businessId, parentId, {
        label, sku, barcode, purchasePriceMinor: parseMinorUnits(purchase),
        retailPriceMinor: parseMinorUnits(retail), wholesalePriceMinor: parseMinorUnits(wholesale || '0'),
      }, operationId);
      setSaved(true);
      setPhase('reload');
      setAttempt(value => value + 1);
    } catch {
      lock.current = false;
      setPhase('saveFailed');
    }
  };
  if (phase === 'initial') return <LoadingState compact label={t.loading} />;

  return <>
    {phase === 'failed' && <AppText color="danger">{saved ? t.saved : t.failed}</AppText>}
    {phase === 'saveFailed' && <AppText color="danger">{t.saveFailed}</AppText>}
    <AppButton label={saved ? t.recover : phase === 'failed' ? t.retry : t.reload} variant="secondary"
      disabled={phase === 'saving' || phase === 'reload'} loading={phase === 'reload'} onPress={reload} />
    {phase === 'reload' && <LoadingState compact label={t.loading} />}
    {phase === 'ready' && rows && !rows.available && <AppText>{t.unavailable}</AppText>}
    {rows?.available && <Card>
      <AppText variant="h3">{t.add}</AppText>
      <AppTextInput label={t.label} value={label} editable={editable} onChangeText={setLabel} />
      <AppTextInput label={t.sku} value={sku} editable={editable} onChangeText={setSku} />
      <AppTextInput label={t.barcode} value={barcode} editable={editable} onChangeText={setBarcode} />
      <AppTextInput label={t.purchase} value={purchase} editable={editable} onChangeText={setPurchase} keyboardType="decimal-pad" />
      <AppTextInput label={t.retail} value={retail} editable={editable} onChangeText={setRetail} keyboardType="decimal-pad" />
      <AppTextInput label={t.wholesale} value={wholesale} editable={editable} onChangeText={setWholesale} keyboardType="decimal-pad" />
      <AppButton label={phase === 'saving' ? t.saving : t.create} disabled={!editable} loading={phase === 'saving'} onPress={save} />
    </Card>}
    {editable && rows?.variants.map(row => <Card key={row.id}>
      <AppText variant="h3">{row.label}</AppText><AppText>{row.sku} · {row.archivedAt ? t.archived : t.active}</AppText>
      <FinancialAmount value={row.retailPriceMinor / 100} /><AppText>{t.stock}: {row.quantityMilli / 1000}</AppText>
      {!row.archivedAt && <AppButton label={t.edit(row.label)} variant="secondary" onPress={() => router.push(`/products/${row.id}/edit` as never)} />}
    </Card>)}
    {phase === 'ready' && rows?.available && !rows.variants.length && <AppText>{t.empty}</AppText>}
  </>;
}
