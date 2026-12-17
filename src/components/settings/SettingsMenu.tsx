import { Store, FileText, Settings, Scale, HandCoins, LayoutTemplate, ChevronDown, ChevronUp, Archive, Warehouse, Calendar, User, Bell, Lock, Languages, HelpCircle, Info, Wallet, Users, Boxes } from 'lucide-react-native';
import { useState } from 'react';
import { View } from 'react-native';
import { router, type Href } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { AppButton, ListGroup, SettingsRow, AppText } from '@/components/ui';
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
  const icons: Record<string,typeof Store> = {backup:Archive,warehouses:Warehouse,periods:Calendar,cloud:User,documents:FileText,business:Store,businesses:Store,invoice:FileText,templates:LayoutTemplate,opening:Scale,settlements:HandCoins,notifications:Bell,security:Lock,privacy:Lock,language:Languages,help:HelpCircle,about:Info,currency:Wallet,contacts:Users,catalog:Boxes};
  const links = (items: readonly (readonly [string, string])[]) => <ListGroup inset={16}>{items.map(([key, path]) => <SettingsRow key={path} icon={icons[key] ?? Settings} label={key==="templates"?t("common:invoiceDesign.design"):key === "catalog" ? t("settings:catalog") : t(`settings.${key}`)} onPress={() => router.push(path as Href)} />)}</ListGroup>;
  const group = (title: string, items: Parameters<typeof links>[0]) => (
    <View style={{ gap: spacing.xs }}>
      <AppText accessibilityRole="header" variant="labelStrong" color="textSecondary">{title}</AppText>
      {links(items)}
    </View>
  );
  return <View style={{ gap: spacing.lg }}>
    {group(t('settings:groups.daily'), daily)}
    {group(t('settings:groups.preferences'), preferences)}
    {group(t('settings:groups.protection'), protection)}
    {experience === 'simple' && <AppButton label={t(expanded ? 'settings.less' : 'settings.more')} variant="ghost" iconRight={expanded ? ChevronUp : ChevronDown} accessibilityState={{ expanded }} onPress={() => setExpanded(value => !value)} />}
    {(experience === 'advanced' || expanded) && group(t('settings:groups.professional'), professional)}
    <AppExperiencePanel />
    {__DEV__ && <SettingsRow label="Database health" onPress={() => router.push('/settings/database-health' as Href)} />}
    {links([['help', '/settings/help'], ['about', '/settings/about']])}
  </View>;
}
