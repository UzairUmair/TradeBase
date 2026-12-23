import { router } from 'expo-router';
import { Bell, ChevronsUpDown, Menu, UserRound } from 'lucide-react-native';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppText, IconButton, PressableScale, SyncStatusIndicator } from '@/components/ui';
import { useData } from '@/hooks/useData';
import { useResponsive } from '@/hooks/useResponsive';
import { useUIStore } from '@/stores/uiStore';
import { colors, sizes, spacing } from '@/theme';

export function DashboardHeader() {
  const { t } = useTranslation('common');
  const { top } = useSafeAreaInsets();
  const { gutter } = useResponsive();
  const openDrawer = useUIStore(s => s.openDrawer);
  const unread = useData().notifications.some(n => !n.read);
  return (
    <View style={[styles.header, { paddingTop: top, paddingHorizontal: Math.max(spacing.sm, gutter - spacing.md) }]}>
      <View style={styles.toolbar}>
        <IconButton icon={Menu} size={44} label={t('actions.menu')} onPress={openDrawer} />
        <AppText variant="h3" style={styles.title}>{t('appName')}</AppText>
        <SyncStatusIndicator />
        <IconButton icon={Bell} size={44} label={t('actions.openNotifications')} dot={unread} onPress={() => router.push('/notifications')} />
        <IconButton icon={UserRound} size={44} label={t('actions.openProfile')} onPress={() => router.push('/settings/profile')} />
      </View>
    </View>
  );
}

// Keep the full name in scrolling content so long names never crowd the pinned controls.
export function DashboardBusiness({ name }: { name: string }) {
  const { t } = useTranslation('common');
  return (
    <PressableScale style={styles.business} onPress={() => router.push('/businesses')}
      accessibilityLabel={`${t('actions.switchBusiness')}: ${name}`}>
      <AppText variant="h2" style={styles.title}>{name}</AppText>
      <ChevronsUpDown color={colors.textSecondary} size={20} />
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  header: { backgroundColor: colors.background, borderBottomWidth: 1, borderBottomColor: colors.divider },
  toolbar: { minHeight: sizes.header, flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  title: { flex: 1, minWidth: 0 },
  business: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
});
