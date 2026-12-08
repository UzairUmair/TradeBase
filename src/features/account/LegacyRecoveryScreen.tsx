import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { AppButton, AppText, Card } from '@/components/ui';
import { AccountFrame } from './AccountFrame';

export function LegacyRecoveryScreen() {
  const { t } = useTranslation('account');
  return <AccountFrame title={t('legacyTitle')} subtitle={t('legacySubtitle')}>
    <Card tone="warning" style={{ gap: 12 }}><AppText variant="h2">{t('legacyPreserved')}</AppText><AppText>{t('legacyHint')}</AppText></Card>
    <AppText>{t('legacyHelp')}</AppText>
    <AppButton label={t('backToLogin')} onPress={() => router.replace('/(auth)/sign-in')} />
  </AccountFrame>;
}
