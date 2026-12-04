import type { ReactNode } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Logo } from '@/components/brand';
import { AppText } from '@/components/ui';
import { colors } from '@/theme';

export function AuthFrame({ title, subtitle, children, local = false }: { title: string; subtitle: string; children: ReactNode; local?: boolean }) {
  return <SafeAreaView style={styles.safe}>
    <KeyboardAvoidingView style={styles.safe} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.scroll}>
        <View style={styles.content}>
          <Logo size={40} />
          <View style={styles.heading}><AppText variant="h1">{title}</AppText><AppText color="textSecondary">{subtitle}</AppText></View>
          {children}
          <View style={styles.notice}><AppText variant="caption" color="textSecondary">{local ? 'Local workspace · Your records are stored on this device. No online account is required. Device storage is not encrypted by TradeBase.' : 'Demo only · Use made-up details, never a real password. Authentication is simulated; no email is sent and no credentials are saved.'}</AppText></View>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  </SafeAreaView>;
}
const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  scroll: { flexGrow: 1, padding: 24, justifyContent: 'center' },
  content: { width: '100%', maxWidth: 440, alignSelf: 'center', gap: 20 },
  heading: { gap: 8, marginTop: 16 },
  notice: { padding: 14, borderRadius: 12, backgroundColor: colors.mintSoft },
});
