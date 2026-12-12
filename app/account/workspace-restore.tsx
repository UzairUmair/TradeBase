import { Redirect, router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { AppButton } from '@/components/ui';
import { BackupPanel } from '@/components/settings/BackupPanel';
import { AccountFrame } from '@/features/account/AccountFrame';
import { refreshLocalBusinessAvailability } from '@/services/accountCoordinator';
import { useAccountSessionStore } from '@/stores/accountSessionStore';

export default function WorkspaceRestoreScreen() {
  const { t } = useTranslation('account');
  const phase = useAccountSessionStore(state => state.phase);
  if (phase === 'ready') return <Redirect href="/backup/restore" />;
  if (!['business_selection', 'no_businesses', 'authorized_offline'].includes(phase)) return <Redirect href="/" />;
  return <AccountFrame title={t('restoreWorkspace')} subtitle={t('restoreWorkspaceHint')}>
    <BackupPanel page="restore" onRestore={async () => {
      await refreshLocalBusinessAvailability();
      router.replace('/businesses');
    }} />
    <AppButton label={t('backToBusinesses')} variant="ghost" onPress={() => router.replace('/businesses')} />
  </AccountFrame>;
}
