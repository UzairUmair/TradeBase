import { useState } from 'react';
import { View } from 'react-native';
import { router, type Href } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { AppButton, AppText } from '@/components/ui';
import { useExperienceStore } from '@/stores/experienceStore';
import { AppExperiencePanel } from './AppExperiencePanel';

const daily = [['business', '/settings/business'], ['businesses', '/settings/businesses'], ['contacts', '/settings/master-records'], ['catalog', '/settings/catalog'], ['invoice', '/settings/invoice']] as const;
const preferences = [['language', '/settings/language'], ['currency', '/settings/currency'], ['notifications', '/notifications/preferences'], ['privacy', '/settings/privacy']] as const;
const protection = [['security', '/security'], ['backup', '/backup']] as const;
const professional = [['opening', '/settings/opening-balances'], ['settlements', '/settings/opening-settlements'], ['warehouses', '/settings/warehouses'], ['documents', '/settings/document-preferences'], ['periods', '/accounting-periods'], ['cloud', '/cloud/account']] as const;

export function SettingsMenu() {
  const { t } = useTranslation('financeV2');
  const { t: common } = useTranslation();
  const experience = useExperienceStore(s => s.experience);
  const [expanded, setExpanded] = useState(false);
  const links = (items: readonly (readonly [string, string])[]) => items.map(([key, path]) => <AppButton key={path} label={t(`settings.${key}`)} variant="secondary" onPress={() => router.push(path as Href)} />);
  return <View style={{ gap: 16 }}>
    <AppExperiencePanel />
    <AppText variant="title">{t('settings.daily')}</AppText>{links(daily)}
    <AppText variant="title">{t('settings.preferences')}</AppText>{links(preferences)}
    <AppText variant="title">{t('settings.protection')}</AppText>{links(protection)}
    <AppButton label={common('sync.detailsTitle')} variant="secondary" onPress={() => router.push('/settings/synchronization' as Href)} />
    {experience === 'simple' && <AppButton label={t(expanded ? 'settings.less' : 'settings.more')} variant="secondary" onPress={() => setExpanded(value => !value)} />}
    {(experience === 'advanced' || expanded) && <><AppText variant="title">{t('settings.professional')}</AppText>{links(professional)}</>}
    {__DEV__ && <AppButton label="Database health" variant="secondary" onPress={() => router.push('/settings/database-health' as Href)} />}
    {links([['help', '/settings/help'], ['about', '/settings/about']])}
  </View>;
}
