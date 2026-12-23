import { View } from 'react-native';
import { Ribbons } from '@/components/brand/BrandMotion';
import { ChevronDown, ChevronUp, Contact, SlidersHorizontal, Paperclip } from 'lucide-react-native';
import { useRef, useState } from 'react';
import { router, type Href } from 'expo-router';
import { Avatar, AppButton, AppHeader, AppText, AppTextInput, ScreenContainer, SelectField, StickyFooter } from '@/components/ui';
import { createBusiness, listBusinesses, updateBusiness } from '@/services/businessService';
import { useAppStore } from '@/stores/appStore';
import { useDataStore } from '@/stores/dataStore';
import { useBusiness } from '@/hooks/useData';
import { loadDataset } from '@/repositories/localDatasetRepository';
import { parseMinorUnits } from '@/domain/money';
import { EntityAttachmentImages } from '@/components/attachments/EntityAttachmentImages';
import { useFoundationTranslation } from '@/components/onboarding/foundation';
import { BusinessLogoField } from './BusinessLogoField';
import { captureAccountAccess, assertAccountAccess } from '@/services/accountAccessEpoch';

export function BusinessSetupScreen({ addAnother = false, edit = false }: { addAnother?: boolean; edit?: boolean }) {
  const { t } = useFoundationTranslation();
  const business = useBusiness();
  const activeBusinessId = useAppStore((state) => state.activeBusinessId);
  const [name, setName] = useState(edit ? business.name : '');
  const [ownerName, setOwnerName] = useState(edit ? business.ownerName : '');
  const [phone, setPhone] = useState(edit ? business.phone : '');
  const [email, setEmail] = useState(edit ? business.email : '');
  const [address, setAddress] = useState(edit ? business.address : '');
  const [city, setCity] = useState(edit ? business.city : '');
  const [currencyCode, setCurrencyCode] = useState<string>(edit ? business.currency : 'PKR');
  const [invoicePrefix, setInvoicePrefix] = useState(edit ? business.invoicePrefix : 'INV');
  const [tax, setTax] = useState(edit ? String(business.defaultTaxRate) : '0');
  const [fiscalYearStart, setFiscalYearStart] = useState(edit ? business.financialYearStart : '01-01');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [logoProcessing, setLogoProcessing] = useState(false);
  const [logo, setLogo] = useState<Uint8Array | null | undefined>();
  const [committed, setCommitted] = useState(false);
  const [contactOpen, setContactOpen] = useState(edit);
  const [defaultsOpen, setDefaultsOpen] = useState(edit);
  const busy = useRef(false);
  const created = useRef<Awaited<ReturnType<typeof createBusiness>> | null>(null);
  const [formBusinessId] = useState(activeBusinessId);
  const active = useAppStore((state) => state.setActiveBusiness);
  const startup = useAppStore((state) => state.setStartupState);

  const save = async () => {
    if (busy.current) return;
    if (!name.trim()) return setError(t('nameRequired'));
    let rate: number;
    try { rate = parseMinorUnits(tax.trim() || '0'); } catch { setDefaultsOpen(true); return setError(t('taxPrecision')); }
    if (rate < 0 || rate > 10000) { setDefaultsOpen(true); return setError(t('taxRange')); }
    if (!edit && !(['PKR', 'USD', 'AED', 'SAR', 'GBP'] as string[]).includes(currencyCode)) return setError(t('currencyRequired'));
    const prefix = invoicePrefix.trim().toUpperCase() || 'INV';
    if (!/^[A-Z0-9-]{1,12}$/.test(prefix)) { setDefaultsOpen(true); return setError(t('prefixError')); }
    const fiscalStart = fiscalYearStart.trim() || '01-01';
    const [month, day] = fiscalStart.split('-').map(Number);
    const fiscalDate = new Date(Date.UTC(2000, month - 1, day));
    if (!/^\d{2}-\d{2}$/.test(fiscalStart) || !Number.isInteger(month) || !Number.isInteger(day) || fiscalDate.getUTCMonth() !== month - 1 || fiscalDate.getUTCDate() !== day) { setDefaultsOpen(true); return setError(t('fiscalError')); }
    busy.current = true;
    setSaving(true); setError('');
    const epoch = captureAccountAccess();
    try {
      if (edit) {
        if (activeBusinessId !== formBusinessId) throw new Error(t('businessChanged'));
        await updateBusiness(activeBusinessId, { name, ownerName, phone, email, address, city, invoicePrefix: prefix, defaultTaxRateBps: rate, fiscalYearStart: fiscalStart }, undefined, logo);
        assertAccountAccess(epoch);
        const stored = (await listBusinesses()).find((item) => item.id === activeBusinessId);
        if (!stored) throw new Error(t('reloadError'));
        const dataset = await loadDataset(stored);
        assertAccountAccess(epoch);
        if (useAppStore.getState().activeBusinessId !== formBusinessId) return;
        useDataStore.getState().replaceDataset(activeBusinessId, dataset);
        router.back();
        return;
      }
      const stored = created.current ?? await createBusiness({ name, ownerName, phone, email, address, city, currencyCode,
        invoicePrefix: prefix, defaultTaxRateBps: rate, fiscalYearStart: fiscalStart, logoBytes: logo ?? undefined });
      assertAccountAccess(epoch);
      created.current = stored;
      setCommitted(true);
      const dataset = await loadDataset(stored);
      assertAccountAccess(epoch);
      useDataStore.getState().replaceDataset(stored.id, dataset);
      active(stored.id); startup('ready');
      router.replace(addAnother ? '/settings/businesses' : '/(tabs)');
    } catch (cause) {
      setError(created.current ? t('savedRetry') : cause instanceof Error ? cause.message : t('saveError'));
    } finally { busy.current = false; setSaving(false); }
  };

  const editable = !saving && !committed;
  return <ScreenContainer hideBanner header={<AppHeader title={t(edit ? 'profile' : addAnother ? 'addBusiness' : 'setup')} />}
    footer={<StickyFooter><AppButton block style={{ flex: 1 }} label={t(committed ? 'retry' : edit ? 'save' : 'create')} loading={saving} disabled={logoProcessing} onPress={save} /></StickyFooter>}>

    {edit && <View style={{alignItems:'center',paddingVertical:12,overflow:'hidden'}}>
      <Ribbons soft height={92}/>
      <Avatar name={name || business.name} brand size={80}/>
    </View>}
    {!edit && <AppText color="textSecondary">{t('setupDetail')}</AppText>}
    <AppTextInput label={t('name')} placeholder={t('namePlaceholder')} required value={name} editable={editable} onChangeText={setName} autoCapitalize="words" />
    {(!edit || activeBusinessId === formBusinessId) && <BusinessLogoField
      business={edit ? business : undefined} disabled={!editable} onChange={setLogo} onProcessing={setLogoProcessing} />}
    {!edit && <SelectField label={t('currency')} required value={currencyCode} options={['PKR', 'USD', 'AED', 'SAR', 'GBP'].map(value => ({ value, label: value }))} onChange={setCurrencyCode} disabled={!editable} helper={t('currencyHelp')} />}
    <AppButton label={t('contact')} icon={Contact} size="sm" style={{ minHeight: 44 }} variant="secondary" iconRight={contactOpen ? ChevronUp : ChevronDown} accessibilityState={{ expanded: contactOpen, disabled: !editable }} disabled={!editable} onPress={() => setContactOpen(!contactOpen)} />
    {contactOpen && <>
      <AppTextInput label={t('owner')} value={ownerName} editable={editable} onChangeText={setOwnerName} autoCapitalize="words" />
      <AppTextInput label={t('phone')} value={phone} editable={editable} onChangeText={setPhone} keyboardType="phone-pad" />
      <AppTextInput label={t('email')} value={email} editable={editable} onChangeText={setEmail} keyboardType="email-address" autoCapitalize="none" />
      <AppTextInput label={t('address')} value={address} editable={editable} onChangeText={setAddress} multiline />
      <AppTextInput label={t('city')} value={city} editable={editable} onChangeText={setCity} />
    </>}
    <AppButton label={t('defaults')} icon={SlidersHorizontal} size="sm" style={{ minHeight: 44 }} variant="secondary" iconRight={defaultsOpen ? ChevronUp : ChevronDown} accessibilityState={{ expanded: defaultsOpen, disabled: !editable }} disabled={!editable} onPress={() => setDefaultsOpen(!defaultsOpen)} />
    {defaultsOpen && <>
      {!edit && <AppText color="textSecondary">{t('defaultsHelp')}</AppText>}
      <AppTextInput label={t('prefix')} value={invoicePrefix} editable={editable} onChangeText={(value) => setInvoicePrefix(value.toUpperCase())} autoCapitalize="characters" />
      <AppTextInput label={t('tax')} value={tax} editable={editable} onChangeText={setTax} keyboardType="decimal-pad" />
      <AppTextInput label={t('fiscal')} value={fiscalYearStart} editable={editable} onChangeText={setFiscalYearStart} />
    </>}
    {edit && <><EntityAttachmentImages businessId={activeBusinessId} entityType="business" entityId={activeBusinessId}/><AppButton label={t('attachments')} icon={Paperclip} size="sm" style={{ minHeight: 44 }} variant="ghost" onPress={() => router.push('/settings/attachments' as Href)}/></>}
    {!edit && <AppText variant="caption" color="textSecondary">{t('later')}</AppText>}
    {error ? <AppText color="danger" accessibilityRole="alert" accessibilityLiveRegion="polite">{error}</AppText> : null}
  </ScreenContainer>;
}
