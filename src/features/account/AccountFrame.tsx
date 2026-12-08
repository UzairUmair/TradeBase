import type { ReactNode } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import { Logo } from '@/components/brand/Logo';
import { AppButton, AppText } from '@/components/ui';
import { useAppStore } from '@/stores/appStore';
import { colors } from '@/theme';

export function AccountFrame({ title, subtitle, children }: { title: string; subtitle: string; children: ReactNode }) {
  const { t } = useTranslation('account');
  const language = useAppStore((s) => s.language);
  const setLanguage = useAppStore((s) => s.setLanguage);
  return <SafeAreaView style={styles.safe}>
    <KeyboardAvoidingView style={styles.safe} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.scroll}>
        <View style={styles.content}>
          <View style={styles.brand}><Logo size={36} /><AppButton size="sm" variant="ghost" label={language === 'en' ? 'اردو' : 'English'} accessibilityLabel={t('language')} onPress={() => setLanguage(language === 'en' ? 'ur' : 'en')} /></View>
          <View style={styles.hero}><AppText variant="h1">{title}</AppText><AppText color="textSecondary">{subtitle}</AppText></View>
          <View style={styles.panel}>{children}</View>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  </SafeAreaView>;
}
const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#F5F8F7' },
  scroll: { flexGrow: 1, paddingHorizontal: 16, paddingVertical: 16, justifyContent: 'center' },
  content: { width: '100%', maxWidth: 420, alignSelf: 'center', gap: 16 },
  brand: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 },
  hero: { gap: 6 },
  panel: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: 20, padding: 16, gap: 10 },
});
