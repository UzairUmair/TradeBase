import { useEffect, useState } from 'react';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { AppButton, AppText, AppTextInput } from '@/components/ui';
import { createAccountBusiness, loadPendingBusinessCreation } from '@/services/accountCoordinator';
import type { BusinessCreation } from '@/cloud/businessCreation';
import { useAccountSessionStore } from '@/stores/accountSessionStore';
import { AccountFrame } from './AccountFrame';
import { useAccountAction } from './useAccountAction';
import { BusinessLogoField } from '@/components/settings/BusinessLogoField';

export function CreateBusinessScreen() {
  const { t } = useTranslation('account');
  const [name, setName] = useState('');
  const [currencyCode, setCurrency] = useState('PKR');
  const [pending, setPending] = useState<BusinessCreation | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [logoBytes, setLogoBytes] = useState<Uint8Array | null>(null);
  const [logoProcessing, setLogoProcessing] = useState(false);
  const { busy, error, setError, run } = useAccountAction();
  const online = useAccountSessionStore((s) => s.online);
  useEffect(() => {
    let active = true;
    void loadPendingBusinessCreation().then((operation) => {
      if (!active) return;
      setPending(operation);
      if (operation) { setName(operation.name); setCurrency(operation.currency); }
    }).catch(() => { if (active) setLoadFailed(true); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);
  const immutable = busy || loading || !!pending || loadFailed;
  return <AccountFrame title={t('createBusinessTitle')} subtitle={t('createBusinessSubtitle')}>
    {loading ? <AppText accessibilityLiveRegion="polite">{t('checkingPendingBusiness')}</AppText> : null}
    {loadFailed ? <AppText color="danger" accessibilityRole="alert">{t('pendingBusinessLoadFailed')}</AppText> : null}
    {pending ? <AppText color="primary" accessibilityLiveRegion="polite">{t(pending.status === 'confirmed' ? 'resumeLocalBusiness' : 'resumeCloudBusiness')}</AppText> : null}
    <AppTextInput label={t('businessName')} value={name} onChangeText={setName} maxLength={200} autoCapitalize="words" autoComplete="organization" editable={!immutable} />
    <BusinessLogoField disabled={busy || loading || loadFailed} onChange={setLogoBytes} onProcessing={setLogoProcessing} />
    <AppText variant="label">{t('currency')}</AppText>
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>{[...new Set(['PKR', 'USD', 'AED', 'SAR', 'GBP', 'EUR', currencyCode])].map((code) => <AppButton key={code} label={code} size="sm" variant={code === currencyCode ? 'primary' : 'secondary'} accessibilityState={{ selected: code === currencyCode, disabled: immutable }} disabled={immutable} onPress={() => setCurrency(code)} />)}</View>
    <AppText variant="caption" color="textSecondary">{t('currencyHint')}</AppText>
    <AppText variant="caption" color="textSecondary">{t('createBusinessHint')}</AppText>
    {!online ? <AppText>{t('offlineBusinesses')}</AppText> : null}
    {error ? <AppText color="danger" accessibilityRole="alert">{error}</AppText> : null}
    <AppButton label={t(pending ? 'resumeBusinessCreation' : 'createBusiness')} loading={busy || loading} disabled={busy || loading || loadFailed || logoProcessing || !online} onPress={() => {
      if (name.trim().length < 2) { setError(t('invalidBusinessName')); return; }
      void run(async () => {
        try { await createAccountBusiness({ name: name.trim(), currencyCode, logoBytes: logoBytes ?? undefined }); router.replace('/(tabs)'); }
        catch (failure) {
          try {
            const operation = await loadPendingBusinessCreation();
            setPending(operation);
            if (operation) { setName(operation.name); setCurrency(operation.currency); }
          } catch { setLoadFailed(true); }
          throw failure;
        }
      });
    }} />
    <AppButton label={t('backToBusinesses')} variant="ghost" disabled={busy} onPress={() => router.replace('/businesses')} />
  </AccountFrame>;
}
