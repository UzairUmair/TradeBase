import type { ExpoConfig } from 'expo/config';

// Identity (name, slug, icons) comes from the shared brand config.
import brand from './src/config/brand.json';

const config: ExpoConfig = {
  name: brand.name,
  slug: brand.slug,
  owner: 'uzairumair',
  extra: { eas: { projectId: 'c3097aeb-c400-4b41-a60c-02434786855c' } },
  version: brand.version,
  orientation: 'default',
  icon: brand.assets.icon,
  scheme: brand.scheme,
  userInterfaceStyle: 'light',
  ios: { supportsTablet: true, bundleIdentifier: brand.bundleId },
  android: {
    package: brand.bundleId,
    versionCode: 25,
    allowBackup: false,
    blockedPermissions: ['android.permission.SYSTEM_ALERT_WINDOW'],
    adaptiveIcon: {
      backgroundColor: brand.assets.iconBackground,
      foregroundImage: brand.assets.adaptiveForeground,
      monochromeImage: brand.assets.adaptiveMonochrome,
    },
  },
  web: { output: 'single', favicon: brand.assets.favicon },
  plugins: [
    ['expo-router', {
      headers: { 'Cross-Origin-Embedder-Policy': 'credentialless', 'Cross-Origin-Opener-Policy': 'same-origin' },
      pageHeaders: ['/', '/sign-in', '/register', '/verify', '/forgot-password', '/reset-password', '/auth-callback', '/cloud/oauth'].map(source => ({ source, headers: { 'Cross-Origin-Opener-Policy': 'same-origin-allow-popups', 'Cross-Origin-Embedder-Policy': 'unsafe-none' } })),
    }],
    'expo-font',
    [
      'expo-splash-screen',
      { backgroundColor: brand.assets.iconBackground, image: brand.assets.splashIcon, imageWidth: 96 },
    ],
    'expo-status-bar',
    'expo-localization',
    'expo-sqlite',
    'expo-sharing',
    'expo-secure-store',
    'expo-web-browser',
    ['expo-local-authentication', { faceIDPermission: 'Use Face ID to unlock your TradeBase workspace.' }],
  ],
  experiments: { typedRoutes: true },
};

export default config;
