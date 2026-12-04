import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { router } from 'expo-router';
import { IllustrationInventory, IllustrationInvoices, IllustrationOffline } from '@/components/brand';
import { AuthFrame } from '@/components/auth/AuthFrame';
import { AppButton, AppText } from '@/components/ui';
import { colors } from '@/theme';

const slides = [
  { title: 'From sale to paid. Simply.', subtitle: 'Create professional invoices, keep customers organised and see what’s still due.', Illustration: IllustrationInvoices, detail: 'Invoices · Payments · Customer balances' },
  { title: 'Know what’s on your shelves.', subtitle: 'Track your products, spot low stock and make your next purchase with confidence.', Illustration: IllustrationInventory, detail: 'Products · Stock alerts · Purchases' },
  { title: 'Your business, at a glance.', subtitle: 'Create a private workspace on this device, then add your own customers, products and records.', Illustration: IllustrationOffline, detail: 'Local records · No account · Works without a server' },
];
export default function IntroScreen() {
  const [step, setStep] = useState(0);
  const { title, subtitle, Illustration, detail } = slides[step];
  return <AuthFrame local title={title} subtitle={subtitle}>
    <View style={styles.art}><Illustration /></View>
    <AppText align="center" color="textSecondary" variant="label">{detail}</AppText>
    <View style={styles.dots} accessibilityLabel={`Introduction step ${step + 1} of ${slides.length}`}>
      {slides.map((slide, index) => <View key={slide.title} style={[styles.dot, index === step && styles.active]} />)}
    </View>
    <AppText align="center" variant="caption" color="textMuted">{step + 1} of {slides.length}</AppText>
    <AppButton size="lg" block label={step === slides.length - 1 ? 'Set up local business' : 'Continue'} onPress={() => step === slides.length - 1 ? router.push('/(setup)/business-profile') : setStep(step + 1)} />
    {step > 0 && <AppButton variant="secondary" label="Previous" onPress={() => setStep(step - 1)} />}
    <AppButton variant="ghost" label="Skip to local setup" onPress={() => router.replace('/(setup)/business-profile')} />
  </AuthFrame>;
}
const styles = StyleSheet.create({ art: { alignItems: 'center' }, dots: { flexDirection: 'row', justifyContent: 'center', gap: 8 }, dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.borderStrong }, active: { width: 24, backgroundColor: colors.primary } });
