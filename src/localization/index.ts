import i18n, { use as registerPlugin } from 'i18next';
import { initReactI18next } from 'react-i18next';

import { brand } from '@/config/brand';

import en from './en';
import ur from './ur';

export const NAMESPACES = Object.keys(en) as (keyof typeof en)[];
export type Namespace = keyof typeof en;

export const LANGUAGES = [
  { code: 'en', label: 'English', nativeLabel: 'English', rtl: false },
  { code: 'ur', label: 'Urdu', nativeLabel: 'اردو', rtl: true },
] as const;

/**
 * English is the source language; Urdu falls back to it key-by-key, so a
 * partially translated namespace never shows a raw key.
 */
if (!i18n.isInitialized) {
  registerPlugin(initReactI18next).init({
    resources: { en, ur },
    lng: 'en',
    fallbackLng: 'en',
    ns: NAMESPACES as string[],
    defaultNS: 'common',
    // Brand strings are injected, so copy never hardcodes the product name.
    interpolation: { escapeValue: false, defaultVariables: { appName: brand.name, tagline: brand.tagline, taglineUrdu: brand.taglineUrdu } },
    returnNull: false,
    react: { useSuspense: false },
  });
}

export default i18n;
