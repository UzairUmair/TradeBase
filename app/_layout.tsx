import { Inter_400Regular, Inter_500Medium, Inter_600SemiBold, Inter_700Bold, useFonts } from '@expo-google-fonts/inter';
import { NotoNaskhArabic_400Regular, NotoNaskhArabic_500Medium, NotoNaskhArabic_600SemiBold, NotoNaskhArabic_700Bold } from '@expo-google-fonts/noto-naskh-arabic';
import { Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { Fragment, useEffect } from 'react';
import { AppState, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { CreateSheet, DrawerNavigation } from '@/components/navigation';
import { ToastHost } from '@/components/ui';
import i18n from '@/localization';
import { useAppStore } from '@/stores/appStore';
import { useAccountSessionStore } from '@/stores/accountSessionStore';
import { enforceAccountLifetime, initializeAccount } from '@/services/accountCoordinator';
import { savePreferences } from '@/services/preferenceService';
import { captureAccountAccess, assertAccountAccess } from '@/services/accountAccessEpoch';
import { colors } from '@/theme';
import { AppLockBoundary } from '@/components/auth/AppLockBoundary';
import { startAutomaticSync } from '@/sync/runtime';

SplashScreen.preventAutoHideAsync().catch(() => undefined);

const financialRoutes = ['(tabs)', '(setup)', '(onboarding)', 'accounting-periods', 'accounts', 'activity', 'backup', 'customers', 'expenses', 'import-export', 'inventory', 'invoices', 'notifications', 'payments', 'pos', 'products', 'purchases', 'quotations', 'reports', 'returns', 'security', 'services', 'settings', 'suppliers', 'warehouses', 'search', 'design-system'];

export default function RootLayout() {
  const [fontsLoaded, fontError] = useFonts({ Inter_400Regular, Inter_500Medium, Inter_600SemiBold, Inter_700Bold, NotoNaskhArabic_400Regular, NotoNaskhArabic_500Medium, NotoNaskhArabic_600SemiBold, NotoNaskhArabic_700Bold });
  const language = useAppStore(state => state.language);
  const phase = useAccountSessionStore(state => state.phase);
  const user = useAccountSessionStore(state => state.user);
  const ready = phase === 'ready';

  useEffect(() => { initializeAccount().catch(() => useAccountSessionStore.setState({ phase: 'auth_required', error: 'unknown' })); }, []);
  useEffect(() => startAutomaticSync(), []);
  useEffect(() => {
    const subscription = AppState.addEventListener('change', state => { if (state === 'active') void enforceAccountLifetime(); });
    const timer = setInterval(() => { void enforceAccountLifetime(); }, 60_000);
    return () => { subscription.remove(); clearInterval(timer); };
  }, []);
  useEffect(() => { if (i18n.language !== language) i18n.changeLanguage(language); }, [language]);
  useEffect(() => { if (fontsLoaded || fontError) SplashScreen.hideAsync().catch(() => undefined); }, [fontsLoaded, fontError]);
  useEffect(() => {
    if (!ready) return;
    const epoch = captureAccountAccess();
    const display = (state: ReturnType<typeof useAppStore.getState>) => ({ language: state.language, dateFormat: state.dateFormat, decimals: state.decimals, hideAmounts: state.hideAmounts });
    return useAppStore.subscribe((state, previous) => {
      const preferences = display(state);
      if (JSON.stringify(preferences) !== JSON.stringify(display(previous))) {
        try { assertAccountAccess(epoch); void savePreferences(preferences).catch(() => undefined); } catch { /* Detached account preferences are never retried. */ }
      }
    });
  }, [ready]);
  if (!fontsLoaded && !fontError) return null;
  const Lock = ready ? AppLockBoundary : Fragment;
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <Lock>
        <View style={{ flex: 1, backgroundColor: colors.background, direction: language === 'ur' ? 'rtl' : 'ltr' }}>
          <StatusBar style="dark" />
          <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.background }, animation: 'slide_from_right', animationDuration: 260 }}>
            <Stack.Screen name="index" options={{ animation: 'fade' }} />
            <Stack.Screen name="cloud/oauth" />
            <Stack.Screen name="auth-callback" />
            <Stack.Protected guard={!ready}>
              <Stack.Screen name="(auth)" />
              <Stack.Screen name="cloud/recovery" />
            </Stack.Protected>
            <Stack.Protected guard={Boolean(user) && !['offline_unlock', 'auth_required', 'checking_credentials'].includes(phase)}>
              <Stack.Screen name="businesses" />
              <Stack.Screen name="business-create" />
              <Stack.Screen name="account" />
              <Stack.Screen name="cloud/account" />
            </Stack.Protected>
            <Stack.Protected guard={ready}>
              {financialRoutes.map(name => <Stack.Screen key={name} name={name} />)}
            </Stack.Protected>
          </Stack>
          {ready ? <><DrawerNavigation /><CreateSheet /></> : null}
          <ToastHost />
        </View>
      </Lock>
    </GestureHandlerRootView>
  );
}
