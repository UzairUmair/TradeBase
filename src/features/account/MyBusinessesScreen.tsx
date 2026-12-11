import { useEffect, useState } from 'react';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Building2, Plus } from 'lucide-react-native';
import { AppButton, AppText, AppTextInput, BottomSheet, Card } from '@/components/ui';
import { useAccountSessionStore } from '@/stores/accountSessionStore';
import { openBusiness, refreshBusinesses, setAccountBusinessArchived, signOut } from '@/services/accountCoordinator';
import { useAppStore } from '@/stores/appStore';
import { cloudConfig } from '@/cloud/config';
import { recoverCloudBusiness } from '@/sync/recoveredBusiness';
import { colors } from '@/theme';
import { AccountFrame } from './AccountFrame';
import { useAccountAction } from './useAccountAction';
import { AccountRetryScreen } from './AccountRetryScreen';

export function MyBusinessesScreen() {
  const { t } = useTranslation('account');
  const businesses = useAccountSessionStore((s) => s.businesses);
  const phase = useAccountSessionStore((s) => s.phase);
  const user = useAccountSessionStore((s) => s.user);
  const online = useAccountSessionStore((s) => s.online);
  const activeBusinessId = useAppStore((s) => s.activeBusinessId);
  const [change, setChange] = useState<{ id: string; archived: boolean } | null>(null);
  const [reason, setReason] = useState('');
  const { busy, error, setError, run } = useAccountAction();
  const canRecover = cloudConfig.enabled && Boolean(cloudConfig.workerUrl);
  useEffect(() => {
    if (!canRecover || !online || !user || phase !== 'business_selection') return;
    let cancelled = false;
    void (async () => {
      for (const business of businesses) {
        if (cancelled) return;
        if (!business.archivedAt && !business.localAvailable) {
          try { await recoverCloudBusiness(business.id); } catch { /* Opening history can retry. */ }
        }
      }
    })();
    return () => { cancelled = true; };
  }, [businesses, canRecover, online, phase, user]);
  const disabled = busy || phase === 'opening_business';
  const selected = businesses.find((business) => business.id === change?.id);
  const mayManage = (role: string) => role === 'owner' || role === 'admin';
  const mayConfirm = !!change && !!selected && online && mayManage(selected.role) && (!change.archived || (!selected.localAvailable && selected.id !== activeBusinessId)) && !!selected.archivedAt !== change.archived;
  const closeConfirmation = () => { if (!busy) { setChange(null); setReason(''); setError(''); } };
  if (phase === 'error') return <AccountRetryScreen />;
  return <AccountFrame title={t('businessesTitle')} subtitle={t('businessesSubtitle')}>
    {user?.fullName ? <AppText variant="bodyMedium">{t('greeting', { name: user.fullName })}</AppText> : null}
    {!online ? <AppText color="textSecondary">{t('offlineBusinesses')}</AppText> : null}
    {!businesses.length ? <Card tone="mint" style={{ gap: 10 }}><Building2 color={colors.primary} size={32} /><AppText variant="h2">{t('emptyTitle')}</AppText><AppText color="textSecondary">{t('emptySubtitle')}</AppText></Card> : null}
    {businesses.map((business) => <Card key={business.id} style={{ gap: 12 }}>
      <Building2 color={colors.primary} size={24} />
      <AppText variant="h2">{business.name}</AppText>
      <AppText color="textSecondary">{t('businessMetadata', { currency: business.currencyCode, role: t(`roles.${business.role}`, { defaultValue: t('roles.member') }) })}</AppText>
      <AppText variant="caption" color={business.archivedAt ? 'warning' : business.localAvailable ? 'primary' : 'textMuted'}>{t(business.archivedAt ? 'archived' : business.localAvailable ? 'availableLocally' : 'cloudOnly')}</AppText>
      {business.localAvailable || business.archivedAt ? <AppButton label={t('openBusiness')} disabled={disabled || !!business.archivedAt} loading={phase === 'opening_business'} onPress={() => void run(async () => { await openBusiness(business.id); router.replace('/(tabs)'); })} /> : <>
        <AppText variant="caption" color="textSecondary">{t(canRecover ? 'cloudHistoryReadOnly' : 'noSync')}</AppText>
        {canRecover ? <AppButton label={t('cloudHistory')} disabled={disabled}
          onPress={() => router.push({ pathname: '/account/cloud-history', params: { id: business.id } })} /> : null}
        <AppButton label={t('restoreWorkspace')} disabled={disabled} onPress={() => router.push('/account/workspace-restore')} />
      </>}
      {mayManage(business.role) ? <>
        {business.localAvailable && !business.archivedAt ? <AppText variant="caption" color="textSecondary">{t('archiveLocalBlocked')}</AppText> : null}
        {business.id === activeBusinessId && !business.archivedAt ? <AppText variant="caption" color="textSecondary">{t('archiveActiveBlocked')}</AppText> : null}
        <AppButton label={t(business.archivedAt ? 'restoreBusiness' : 'archiveBusiness')} variant={business.archivedAt ? 'secondary' : 'dangerOutline'} disabled={disabled || !online || (!business.archivedAt && (business.localAvailable || business.id === activeBusinessId))} onPress={() => { setError(''); setReason(''); setChange({ id: business.id, archived: !business.archivedAt }); }} />
      </> : null}
    </Card>)}
    {error ? <AppText accessibilityRole="alert" color="danger">{error}</AppText> : null}
    <AppButton icon={Plus} label={t('createBusiness')} disabled={disabled || !online} onPress={() => router.push('/business-create')} />
    <AppButton label={t('refresh')} variant="secondary" loading={busy} disabled={disabled || !online} onPress={() => void run(refreshBusinesses)} />
    <AppButton label={t('profileTitle')} variant="ghost" disabled={disabled} onPress={() => router.push('/account/profile')} />
    <AppButton label={t('securityTitle')} variant="ghost" disabled={disabled} onPress={() => router.push('/account/security')} />
    <AppButton label={t('signOut')} variant="ghost" disabled={disabled} onPress={() => void run(signOut)} />
    <BottomSheet visible={!!change} onClose={closeConfirmation} title={t(change?.archived ? 'archiveConfirmTitle' : 'restoreConfirmTitle')}>
      {change && selected ? <>
        <AppText variant="h2">{selected.name}</AppText>
        <AppText color="textSecondary">{t(change.archived ? 'archiveExplanation' : 'restoreExplanation')}</AppText>
        <AppTextInput label={t('lifecycleReason')} helper={t('lifecycleReasonHint')} value={reason} onChangeText={setReason} multiline maxLength={500} editable={!busy} />
        {!mayConfirm ? <AppText color="warning">{t('lifecycleUnavailable')}</AppText> : null}
        {error ? <AppText accessibilityRole="alert" color="danger">{error}</AppText> : null}
        <AppButton label={t(change.archived ? 'confirmArchive' : 'confirmRestore')} variant={change.archived ? 'danger' : 'primary'} loading={busy} disabled={disabled || !mayConfirm || !reason.trim()} onPress={() => {
          if (!mayConfirm || !reason.trim()) return;
          void run(async () => { await setAccountBusinessArchived(change.id, change.archived, reason.trim()); setChange(null); setReason(''); });
        }} />
        <AppButton label={t('cancelLifecycle')} variant="ghost" disabled={busy} onPress={closeConfirmation} />
      </> : <AppText>{t('lifecycleUnavailable')}</AppText>}
    </BottomSheet>
  </AccountFrame>;
}
