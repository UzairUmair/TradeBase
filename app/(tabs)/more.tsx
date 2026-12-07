import { router } from 'expo-router';
import { Search } from 'lucide-react-native';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { AppButton, AppHeader, AppText, BusinessSwitcher, ListGroup, ListRow, ScreenContainer } from '@/components/ui';
import { menuGroupsFor } from '@/components/navigation/menu';
import { useExperienceStore } from '@/stores/experienceStore';
import { spacing } from '@/theme';

export default function MoreScreen() {
  const { t } = useTranslation('nav');
  const experience = useExperienceStore(s => s.experience);
  return <ScreenContainer inTabs width="content" gap="xl" header={<AppHeader variant="root" title={t('more.title')} />}>
    <BusinessSwitcher variant="card" />
    <AppButton label={t('more.searchPlaceholder')} icon={Search} variant="secondary" onPress={() => router.push('/search')} />
    <AppText color="textSecondary">{t(experience === 'simple' ? 'beginner:simpleHint' : 'beginner:advancedHint')}</AppText>
    {menuGroupsFor(experience).map(group => <View key={group.key} style={{ gap: spacing.sm }}>
      <AppText variant="overline" accessibilityRole="header" color="textSecondary">{t(group.labelKey)}</AppText>
      <ListGroup>{group.items.map(item => <ListRow key={item.key} title={t(item.labelKey)} icon={item.icon} chevron onPress={() => router.push(item.href)} />)}</ListGroup>
    </View>)}
    <AppButton label={t('beginner:experience')} variant="secondary" onPress={() => router.push('/settings/appearance')} />
  </ScreenContainer>;
}
