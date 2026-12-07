import { Inter_400Regular, Inter_500Medium, Inter_600SemiBold, Inter_700Bold, useFonts } from '@expo-google-fonts/inter';
import {
  NotoNaskhArabic_400Regular,
  NotoNaskhArabic_500Medium,
  NotoNaskhArabic_600SemiBold,
  NotoNaskhArabic_700Bold,
} from '@expo-google-fonts/noto-naskh-arabic';
import { Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';

import { CreateSheet, DrawerNavigation } from '@/components/navigation';
import { ToastHost } from '@/components/ui';
import i18n from '@/localization';
import { useAppStore } from '@/stores/appStore';
import { useDataStore } from '@/stores/dataStore';
import { useExperienceStore } from '@/stores/experienceStore';
import { toast, useUIStore } from '@/stores/uiStore';
import { getDatabase } from '@/database/client';
import { loadDatasets } from '@/repositories/localDatasetRepository';
import { loadLocalBootstrap } from '@/services/localBootstrap';
import { loadPreferences, savePreferences } from '@/services/preferenceService';
import { isWorkspaceBusy, openWithBusyRetry } from '@/services/startupRecovery';
import { colors } from '@/theme';
import { AppLockBoundary } from '@/components/auth/AppLockBoundary';

SplashScreen.preventAutoHideAsync().catch(() => undefined);

// Development hook for `scripts/shot.mjs` to drive demo state (language, sync, business).
if (__DEV__ && process.env.EXPO_PUBLIC_ISOLATED_DEMO === 'true') {
  (globalThis as { __tb?: unknown }).__tb = { app: useAppStore, ui: useUIStore, data: useDataStore };
}

export default function RootLayout() {
  const [fontsLoaded, fontError] = useFonts({
    Inter_400Regular,
    Inter_500Medium,
    Inter_600SemiBold,
    Inter_700Bold,
    NotoNaskhArabic_400Regular,
    NotoNaskhArabic_500Medium,
    NotoNaskhArabic_600SemiBold,
    NotoNaskhArabic_700Bold,
  });
  const language = useAppStore((s) => s.language);
  const setActiveBusiness = useAppStore((s) => s.setActiveBusiness);
  const setStartupState = useAppStore((s) => s.setStartupState);
  const [databaseState, setDatabaseState] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [databaseBusy, setDatabaseBusy] = useState(false);
  const [databaseAttempt, setDatabaseAttempt] = useState(0);

  useEffect(() => {
    if (i18n.language !== language) i18n.changeLanguage(language);
  }, [language]);

  useEffect(() => {
    if (fontsLoaded || fontError) SplashScreen.hideAsync().catch(() => undefined);
  }, [fontsLoaded, fontError]);

  useEffect(() => {
    let active = true;
    openWithBusyRetry(getDatabase, () => active).then(async () => {
      if (!active) return;
      const bootstrap = await loadLocalBootstrap();
      useAppStore.setState(await loadPreferences());
      await useExperienceStore.getState().hydrate();
      const datasets = await loadDatasets(bootstrap.businesses);
      useDataStore.getState().replaceAll(datasets, bootstrap.businesses.map((business) => business.id));
      if (bootstrap.activeBusinessId) {
        setActiveBusiness(bootstrap.activeBusinessId);
        setStartupState('ready');
      } else {
        setStartupState('needs_business');
      }
      if (active) setDatabaseState('ready');
    }).catch((error: unknown) => {
      if (!active) return;
      const busy = isWorkspaceBusy(error);
      if (active) setDatabaseBusy(busy);
      if (__DEV__ && !busy) console.error('Local workspace startup failed:', error);
      setStartupState('failed');
      if (active) setDatabaseState('failed');
    });
    return () => { active = false; };
  }, [databaseAttempt, setActiveBusiness, setStartupState]);

  useEffect(() => {
    if (databaseState !== 'ready') return;
    const display = (state: ReturnType<typeof useAppStore.getState>) => ({ language: state.language, dateFormat: state.dateFormat, decimals: state.decimals, hideAmounts: state.hideAmounts });
    return useAppStore.subscribe((state, previous) => {
      const preferences = display(state);
      if (JSON.stringify(preferences) !== JSON.stringify(display(previous))) {
        savePreferences(preferences).catch(() => toast.error('Display preferences could not be saved. Try changing them again.'));
      }
    });
  }, [databaseState]);

  if (!fontsLoaded && !fontError) return null;

  if (databaseState !== 'ready') {
    return (
      <View style={{ flex: 1, backgroundColor: colors.background, alignItems: 'center', justifyContent: 'center', padding: 28, gap: 14 }}>
        {databaseState === 'loading' ? <ActivityIndicator color={colors.primary} size="large" /> : null}
        <Text style={{ color: colors.textPrimary, fontSize: 17, fontWeight: '600', textAlign: 'center' }}>
          {databaseState === 'loading' ? i18n.t('beginner:loadingWorkspace') : i18n.t(databaseBusy ? 'beginner:workspaceBusy' : 'beginner:workspaceFailed')}
        </Text>
        {databaseState === 'failed' && databaseBusy ? <Text style={{ color: colors.textSecondary, fontSize: 15, lineHeight: 23, textAlign: 'center', maxWidth: 400 }}>{i18n.t('beginner:workspaceBusyHelp')}</Text> : null}
        {databaseState === 'failed' ? (
          <Pressable accessibilityRole="button" onPress={() => {
            setDatabaseState('loading');
            setDatabaseBusy(false);
            setDatabaseAttempt((value) => value + 1);
          }}>
            <Text style={{ color: colors.primary, fontSize: 15, fontWeight: '600', padding: 14 }}>{i18n.t('beginner:tryAgain')}</Text>
          </Pressable>
        ) : null}
      </View>
    );
  }

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <AppLockBoundary>
      {/* Layout direction follows the selected language without an app restart. */}
      <View style={{ flex: 1, backgroundColor: colors.background, direction: language === 'ur' ? 'rtl' : 'ltr' }}>
        <StatusBar style="dark" />
        <Stack
          screenOptions={{
            headerShown: false,
            contentStyle: { backgroundColor: colors.background },
            animation: 'slide_from_right',
            animationDuration: 260,
          }}>
          <Stack.Screen name="index" options={{ animation: 'fade' }} />
          <Stack.Screen name="(tabs)" options={{ animation: 'fade' }} />
          <Stack.Screen name="search" options={{ animation: 'fade_from_bottom' }} />
          <Stack.Screen name="security/lock" options={{ animation: 'fade', gestureEnabled: false }} />
        </Stack>
        <DrawerNavigation />
        <CreateSheet />
        <ToastHost />
      </View>
      </AppLockBoundary>
    </GestureHandlerRootView>
  );
}
