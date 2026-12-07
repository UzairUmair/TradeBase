import { router } from 'expo-router';
import { StyleSheet, View } from 'react-native';

import { Logo } from '@/components/brand';
import { AppButton, AppText, OptionRow, ScreenContainer } from '@/components/ui';
import { useAppStore } from '@/stores/appStore';
import { spacing } from '@/theme';

import { useFoundationTranslation } from './foundation';

export function WelcomeScreen() {
  const { t } = useFoundationTranslation();
  const language = useAppStore((state) => state.language);
  const setLanguage = useAppStore((state) => state.setLanguage);

  return <ScreenContainer hideBanner contentStyle={styles.content}>
    <Logo size={48} />
    <View style={styles.heading}>
      <AppText variant="h1" accessibilityRole="header">{t('welcome')}</AppText>
      <AppText color="textSecondary">{t('welcomeDetail')}</AppText>
    </View>
    <AppText variant="label">{t('language')}</AppText>
    <OptionRow boxed label="English" selected={language === 'en'} onPress={() => setLanguage('en')} />
    <OptionRow boxed label="اردو" selected={language === 'ur'} onPress={() => setLanguage('ur')} />
    <AppButton size="lg" block label={t('getStarted')} onPress={() => router.push('/(setup)/business-profile')} />
    <AppButton block variant="secondary" label={t('restore')} onPress={() => router.push('/backup/restore')} />
    <AppText variant="caption" color="textSecondary">{t('local')}</AppText>
  </ScreenContainer>;
}

const styles = StyleSheet.create({
  content: { flexGrow: 1, maxWidth: 480, paddingTop: spacing['3xl'], gap: spacing.lg },
  heading: { gap: spacing.sm, marginVertical: spacing.lg },
});
