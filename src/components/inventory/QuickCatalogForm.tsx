import { useRef, useState } from 'react';
import { View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { AppButton, AppText, AppTextInput, Card, SelectField, InfoBanner } from '@/components/ui';
import { spacing } from '@/theme';
import { useData, useDataActions } from '@/hooks/useData';
import { newUuid } from '@/database/ids';
import { parseMinorUnits } from '@/domain/money';
import { priceCatalogSetup } from './catalogEntry';
import { createOrUpdateCatalogItem } from '@/services/masterDataService';
import { postOpeningBalance } from '@/services/openingBalanceService';
import { todayLocal } from '@/utils/localDate';

/** Inline creation keeps the calling bill mounted, including its cart and customer. */
export function QuickCatalogForm({ onSaved, onCancel }: { onSaved: (id: string, name: string, kind: 'product' | 'service') => void; onCancel?: () => void }) {
  const db = useData(); const actions = useDataActions(); const { t } = useTranslation();
  const [businessId] = useState(db.business.id);
  const [kind, setKind] = useState<'product' | 'service'>('product');
  const [name, setName] = useState(''); const [price, setPrice] = useState(''); const [cost, setCost] = useState('0');
  const [opening, setOpening] = useState('0'); const [advanced, setAdvanced] = useState(false);
  const [sku, setSku] = useState(''); const [unit, setUnit] = useState(db.units[0]?.id ?? '');
  const [warehouse, setWarehouse] = useState(db.warehouses.find(w => w.isDefault)?.id ?? db.warehouses[0]?.id ?? '');
  const [error, setError] = useState(''); const [saving, setSaving] = useState(false); const [saved, setSaved] = useState(false);
  const [operationId] = useState(newUuid); const [openingOperationId] = useState(newUuid);
  const progress = useRef<{ id?: string; openingDone?: boolean }>({}); const busy = useRef(false);
  const save = async () => {
    if (busy.current) return;
    busy.current = true; setSaving(true); setError('');
    try {
      if (businessId !== db.business.id) throw new Error('The active business changed. Reopen this form before saving.');
      const { priceMinor, costMinor, quantityMilli, amountMinor } = priceCatalogSetup({ name, unit, kind, price, cost, opening, warehouse });
      if (!progress.current.id) {
        progress.current.id = await createOrUpdateCatalogItem(businessId, {
          itemType: kind, name: name.trim(), sku: sku.trim(), unitId: unit,
          retailPriceMinor: priceMinor, wholesalePriceMinor: priceMinor, purchasePriceMinor: costMinor,
          taxRateBps: parseMinorUnits(String(db.business.defaultTaxRate)), tracksInventory: kind === 'product',
        }, undefined, operationId);
        setSaved(true);
      }
      if (quantityMilli && !progress.current.openingDone) {
        await postOpeningBalance({ businessId, operationId: openingOperationId, transactionDate: todayLocal(), entityType: 'inventory', entityId: progress.current.id, warehouseId: warehouse, quantityMilli, unitCostMinor: costMinor, amountMinor, reason: 'Opening stock entered when creating product' });
        progress.current.openingDone = true;
      }
      await actions.refresh();
      onSaved(progress.current.id, name.trim(), kind);
    } catch (cause) { setError(`${progress.current.id ? 'Catalog item saved on this device. Retry to finish setup. ' : ''}${cause instanceof Error ? cause.message : 'Could not save item.'}`); }
    finally { busy.current = false; setSaving(false); }
  };
  return <Card><View style={{ gap: spacing.lg }}>
    <View pointerEvents={saving || saved ? 'none' : 'auto'} style={{ gap: spacing.lg }}>
      <AppText variant="h3">{t('commerceV2:newItem')}</AppText>
      <SelectField disabled={saving || saved} label={t('commerceV2:itemType')} value={kind} onChange={setKind} options={[{ value: 'product', label: t('commerceV2:product') }, { value: 'service', label: t('commerceV2:service') }]} />
      <AppTextInput required editable={!saving && !saved} label={t('commerceV2:name')} value={name} onChangeText={setName} autoCapitalize="words" returnKeyType="next" />
      <AppTextInput required editable={!saving && !saved} label={t('commerceV2:sellingPrice')} prefix={db.business.currency} value={price} onChangeText={setPrice} keyboardType="decimal-pad" />
      <SelectField disabled={saving || saved} label={t('inventory:unit')} value={unit} onChange={setUnit} options={db.units.map(u => ({ value: u.id, label: `${u.name} (${u.short})` }))} />
      {kind === 'product' && <><AppTextInput editable={!saving && !saved} label={t('commerceV2:cost')} prefix={db.business.currency} value={cost} onChangeText={setCost} keyboardType="decimal-pad" /><AppTextInput editable={!saving && !saved} label={t('commerceV2:opening')} value={opening} onChangeText={setOpening} keyboardType="decimal-pad" />{opening !== '0' && <SelectField disabled={saving || saved} label={t('commerceV2:warehouse')} value={warehouse} onChange={setWarehouse} options={db.warehouses.map(w => ({ value: w.id, label: w.name }))} />}</>}
      <AppButton variant="ghost" label={t(advanced ? 'commerceV2:hideDetails' : 'commerceV2:moreDetails')} onPress={() => setAdvanced(!advanced)} />
      {advanced && <AppTextInput editable={!saving && !saved} label={t('inventory:skuOptional')} value={sku} onChangeText={setSku} autoCapitalize="characters" autoCorrect={false} />}
    </View>
    {error ? <InfoBanner tone="danger" title={t('inventory:saveNeedsAttention')} message={error} /> : null}
    <AppButton label={t(saved ? 'commerceV2:retrySetup' : kind === 'product' ? 'inventory:saveProduct' : 'inventory:saveService')} loading={saving} onPress={save} />
    {onCancel && !saved && <AppButton variant="ghost" label={t('commerceV2:backToBill')} disabled={saving} onPress={onCancel} />}
  </View></Card>;
}
