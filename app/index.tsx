import { Redirect } from 'expo-router';
import { ActivityIndicator, View } from 'react-native';
import { useAppStore } from '@/stores/appStore';
import { colors } from '@/theme';

export default function Index() {
  const startup = useAppStore((state) => state.startupState);
  if (startup === 'loading') return <View style={{ flex: 1, backgroundColor: colors.background, alignItems: 'center', justifyContent: 'center' }}><ActivityIndicator color={colors.primary} /></View>;
  if (startup === 'needs_business') return <Redirect href="/(onboarding)/welcome" />;
  return <Redirect href="/(tabs)" />;
}
