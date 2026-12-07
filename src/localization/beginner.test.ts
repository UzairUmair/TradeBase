import en from './en/beginner';
import ur from './ur/beginner';
import resourcesEn from './en';
import resourcesUr from './ur';
import { createInstance } from 'i18next';

function keys(value: Record<string, unknown>, prefix = ''): string[] {
  return Object.entries(value).flatMap(([key, entry]) => typeof entry === 'object' && entry ? keys(entry as Record<string, unknown>, `${prefix}${key}.`) : [`${prefix}${key}`]);
}

test('every beginner dashboard label has a nonempty Urdu translation', () => {
  expect(keys(ur).sort()).toEqual(keys(en).sort());
  for (const value of Object.values(ur)) if (typeof value === 'string') expect(value.trim()).not.toBe('');
});

test('commerce and finance namespaces resolve Urdu labels and preserve money placeholders', async () => {
  const i18n = createInstance();
  await i18n.init({ resources: { en: resourcesEn, ur: resourcesUr }, lng: 'ur', fallbackLng: 'en', defaultNS: 'common', interpolation: { escapeValue: false } });
  for (const namespace of ['commerceV2', 'financeV2'] as const) {
    expect(keys(resourcesUr[namespace]).sort()).toEqual(keys(resourcesEn[namespace]).sort());
    for (const key of keys(resourcesEn[namespace])) {
      const translated = i18n.t(`${namespace}:${key}`);
      expect(translated).not.toBe(`${namespace}:${key}`);
      expect(translated).toMatch(/[\u0600-\u06ff]/);
    }
  }
  const summary = i18n.t('commerceV2:paymentSummary', { received: 'PKR 100', balance: 'PKR 50' });
  expect(summary).toContain('PKR 100');
  expect(summary).toContain('PKR 50');
});
