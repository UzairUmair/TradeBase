import { View } from 'react-native';
import { router } from 'expo-router';
import { IllustrationGrowth } from '@/components/brand';
import { AuthFrame } from '@/components/auth/AuthFrame';
import { AppButton, AppText } from '@/components/ui';
import { brand } from '@/config/brand';

export default function WelcomeScreen() {
  return <AuthFrame title={brand.tagline} subtitle={`Welcome to ${brand.name}. Less paperwork. More room to grow.`}>
    <View style={{ alignItems: 'center' }}><IllustrationGrowth /></View>
    <AppText align="center" color="textSecondary">Sales, stock, customers and cash flow — together in one simple workspace built for your business.</AppText>
    <AppButton size="lg" block label="Get started" onPress={() => router.push('/(onboarding)/intro')} />
    <AppButton variant="secondary" block label="I already have an account" onPress={() => router.push('/(auth)/sign-in')} />
    <AppButton variant="ghost" label="Explore the demo business" onPress={() => router.replace('/(tabs)')} />
  </AuthFrame>;
}
