import type { ReactNode } from 'react';
import { Image, KeyboardAvoidingView, Platform, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import { Logo } from '@/components/brand/Logo';
import { AppButton, AppText } from '@/components/ui';
import { useAppStore } from '@/stores/appStore';
import { colors, radius, spacing } from '@/theme';

export function AccountFrame({ title, subtitle, children, welcome }: { welcome?: boolean; title: string; subtitle: string; children: ReactNode }) {
  const { t } = useTranslation('account');
  const language = useAppStore((s) => s.language);
  const setLanguage = useAppStore((s) => s.setLanguage);
  return <SafeAreaView style={styles.safe}>
    <KeyboardAvoidingView style={styles.safe} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.scroll}>
        <View style={styles.content}>
          <View style={[styles.brand, welcome && { justifyContent: "center" }]}>{welcome ? <View style={{alignItems:"center", gap:6}}><Image source={require("../../../assets/branding/icon.png")} style={{width:84,height:84,borderRadius:18}} /><AppText variant="h1" color="primary">{t("common:appName")}</AppText></View> : <Logo size={36} />}<View style={welcome ? {position:"absolute",end:0,top:0}:undefined}><AppButton size="sm" variant="ghost" label={language === 'en' ? 'اردو' : 'English'} accessibilityLabel={t('language')} onPress={() => setLanguage(language === 'en' ? 'ur' : 'en')} /></View></View>
          <View style={[styles.hero,welcome && {alignItems:"center"}]}><AppText variant="h1">{title}</AppText><AppText color="textSecondary">{subtitle}</AppText></View>
          <View style={styles.panel}>{children}</View>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  </SafeAreaView>;
}
const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.surface },
  scroll: { flexGrow: 1, paddingHorizontal: 16, paddingVertical: 16, justifyContent: 'center' },
  content: { width: '100%', maxWidth: 420, alignSelf: 'center', gap: spacing.xl },
  brand: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 },
  hero: { gap: 6 },
  panel: { backgroundColor: colors.surface, borderRadius: radius.lg, gap: spacing.lg },
});
