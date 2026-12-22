import { Archive, Landmark, CalendarDays, Warehouse, Cloud, Coins, CreditCard, Store, FileText, Settings, Bell, Lock, Languages, HelpCircle, Info, Wallet, Users, Boxes } from 'lucide-react-native';
import { useState } from 'react';
import { View } from 'react-native';
import { router, type Href } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { AppButton, ListGroup, SettingsRow, SectionHeader } from '@/components/ui';
import { useExperienceStore } from '@/stores/experienceStore';
import { spacing } from '@/theme';
import { AppExperiencePanel } from './AppExperiencePanel';

const daily = [['business', '/settings/business'], ['businesses', '/businesses'], ['contacts', '/settings/master-records'], ['catalog', '/settings/catalog'], ['invoice', '/settings/invoice'], ['templates','/invoices/templates']] as const;
const preferences = [['language', '/settings/language'], ['currency', '/settings/currency'], ['notifications', '/notifications/preferences'], ['privacy', '/settings/privacy']] as const;
const protection = [['security', '/security']] as const;
const professional = [['backup', '/backup'], ['opening', '/settings/opening-balances'], ['settlements', '/settings/opening-settlements'], ['warehouses', '/settings/warehouses'], ['documents', '/settings/document-preferences'], ['periods', '/accounting-periods'], ['cloud', '/account/profile']] as const;

export function SettingsMenu() {
  const { t } = useTranslation('financeV2');
  const experience = useExperienceStore(s => s.experience);
  const [expanded, setExpanded] = useState(false);
  const icons: Record<string,typeof Store> = {backup:Archive,opening:Landmark,settlements:Coins,warehouses:Warehouse,documents:CreditCard,periods:CalendarDays,cloud:Cloud,business:Store,businesses:Store,invoice:FileText,templates:FileText,notifications:Bell,security:Lock,privacy:Lock,language:Languages,help:HelpCircle,about:Info,currency:Wallet,contacts:Users,catalog:Boxes};
  const links = (items: readonly (readonly [string, string])[]) => <ListGroup inset={16}>{items.map(([key, path]) => <SettingsRow key={path} icon={icons[key] ?? Settings} label={key==="catalog"?t("commerceV2:catalogTitle"):key==="templates"?t("common:invoiceDesign.design"):t(`settings.${key}`)} onPress={() => router.push(path as Href)} />)}</ListGroup>;
  return <View style={{ gap: spacing.xl }}>
    <AppExperiencePanel compact/>
    <SectionHeader title={t('settings.daily')} />{links(daily)}
    <SectionHeader title={t('settings.preferences')} />{links(preferences)}
    <SectionHeader title={t('settings.protection')} />{links(protection)}
    {experience === 'simple' && <AppButton label={t(expanded ? 'settings.less' : 'settings.more')} variant="ghost" onPress={() => setExpanded(value => !value)} />}
    {(experience === 'advanced' || expanded) && <><SectionHeader title={t('settings.professional')} />{links(professional)}</>}
    {__DEV__ && <SettingsRow label="Database health" onPress={() => router.push('/settings/database-health' as Href)} />}
    {links([['help', '/settings/help'], ['about', '/settings/about']])}
  </View>;
}
