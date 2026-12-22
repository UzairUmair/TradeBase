import { router } from 'expo-router';
import { Platform } from 'react-native';
import { useTranslation } from 'react-i18next';
import { AppButton, AppText } from '@/components/ui';
import { revalidateAccount, signOut } from '@/services/accountCoordinator';
import { useAccountSessionStore } from '@/stores/accountSessionStore';
import { AccountFrame } from './AccountFrame';
import { useAccountAction } from './useAccountAction';

export function AccountRetryScreen() {
  const { t } = useTranslation('account');
  const issue = useAccountSessionStore(state => state.error);
  const { pending, busy, error, run } = useAccountAction();
  return <AccountFrame title={t('retryTitle')} subtitle={t(issue === 'networkFailure' ? 'networkFailure' : issue === 'businessLoadFailed' ? 'businessLoadFailed' : issue === 'workspaceFailed' ? 'workspaceFailed' : 'accountSetupFailed')}>
    {error ? <AppText color="danger" accessibilityRole="alert">{error}</AppText> : null}
    <AppButton label={t('retry')} loading={pending === 'submit'} disabled={busy} onPress={() => void run(async () => {
      await revalidateAccount();
      if (Platform.OS === 'web' && useAccountSessionStore.getState().phase !== 'authenticated_online') router.replace('/');
    })} />
    <AppButton label={t('backToLogin')} variant="ghost" loading={pending === 'logout'} disabled={busy} onPress={() => void run(signOut, 'logout')} />
  </AccountFrame>;
}
