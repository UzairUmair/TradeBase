import { useState } from 'react';
import { View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { router, type Href } from 'expo-router';
import { AppButton, AppText, Card } from '@/components/ui';
import { useExperienceStore } from '@/stores/experienceStore';

export const everydayReports = ['profit-loss', 'sales', 'expenses', 'cash-flow', 'receivables', 'payables'] as const;
export const professionalReports = ['sales-breakdown', 'balance-sheet', 'trial-balance', 'general-ledger', 'inventory', 'margins', 'performance', 'targets', 'statements'] as const;

export function ReportMenu({ sample = false }: { sample?: boolean }) {
  const { t } = useTranslation('financeV2');
  const experience = useExperienceStore(s => s.experience);
  const [expanded, setExpanded] = useState(false);
  const reportLink = (name: string) => <Card key={name} onPress={() => router.push(`/reports/${name}` as Href)}>
    <AppText variant="title">{t(`questions.${name}`)}</AppText>
    <AppText color="textSecondary">{t('viewReport')} →</AppText>
  </Card>;
  return <View style={{ gap: 16 }}>
    <AppText color="textSecondary">{t(sample ? 'sampleHelp' : 'reportHelp')}</AppText>
    {everydayReports.map(reportLink)}
    {experience === 'simple' && <AppButton label={t(expanded ? 'fewerReports' : 'moreReports')} variant="secondary" onPress={() => setExpanded(value => !value)} />}
    {(experience === 'advanced' || expanded) && <><AppText variant="title">{t('professionalReports')}</AppText>{professionalReports.map(reportLink)}</>}
  </View>;
}

export function OptionalFinanceDetails({ children }: { children: React.ReactNode }) {
  const { t } = useTranslation('financeV2');
  const experience = useExperienceStore(s => s.experience);
  const [expanded, setExpanded] = useState(false);
  return <View style={{ gap: 12 }}>
    {experience === 'simple' && <AppButton label={t(expanded ? 'hideOptional' : 'optional')} size="sm" variant="secondary" onPress={() => setExpanded(value => !value)} />}
    {(experience === 'advanced' || expanded) && children}
  </View>;
}
