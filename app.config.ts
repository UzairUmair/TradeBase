import type { ExpoConfig } from 'expo/config';

// Identity (name, slug, icons) comes from the shared brand config.
import brand from './src/config/brand.json';

const config: ExpoConfig = {
  name: brand.name,
  slug: brand.slug,
  version: brand.version,
  orientation: 'default',
  icon: brand.assets.icon,
  scheme: brand.scheme,
  userInterfaceStyle: 'light',
  ios: { supportsTablet: true, bundleIdentifier: brand.bundleId },
  android: {
    package: brand.bundleId,
    adaptiveIcon: {
      backgroundColor: brand.assets.iconBackground,
      foregroundImage: brand.assets.adaptiveForeground,
      monochromeImage: brand.assets.adaptiveMonochrome,
    },
  },
  web: { output: 'single', favicon: brand.assets.favicon },
  plugins: [
    'expo-router',
    'expo-font',
    [
      'expo-splash-screen',
      { backgroundColor: brand.assets.iconBackground, image: brand.assets.splashIcon, imageWidth: 96 },
    ],
    'expo-status-bar',
    'expo-localization',
    'expo-sqlite',
  ],
  experiments: { typedRoutes: true },
};

export default config;
