import { useState } from 'react';
import { router } from 'expo-router';
import { Platform } from 'react-native';
import { useTranslation } from 'react-i18next';
import { AppButton, AppText, AppTextInput, Card } from '@/components/ui';
import { useAccountSessionStore } from '@/stores/accountSessionStore';
import { enforceAccountLifetime, revalidateAccount, signOut, updateAccountProfile } from '@/services/accountCoordinator';
import { AccountFrame } from './AccountFrame';
import { useAccountAction } from './useAccountAction';

export function AccountSettingsScreen({ security = false }: { security?: boolean }) {
  const { t } = useTranslation('account');
  const user = useAccountSessionStore((s) => s.user);
  const ready = useAccountSessionStore((s) => s.phase === 'ready');
  const online = useAccountSessionStore((s) => s.online);
  const offlineSaveFailed = useAccountSessionStore((s) => s.offlineSaveFailed);
  const [name, setName] = useState(user?.fullName ?? '');
  const [saved, setSaved] = useState(false);
  const { pending, busy, error, setError, run } = useAccountAction();
  return <AccountFrame title={t(security ? 'securityTitle' : 'profileTitle')} subtitle={t(security ? 'securitySubtitle' : 'profileSubtitle')}>
    {security ? <>
      <Card tone="mint" style={{ gap: 8 }}><AppText variant="h2">{t('accountProtection')}</AppText><AppText>{t('securityHint')}</AppText></Card>
      {Platform.OS !== 'web' && <AppText color="textSecondary">{t('offlineSecurityHint')}</AppText>}
      {offlineSaveFailed && <>
        <AppText accessibilityLiveRegion="polite" color="warning">{t('offlineSaveFailed')}</AppText>
        <AppButton label={t('retry')} loading={pending==='retry'} variant="secondary" disabled={busy || !online} onPress={() => void run(enforceAccountLifetime,"retry")} />
      </>}
      {Platform.OS !== 'web' && ready && <AppButton label={t('devicePin')} variant="secondary" onPress={() => router.push('/security/pin-setup')} />}
      <AppText variant="caption" color="textSecondary">{t('passwordSignOutHint')}</AppText>
      <AppButton label={t('changePassword')} loading={pending==='password'} disabled={busy} onPress={() => void run(async () => { await signOut(); router.replace('/(auth)/forgot-password'); }, 'password')} />
      <AppButton label={t('revalidate')} variant="secondary" loading={pending === 'verify'} disabled={busy} onPress={() => void run(revalidateAccount, 'verify')} />
      <AppButton label={t('signOut')} loading={pending === 'logout'} variant="dangerOutline" disabled={busy} onPress={() => void run(signOut, 'logout')} />
    </> : <>
      <AppTextInput label={t('name')} value={name} onChangeText={(value) => { setName(value); setSaved(false); }} autoComplete="name" autoCapitalize="words" maxLength={100} editable={!busy} />
      <AppTextInput label={t('email')} value={user?.email ?? ''} editable={false} helper={t('emailReadOnly')} />
      <AppButton label={t('saveProfile')} loading={pending==='submit'} disabled={busy} onPress={() => {
        if (name.trim().length < 2) { setError(t('invalidName')); return; }
        void run(async () => { await updateAccountProfile(name.trim()); setSaved(true); });
      }} />
      {saved ? <AppText color="primary" accessibilityLiveRegion="polite">{t('profileSaved')}</AppText> : null}
    </>}
    {error ? <AppText color="danger" accessibilityRole="alert">{error}</AppText> : null}
    <AppButton label={t('backToBusinesses')} variant="ghost" disabled={busy} onPress={() => router.replace('/businesses')} />
  </AccountFrame>;
}
