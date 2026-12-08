import { AppHeader, ScreenContainer } from '@/components/ui';
import { SynchronizationPanel } from '@/components/settings/SynchronizationPanel';
import { useTranslation } from 'react-i18next';

export default function SynchronizationScreen() {
  const { t } = useTranslation();
  return <ScreenContainer header={<AppHeader title={t('sync.detailsTitle')} />}><SynchronizationPanel /></ScreenContainer>;
}
