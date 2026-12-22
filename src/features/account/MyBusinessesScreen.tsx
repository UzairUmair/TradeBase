import { useEffect, useRef, useState } from 'react';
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
import { SceneArt } from '@/components/brand/SceneArt';
import { AccountFrame } from './AccountFrame';
import { useAccountAction } from './useAccountAction';
import { AccountRetryScreen } from './AccountRetryScreen';
import { RecoveredBillingAction } from './RecoveredBillingAction';

type Recovery = 'restoringCloudHistory' | 'cloudHistoryUnavailable' | 'cloudHistoryReadOnly';

export function needsMembershipRefresh(phase: string, online: boolean, count: number) {
  return online && count === 0 && (phase === 'business_selection' || phase === 'no_businesses');
}

export async function prepareHistory(
  ids: string[], current: () => boolean, report: (id: string, state: Recovery) => void,
) {
  for (const id of ids) {
    if (!current()) return;
    report(id, 'restoringCloudHistory');
    try {
      await recoverCloudBusiness(id);
      if (current()) report(id, 'cloudHistoryReadOnly');
    } catch {
      if (current()) report(id, 'cloudHistoryUnavailable');
    }
  }
}

export function MyBusinessesScreen() {
  const { t } = useTranslation('account');
  const businesses = useAccountSessionStore((s) => s.businesses);
  const phase = useAccountSessionStore((s) => s.phase);
  const user = useAccountSessionStore((s) => s.user);
  const online = useAccountSessionStore((s) => s.online);
  const activeBusinessId = useAppStore((s) => s.activeBusinessId);
  const [change, setChange] = useState<{ id: string; archived: boolean } | null>(null);
  const [reason, setReason] = useState('');
  const { pending, busy, error, setError, run } = useAccountAction();
  const canRecover = cloudConfig.enabled && Boolean(cloudConfig.workerUrl);
  const refreshed = useRef<string | null>(null);
  const restoringOnlyBusiness = useRef<{ accountId: string; businessId: string } | null>(null);
  const [history, setHistory] = useState<{ userId: string; states: Record<string, Recovery> }>();
  useEffect(() => {
    if (!user || !needsMembershipRefresh(phase, online, businesses.length)) {
      refreshed.current = null;
      return;
    }
    if (busy || refreshed.current === user.id) return;
    refreshed.current = user.id;
    void run(refreshBusinesses, 'refresh');
  }, [businesses.length, busy, online, phase, run, user]);
  useEffect(() => {
    if (!canRecover || !online || !user || phase !== 'business_selection') return;
    let cancelled = false;
    const ids = businesses.filter(b => !b.archivedAt && !b.localAvailable).map(b => b.id);
    const states: Record<string, Recovery> = {};
    void prepareHistory(ids, () => !cancelled, (id, state) => {
      states[id] = state;
      setHistory({ userId: user.id, states: { ...states } });
    });
    return () => { cancelled = true; };
  }, [businesses, canRecover, online, phase, user]);
  useEffect(() => {
    if (!canRecover || !online || !user || phase !== 'business_selection') return;
    const available = businesses.filter(business => !business.archivedAt);
    const business = available.length === 1 ? available[0] : undefined;
    if (!business) {
      restoringOnlyBusiness.current = null;
      return;
    }
    if (!business.localAvailable) {
      restoringOnlyBusiness.current = { accountId: user.id, businessId: business.id };
      return;
    }
    const previous = restoringOnlyBusiness.current;
    if (busy || activeBusinessId || previous?.accountId !== user.id || previous.businessId !== business.id) return;
    restoringOnlyBusiness.current = null;
    void run(async () => {
      await openBusiness(business.id);
      router.replace('/(tabs)');
    }, 'open:' + business.id);
  }, [activeBusinessId, businesses, busy, canRecover, online, phase, run, user]);
  const disabled = busy || phase === 'opening_business';
  const selected = businesses.find((business) => business.id === change?.id);
  const mayManage = (role: string) => role === 'owner' || role === 'admin';
  const mayConfirm = !!change && !!selected && online && mayManage(selected.role) && (!change.archived || selected.id !== activeBusinessId) && !!selected.archivedAt !== change.archived;
  const closeConfirmation = () => { if (!busy) { setChange(null); setReason(''); setError(''); } };
  if (phase === 'error') return <AccountRetryScreen />;
  return <AccountFrame title={t('businessesTitle')} subtitle="">
    {user?.fullName ? <AppText variant="bodyMedium">{t('greeting', { name: user.fullName })}</AppText> : null}
    {!online ? <AppText color="textSecondary">{t('offlineBusinesses')}</AppText> : null}
    {!businesses.length && pending !== 'refresh' && !error ? <Card tone="mint" style={{ gap: 10 }}><Building2 color={colors.primary} size={32} /><AppText variant="h2">{t('emptyTitle')}</AppText><AppText color="textSecondary">{t('emptySubtitle')}</AppText></Card> : null}
    {[...businesses].sort((a, b) => Number(!!a.archivedAt) - Number(!!b.archivedAt)).map((business) => {
      const status = online && phase === 'business_selection' && history && history.userId === user?.id ? history.states[business.id] : undefined;
      const lifecycle = t(business.archivedAt ? 'restoreBusiness' : 'archiveBusiness');
      return <Card key={business.id} style={{ gap: 12 }}>
      <Building2 color={colors.primary} size={24} />
      <SceneArt kind="shop" size={146}/>
      <AppText variant="h2">{business.name}</AppText>
      <AppText color="textSecondary">{t('businessMetadata', { currency: business.currencyCode, role: t(`roles.${business.role}`, { defaultValue: t('roles.member') }) })}</AppText>
      <AppText variant="caption" color={business.archivedAt ? 'warning' : business.localAvailable ? 'primary' : 'textMuted'}>{t(business.archivedAt ? 'archived' : business.localAvailable ? 'availableLocally' : 'cloudOnly')}</AppText>
      {business.archivedAt ? null : business.localAvailable ? <AppButton label={t('openBusiness')} accessibilityLabel={`${t('openBusiness')}, ${business.name}`} disabled={disabled} loading={pending === 'open:' + business.id} onPress={() => void run(async () => { await openBusiness(business.id); router.replace('/(tabs)'); }, 'open:' + business.id)} /> : <>
        <AppText variant="caption" accessibilityLiveRegion="polite" color={status === 'cloudHistoryUnavailable' ? 'warning' : 'textSecondary'}>
          {t(canRecover ? status ?? 'cloudHistoryReadOnly' : 'noSync')}
        </AppText>
        {canRecover ? <AppButton label={t('cloudHistory')} accessibilityLabel={`${t('cloudHistory')}, ${business.name}`} disabled={disabled}
          onPress={() => router.push({ pathname: '/account/cloud-history', params: { id: business.id } })} /> : null}
        <AppButton variant="secondary" label={t('restoreWorkspace')} disabled={disabled} onPress={() => router.push('/account/workspace-restore')} />
      </>}
      {online && canRecover && business.localAvailable && !business.archivedAt && business.role === 'owner' ?
        <RecoveredBillingAction businessId={business.id} disabled={disabled} /> : null}
      {mayManage(business.role) ? <>
        {business.id === activeBusinessId && !business.archivedAt ? <AppText variant="caption" color="textSecondary">{t('archiveActiveBlocked')}</AppText> : null}
        <AppButton label={lifecycle} accessibilityLabel={`${lifecycle}, ${business.name}`} variant="ghost" disabled={disabled || !online || (!business.archivedAt && business.id === activeBusinessId)} onPress={() => { setError(''); setReason(''); setChange({ id: business.id, archived: !business.archivedAt }); }} />
      </> : null}
    </Card>;
    })}
    {error ? <AppText accessibilityRole="alert" color="danger">{error}</AppText> : null}
    <AppButton icon={Plus} label={t('createBusiness')} disabled={disabled || !online} onPress={() => router.push('/business-create')} />
    <AppButton label={t('refresh')} variant="secondary" loading={pending === 'refresh'} disabled={disabled || !online} onPress={() => void run(refreshBusinesses, 'refresh')} />
    <AppButton label={t('profileTitle')} variant="ghost" disabled={disabled} onPress={() => router.push('/account/profile')} />
    <AppButton label={t('securityTitle')} variant="ghost" disabled={disabled} onPress={() => router.push('/account/security')} />
    <AppButton label={t('signOut')} loading={pending === 'logout'} variant="ghost" disabled={disabled} onPress={() => void run(signOut, 'logout')} />
    <BottomSheet visible={!!change} onClose={closeConfirmation} title={t(change?.archived ? 'archiveConfirmTitle' : 'restoreConfirmTitle')}>
      {change && selected ? <>
        <AppText variant="h2">{selected.name}</AppText>
        <AppText color="textSecondary">{t(change.archived ? 'archiveExplanation' : 'restoreExplanation')}</AppText>
        <AppTextInput label={t('lifecycleReason')} helper={t('lifecycleReasonHint')} value={reason} onChangeText={setReason} multiline maxLength={500} editable={!busy} />
        {!mayConfirm ? <AppText color="warning">{t('lifecycleUnavailable')}</AppText> : null}
        {error ? <AppText accessibilityRole="alert" color="danger">{error}</AppText> : null}
        <AppButton label={t(change.archived ? 'confirmArchive' : 'confirmRestore')} variant={change.archived ? 'danger' : 'primary'} loading={pending === 'submit'} disabled={disabled || !mayConfirm || !reason.trim()} onPress={() => {
          if (!mayConfirm || !reason.trim()) return;
          void run(async () => { await setAccountBusinessArchived(change.id, change.archived, reason.trim()); setChange(null); setReason(''); });
        }} />
        <AppButton label={t('cancelLifecycle')} variant="ghost" disabled={busy} onPress={closeConfirmation} />
      </> : <AppText>{t('lifecycleUnavailable')}</AppText>}
    </BottomSheet>
  </AccountFrame>;
}
