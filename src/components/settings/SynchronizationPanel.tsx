import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { AppButton, AppText, Card } from '@/components/ui';
import { useAppStore } from '@/stores/appStore';
import { EMPTY_SUMMARY, useSyncStatus } from '@/sync/status';

export function SynchronizationPanel() {
  const { t } = useTranslation();
  const businessId = useAppStore(s => s.activeBusinessId);
  const status = useSyncStatus();
  const summary = status.businessId === businessId ? status.summary : EMPTY_SUMMARY;
  return <>
    <AppText variant="h2">{t('sync.detailsTitle')}</AppText>
    <AppText>{t('sync.activationPending')}</AppText>
    <Card>
      <AppText variant="label">{t('sync.localCount', { count: summary.pending })}</AppText>
      <AppText>{t('sync.reviewCount', { count: summary.review })}</AppText>
      <AppText>{t('sync.confirmedCount', { count: summary.confirmed })}</AppText>
    </Card>
    <AppText>{t('sync.recoveryHint')}</AppText>
    <AppButton label={t('sync.recoveryAction')} variant="secondary" onPress={() => router.push('/backup')} />
  </>;
}
