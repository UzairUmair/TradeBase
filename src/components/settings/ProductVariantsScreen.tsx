import { useEffect, useRef, useState } from 'react';
import { router } from 'expo-router';
import { AppButton, AppHeader, AppText, AppTextInput, Card, FinancialAmount, ScreenContainer } from '@/components/ui';
import { useData, useDataActions } from '@/hooks/useData';
import { parseMinorUnits } from '@/domain/money';
import { newUuid } from '@/database/ids';
import { createProductVariant, listProductVariants } from '@/services/masterDataService';

export function ProductVariantsScreen({ parentId }: { parentId: string }) {
  const data = useData(); const actions = useDataActions();
  const [businessId] = useState(data.business.id);
  const parent = data.products.find(product => product.id === parentId);
  const [rows, setRows] = useState<Awaited<ReturnType<typeof listProductVariants>> | null>(null);
  const [label, setLabel] = useState(''); const [sku, setSku] = useState(''); const [barcode, setBarcode] = useState('');
  const [purchase, setPurchase] = useState(''); const [retail, setRetail] = useState(''); const [wholesale, setWholesale] = useState('');
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false); const [attempt, setAttempt] = useState(0);
  const [saved, setSaved] = useState(false); const lock = useRef(false); const operationId = useRef(newUuid());
  useEffect(() => {
    let active = true;
    listProductVariants(businessId, parentId).then(value => { if (active) setRows(value); }).catch(cause => { if (active) setError(String(cause)); });
    return () => { active = false; };
  }, [businessId, parentId, attempt]);
  const save = async () => {
    if (lock.current) return;
    lock.current = true; setBusy(true); setError('');
    let committed = saved;
    try {
      if (data.business.id !== businessId) throw new Error('The active business changed. Reopen this screen.');
      if (!committed) {
        await createProductVariant(businessId, parentId, { label, sku, barcode, purchasePriceMinor: parseMinorUnits(purchase), retailPriceMinor: parseMinorUnits(retail), wholesalePriceMinor: parseMinorUnits(wholesale || '0') }, operationId.current);
        committed = true; setSaved(true);
      }
      setRows(await listProductVariants(businessId, parentId)); await actions.refresh();
      setLabel(''); setSku(''); setBarcode(''); setPurchase(''); setRetail(''); setWholesale(''); setSaved(false); operationId.current = newUuid();
    } catch (cause) { setError(`${committed ? 'Saved locally. Reload to continue. ' : ''}${cause instanceof Error ? cause.message : 'Could not save variant.'}`); }
    finally { lock.current = false; setBusy(false); }
  };
  const editable = Boolean(parent && rows?.available && !busy && !saved && data.business.id === businessId);
  return <ScreenContainer header={<AppHeader title="Product variants" />}>
    <AppText variant="h2">{parent?.name ?? 'Product unavailable'}</AppText>
    <AppText>Each variant has its own SKU, prices and stock record. Receive and sell it as a separate product. Existing product stock stays with its original item.</AppText>
    {!!error && <AppText color="danger">{error}</AppText>}
    <AppButton label="Reload variants" variant="secondary" disabled={busy} onPress={() => saved ? save() : setAttempt(value => value + 1)} />
    {rows && !rows.available && <AppText>Product variants require the catalog variant database update.</AppText>}
    {!!parent && rows?.available && <Card>
      <AppText variant="h3">Add variant</AppText>
      <AppTextInput label="Variant label (for example Blue / Large)" value={label} editable={editable} onChangeText={setLabel} />
      <AppTextInput label="Separate SKU" value={sku} editable={editable} onChangeText={setSku} />
      <AppTextInput label="Barcode (optional)" value={barcode} editable={editable} onChangeText={setBarcode} />
      <AppTextInput label="Purchase price" value={purchase} editable={editable} onChangeText={setPurchase} keyboardType="decimal-pad" />
      <AppTextInput label="Retail price" value={retail} editable={editable} onChangeText={setRetail} keyboardType="decimal-pad" />
      <AppTextInput label="Wholesale price (optional)" value={wholesale} editable={editable} onChangeText={setWholesale} keyboardType="decimal-pad" />
      <AppButton label={saved ? 'Reload saved variant' : 'Create variant'} disabled={!editable && !saved} loading={busy} onPress={save} />
    </Card>}
    {rows?.variants.map(row => <Card key={row.id}>
      <AppText variant="h3">{row.label}</AppText><AppText>{row.sku} · {row.archivedAt ? 'Archived' : 'Active'}</AppText>
      <FinancialAmount value={row.retailPriceMinor / 100} /><AppText>Stock: {row.quantityMilli / 1000}</AppText>
      {!row.archivedAt && <AppButton label={`Edit ${row.label}`} variant="secondary" onPress={() => router.push(`/products/${row.id}/edit` as never)} />}
    </Card>)}
    {rows?.available && !rows.variants.length && <AppText>No variants for this product.</AppText>}
  </ScreenContainer>;
}
