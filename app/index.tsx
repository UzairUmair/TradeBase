import { Redirect } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { LoadingState } from '@/components/ui';
import { useAccountSessionStore } from '@/stores/accountSessionStore';

export default function Index() {
  const { t } = useTranslation();
  const phase = useAccountSessionStore(state => state.phase);
  if (['initializing', 'checking_credentials', 'authenticated_online', 'opening_business'].includes(phase)) {
    return <LoadingState label={t('states.openingApp')} message={t('states.loadingRecords')} style={{ flex: 1 }} />;
  }
  if (phase === 'ready') return <Redirect href="/(tabs)" />;
  if (['business_selection', 'no_businesses', 'authorized_offline'].includes(phase)) return <Redirect href="/businesses" />;
  return <Redirect href="/(auth)/sign-in" />;
}
