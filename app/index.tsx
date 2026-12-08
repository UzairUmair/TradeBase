import { Redirect } from 'expo-router';
import { ActivityIndicator, View } from 'react-native';
import { useAccountSessionStore } from '@/stores/accountSessionStore';
import { colors } from '@/theme';

export default function Index() {
  const phase = useAccountSessionStore(state => state.phase);
  if (['initializing', 'checking_credentials', 'authenticated_online', 'opening_business'].includes(phase)) return <View style={{ flex: 1, backgroundColor: colors.background, alignItems: 'center', justifyContent: 'center' }}><ActivityIndicator color={colors.primary} /></View>;
  if (phase === 'ready') return <Redirect href="/(tabs)" />;
  if (['business_selection', 'no_businesses', 'authorized_offline'].includes(phase)) return <Redirect href="/businesses" />;
  return <Redirect href="/(auth)/sign-in" />;
}
