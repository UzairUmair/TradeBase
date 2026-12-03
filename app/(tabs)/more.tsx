import { router } from 'expo-router';
import { Palette, RotateCcw, Search } from 'lucide-react-native';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';

import { MENU_GROUPS } from '@/components/navigation';
import {
  AppHeader,
  AppText,
  BusinessSwitcher,
  ConfirmationDialog,
  IconTile,
  ListGroup,
  PressableScale,
  ScreenContainer,
  SettingsRow,
  SimulatedTag,
} from '@/components/ui';
import { useDataActions } from '@/hooks/useData';
import { useResponsive } from '@/hooks/useResponsive';
import { toast } from '@/stores/uiStore';
import { colors, radius, spacing } from '@/theme';

export default function MoreScreen() {
  const { t } = useTranslation('nav');
  const { isTablet, isCompact } = useResponsive();
  const { reset } = useDataActions();
  const [confirmReset, setConfirmReset] = useState(false);
  const columns = isTablet ? 4 : isCompact ? 2 : 3;

  return (
    <ScreenContainer inTabs width="wide" gap="xl" header={<AppHeader variant="root" title={t('more.title')} />}>
      <View style={{ gap: spacing.md }}>
        <BusinessSwitcher variant="card" />
        <PressableScale
          onPress={() => router.push('/search')}
          pressedScale={0.99}
          accessibilityRole="search"
          accessibilityLabel={t('more.searchPlaceholder')}
          style={styles.search}>
          <Search size={18} color={colors.textMuted} strokeWidth={2} />
          <AppText variant="body" color="textMuted">
            {t('more.searchPlaceholder')}
          </AppText>
        </PressableScale>
      </View>

      {MENU_GROUPS.map((group) => (
        <View key={group.key} style={{ gap: spacing.sm }}>
          <AppText variant="overline" color="textMuted" accessibilityRole="header" style={{ marginStart: spacing.xs }}>
            {t(group.labelKey)}
          </AppText>
          <View style={styles.grid}>
            {group.items.map((item) => (
              <PressableScale
                key={item.key}
                haptic="select"
                onPress={() => router.push(item.href)}
                accessibilityLabel={t(item.labelKey)}
                style={[styles.tile, { flexBasis: `${100 / columns - 2.4}%` }]}>
                <IconTile icon={item.icon} size={36} tone="brand" />
                <AppText variant="label" numberOfLines={2}>
                  {t(item.labelKey)}
                </AppText>
              </PressableScale>
            ))}
          </View>
        </View>
      ))}

      <View style={{ gap: spacing.sm }}>
        <View style={styles.demoHead}>
          <AppText variant="overline" color="textMuted">
            {t('common:demoMode')}
          </AppText>
          <SimulatedTag label={t('common:demo')} />
        </View>
        <ListGroup inset={64}>
          <SettingsRow icon={Palette} label={t('items.designSystem')} onPress={() => router.push('/design-system')} />
          <SettingsRow icon={RotateCcw} label={t('more.resetDemo')} description={t('common:demoNote')} onPress={() => setConfirmReset(true)} />
        </ListGroup>
      </View>

      <ConfirmationDialog
        visible={confirmReset}
        title={t('more.resetDemo')}
        message={t('more.resetDemoBody')}
        confirmLabel={t('common:actions.reset')}
        icon={RotateCcw}
        onCancel={() => setConfirmReset(false)}
        onConfirm={() => {
          reset();
          setConfirmReset(false);
          toast.success(t('more.resetDemoDone'));
        }}
      />
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    height: 48,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  tile: {
    flexGrow: 1,
    gap: spacing.md,
    minHeight: 96,
    padding: spacing.md,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  demoHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginHorizontal: spacing.xs },
});
