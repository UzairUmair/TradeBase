import { useState } from 'react';
import { router } from 'expo-router';
import { AppButton, AppHeader, AppText, AppTextInput, ScreenContainer, Card } from '@/components/ui';
import { createBusiness, listBusinesses, updateBusiness } from '@/services/businessService';
import { useAppStore } from '@/stores/appStore';
import { useDataStore } from '@/stores/dataStore';
import { useBusiness } from '@/hooks/useData';
import { loadDataset } from '@/repositories/localDatasetRepository';

export function BusinessSetupScreen({ addAnother = false, edit = false }: { addAnother?: boolean; edit?: boolean }) {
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
  const active = useAppStore((state) => state.setActiveBusiness);
  const startup = useAppStore((state) => state.setStartupState);

  const save = async () => {
    if (!name.trim()) return setError('Business name is required.');
    const rate = Number(tax);
    if (!Number.isInteger(rate) || rate < 0 || rate > 100) return setError('Tax rate must be a whole percentage between 0 and 100.');
    if (!edit && !(['PKR', 'USD', 'AED', 'SAR', 'GBP'] as string[]).includes(currencyCode)) return setError('Choose PKR, USD, AED, SAR, or GBP as the currency.');
    const [month, day] = fiscalYearStart.split('-').map(Number);
    const fiscalDate = new Date(Date.UTC(2000, month - 1, day));
    if (!Number.isInteger(month) || !Number.isInteger(day) || fiscalDate.getUTCMonth() !== month - 1 || fiscalDate.getUTCDate() !== day) return setError('Financial year start must be a valid MM-DD date.');
    setSaving(true); setError('');
    try {
      if (edit) {
        await updateBusiness(activeBusinessId, { name, ownerName, phone, email, address, city, invoicePrefix, defaultTaxRateBps: rate * 100, fiscalYearStart });
        const stored = (await listBusinesses()).find((item) => item.id === activeBusinessId);
        if (!stored) throw new Error('The active business could not be reloaded.');
        useDataStore.getState().replaceDataset(activeBusinessId, await loadDataset(stored));
        router.back();
        return;
      }
      const stored = await createBusiness({ name, ownerName, phone, email, address, city, currencyCode, invoicePrefix, defaultTaxRateBps: rate * 100, fiscalYearStart });
      const dataset = await loadDataset(stored);
      useDataStore.getState().replaceDataset(stored.id, dataset);
      active(stored.id); startup('ready');
      router.replace(addAnother ? '/settings/businesses' : '/(tabs)');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save the local business.');
    } finally { setSaving(false); }
  };

  return <ScreenContainer header={<AppHeader title={edit ? 'Business profile' : addAnother ? 'Add business' : 'Set up your business'} />}>
    <Card tone="mint"><AppText>Saved locally on this device. No account or internet connection is required.</AppText></Card>
    <AppTextInput label="Business name" required value={name} onChangeText={setName} autoCapitalize="words" />
    <AppTextInput label="Owner name" value={ownerName} onChangeText={setOwnerName} />
    <AppTextInput label="Phone" value={phone} onChangeText={setPhone} keyboardType="phone-pad" />
    <AppTextInput label="Email" value={email} onChangeText={setEmail} keyboardType="email-address" autoCapitalize="none" />
    <AppTextInput label="Address" value={address} onChangeText={setAddress} multiline />
    <AppTextInput label="City" value={city} onChangeText={setCity} />
    {!edit ? <AppTextInput label="Currency code" value={currencyCode} onChangeText={(value) => setCurrencyCode(value.toUpperCase())} maxLength={3} autoCapitalize="characters" /> : null}
    <AppTextInput label="Invoice prefix" value={invoicePrefix} onChangeText={(value) => setInvoicePrefix(value.toUpperCase())} autoCapitalize="characters" />
    <AppTextInput label="Default tax (%)" value={tax} onChangeText={setTax} keyboardType="number-pad" />
    <AppTextInput label="Financial year start (MM-DD)" value={fiscalYearStart} onChangeText={setFiscalYearStart} />
    {error ? <AppText color="danger">{error}</AppText> : null}
    <AppButton label={edit ? 'Save business profile' : addAnother ? 'Create business' : 'Create local workspace'} loading={saving} onPress={save} />
  </ScreenContainer>;
}
