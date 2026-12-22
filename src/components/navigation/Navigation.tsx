import { router, usePathname, type Tabs } from 'expo-router';
import type { LucideIcon } from 'lucide-react-native';
import { Boxes, ChartNoAxesCombined, House, LayoutGrid, Plus, X } from 'lucide-react-native';
import { useEffect, useMemo, useState, type ComponentProps } from 'react';
import { useTranslation } from 'react-i18next';
import { Modal, PanResponder, Pressable, ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';
import Animated, { useAnimatedStyle, useReducedMotion, useSharedValue, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Reveal } from '@/components/brand/BrandMotion';
import { Logo, LogoMark } from '@/components/brand/Logo';
import { AppText } from '@/components/ui/AppText';
import { BusinessSwitcher } from '@/components/ui/Layout';
import { BottomSheet } from '@/components/ui/Overlays';
import { IconButton, PressableScale } from '@/components/ui/Pressables';
import { IconTile } from '@/components/ui/Surfaces';
import { useIsRTL } from '@/stores/appStore';
import { useExperienceStore } from '@/stores/experienceStore';
import { useUIStore } from '@/stores/uiStore';
import { colors, motion, radius, shadows, sizes, spacing } from '@/theme';
import { haptics } from '@/utils/haptics';

import { CREATE_ACTIONS, DASHBOARD_ITEM, menuGroupsFor, type MenuItem } from './menu';

type TabBarProps = Parameters<NonNullable<ComponentProps<typeof Tabs>['tabBar']>>[0];

const TAB_META: Record<string, { icon: LucideIcon; labelKey: string }> = {
  index: { icon: House, labelKey: 'tabs.home' },
  sales: { icon: ChartNoAxesCombined, labelKey: 'tabs.sales' },
  inventory: { icon: Boxes, labelKey: 'tabs.inventory' },
  more: { icon: LayoutGrid, labelKey: 'tabs.more' },
};

/**
 * Primary navigation: Home · Sales · Create · Inventory · More.
 * Renders as a bottom bar on phones and as a side rail on tablets. The centre
 * Create action opens the quick-action sheet instead of a route.
 */
export function BottomNavigation({ state, emitter, navigateToTab, rail }: TabBarProps & { rail?: boolean }) {
  const { t } = useTranslation('nav');
  const insets = useSafeAreaInsets();
  const openCreate = useUIStore((s) => s.openCreateSheet);

  const tabs = state.routes.map((route, index) => {
    const meta = TAB_META[route.name];
    if (!meta) return null;
    const focused = state.index === index;
    const Icon = meta.icon;
    return (
      <PressableScale
        key={route.key}
        pressedScale={0.94}
        accessibilityRole="tab"
        accessibilityState={{ selected: focused }}
        accessibilityLabel={t(meta.labelKey)}
        onPress={() => {
          const event = emitter.emit({ type: 'tabPress', target: route.key, canPreventDefault: true });
          if (!focused && !event.defaultPrevented) {
            haptics.select();
            navigateToTab(route.key);
          }
        }}
        style={rail ? styles.railItem : styles.tab}>
        <Reveal key={String(focused)} duration={220} scale={0.86} y={0} style={[styles.tabIcon, focused && styles.tabIconOn]}>
          <Icon size={21} color={focused ? colors.primaryDeep : colors.textMuted} strokeWidth={focused ? 2.3 : 2} />
        </Reveal>
        <AppText variant="caption" weight={focused ? 'semibold' : 'medium'} color={focused ? 'primaryDeep' : 'textMuted'} numberOfLines={1} align="center">
          {t(meta.labelKey)}
        </AppText>
      </PressableScale>
    );
  });

  const create = (
    <PressableScale
      key="create"
      haptic="light"
      pressedScale={0.92}
      onPress={openCreate}
      accessibilityLabel={t('create.title')}
      style={rail ? styles.railItem : styles.tab}>
      <View style={[styles.create, shadows.sm]}>
        <Plus size={24} color={colors.onPrimary} strokeWidth={2.4} />
      </View>
        <AppText variant="caption" weight="medium" color="textMuted" align="center">
          {t('tabs.create')}
        </AppText>
    </PressableScale>
  );

  if (rail) {
    return (
      <View accessibilityRole="tablist" style={[styles.rail, { paddingTop: insets.top + spacing.lg, paddingBottom: insets.bottom + spacing.lg }]}>
        <LogoMark size={30} />
        <View style={{ gap: spacing.sm, marginTop: spacing['2xl'] }}>
          {create}
          {tabs}
        </View>
      </View>
    );
  }
  // Insert the create action in the middle of the four routes.
  const items = [...tabs.slice(0, 2), create, ...tabs.slice(2)];
  return (
    <View accessibilityRole="tablist" style={[styles.bar, { paddingBottom: Math.max(insets.bottom, spacing.sm) }]}>
      {items}
    </View>
  );
}

/** Quick-action sheet behind the Create button. Mounted once at the root. */
export function CreateSheet() {
  const { t } = useTranslation('nav');
  const open = useUIStore((s) => s.createSheetOpen);
  const close = useUIStore((s) => s.closeCreateSheet);
  const experience = useExperienceStore(s => s.experience);
  const groups = ['sell', 'money', 'records'] as const;
  return (
    <BottomSheet visible={open} onClose={close} title={t('create.title')} subtitle={t('create.subtitle')}>
      <View style={{ gap: spacing.lg }}>
        {groups.map((g) => (
          <View key={g} style={{ gap: spacing.sm }}>
            <AppText variant="overline" color="textMuted">
              {t(`create.groups.${g}`)}
            </AppText>
            <View style={styles.actionGrid}>
              {CREATE_ACTIONS.filter((a) => a.group === g && (experience === 'advanced' || !['newQuotation', 'paySupplier'].includes(a.key))).map((a) => (
                <PressableScale
                  key={a.key}
                  haptic="select"
                  accessibilityLabel={t(a.labelKey)}
                  onPress={() => {
                    close();
                    router.push(a.href);
                  }}
                  style={styles.action}>
                  <IconTile icon={a.icon} size={40} tone={g === 'sell' ? 'brand' : 'neutral'} />
                  <AppText variant="label" align="center" numberOfLines={2}>
                    {t(a.labelKey)}
                  </AppText>
                </PressableScale>
              ))}
            </View>
          </View>
        ))}
      </View>
    </BottomSheet>
  );
}

const isActive = (pathname: string, item: MenuItem): boolean => {
  const target = typeof item.href === 'string' ? item.href : item.href.pathname;
  if (target === '/(tabs)') return pathname === '/';
  return pathname === target || pathname.startsWith(`${target}/`);
};

/**
 * Side drawer listing every destination, grouped. Slides from the leading
 * edge; closes on scrim tap, swipe toward the edge, or Android Back.
 */
export function DrawerNavigation() {
  const { t } = useTranslation('nav');
  const experience = useExperienceStore(s => s.experience);
  const open = useUIStore((s) => s.drawerOpen);
  const close = useUIStore((s) => s.closeDrawer);
  const pathname = usePathname();
  const insets = useSafeAreaInsets();
  const { width: screen } = useWindowDimensions();
  const isRTL = useIsRTL();
  const reduced = useReducedMotion();
  const width = Math.min(336, screen * 0.86);
  const dir = isRTL ? 1 : -1;
  const progress = useSharedValue(0);
  const drag = useSharedValue(0);
  const mounted = useMountedWhile(open);

  useEffect(() => {
    drag.set(0);
    progress.set(withTiming(open ? 1 : 0, { duration: reduced ? 0 : open ? motion.screen : 200, easing: motion.easing }));
  }, [open, progress, drag, reduced]);

  const pan = useMemo(
    () => PanResponder.create({
      onMoveShouldSetPanResponder: (_, g) => Math.abs(g.dx) > 8 && Math.abs(g.dx) > Math.abs(g.dy) && g.dx * dir > 0,
      onPanResponderMove: (_, g) => {
        drag.set(g.dx * dir > 0 ? g.dx : 0);
      },
      onPanResponderRelease: (_, g) => {
        if (Math.abs(g.dx) > 80 || Math.abs(g.vx) > 0.8) close();
        else drag.set(withTiming(0, { duration: motion.fast }));
      },
    }),
    [close, dir, drag],
  );

  const scrim = useAnimatedStyle(() => ({ opacity: progress.value }));
  const panel = useAnimatedStyle(() => ({ transform: [{ translateX: (1 - progress.value) * width * dir + drag.value }] }));

  if (!mounted) return null;
  const go = (item: MenuItem) => {
    haptics.select();
    close();
    router.push(item.href);
  };
  const renderItem = (item: MenuItem) => {
    const active = isActive(pathname, item);
    const Icon = item.icon;
    return (
      <PressableScale
        key={item.key}
        pressedScale={0.99}
        onPress={() => go(item)}
        accessibilityRole="menuitem"
        accessibilityState={{ selected: active }}
        style={[styles.drawerItem, active && styles.drawerItemOn]}>
        <Icon size={19} color={active ? colors.primaryDeep : colors.textSecondary} strokeWidth={active ? 2.3 : 2} />
        <AppText variant="bodyMedium" weight={active ? 'semibold' : 'medium'} color={active ? 'primaryDeep' : 'textPrimary'} numberOfLines={1} style={{ flex: 1 }}>
          {t(item.labelKey)}
        </AppText>
      </PressableScale>
    );
  };

  return (
    <Modal visible transparent animationType="none" statusBarTranslucent onRequestClose={close}>
      <View style={{ flex: 1, flexDirection: isRTL ? 'row-reverse' : 'row', direction: 'ltr' }}>
        <Animated.View style={[StyleSheet.absoluteFill, { backgroundColor: colors.overlay }, scrim]}>
          <Pressable style={{ flex: 1 }} onPress={close} accessibilityLabel={t('common:actions.close')} />
        </Animated.View>
        <Animated.View
          {...pan.panHandlers}
          accessibilityViewIsModal
          style={[styles.drawer, shadows.lg, { width, paddingTop: insets.top + spacing.md, direction: isRTL ? 'rtl' : 'ltr' }, panel]}>
          <View style={styles.drawerHead}>
            <Logo size={24} />
            <IconButton icon={X} label={t('common:actions.close')} onPress={close} size={40} />
          </View>
          <View style={{ paddingHorizontal: spacing.lg, paddingBottom: spacing.md }}>
            <BusinessSwitcher variant="card" />
          </View>
          <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: spacing.md, paddingBottom: insets.bottom + spacing['2xl'] }}>
            {renderItem(DASHBOARD_ITEM)}
            {menuGroupsFor(experience).map((group) => (
              <View key={group.key} accessibilityRole="menu" style={{ marginTop: spacing.lg }}>
                <AppText variant="overline" color="textMuted" style={{ paddingHorizontal: spacing.md, marginBottom: spacing.xs }}>
                  {t(group.labelKey)}
                </AppText>
                {group.items.map(renderItem)}
              </View>
            ))}
          </ScrollView>
        </Animated.View>
      </View>
    </Modal>
  );
}

function useMountedWhile(open: boolean) {
  const [mounted, setMounted] = useState(open);
  const [previous, setPrevious] = useState(open);
  if (open !== previous) {
    setPrevious(open);
    if (open) setMounted(true);
  }
  useEffect(() => {
    if (open) return;
    const timer = setTimeout(() => setMounted(false), 220);
    return () => clearTimeout(timer);
  }, [open]);
  return mounted || open;
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    paddingTop: spacing.sm,
    paddingHorizontal: spacing.sm,
    backgroundColor: colors.surface,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  tab: { flex: 1, alignItems: 'center', gap: 2, minHeight: sizes.touch, justifyContent: 'center' },
  tabIcon: { width: 52, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
  tabIconOn: { backgroundColor: colors.mint },
  create: {
    width: 50,
    height: 50,
    borderRadius: radius.lg,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rail: {
    width: 88,
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderRightWidth: 1,
    borderRightColor: colors.border,
  },
  railItem: { width: 76, alignItems: 'center', gap: 4, paddingVertical: spacing.sm },
  actionGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  action: {
    flex: 1,
    flexBasis: '28%',
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.lg,
    paddingHorizontal: spacing.xs,
    minHeight: 104,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  drawer: { height: '100%', backgroundColor: colors.surface },
  drawerHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingStart: spacing.xl,
    paddingEnd: spacing.md,
    paddingBottom: spacing.md,
  },
  drawerItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    minHeight: sizes.touch,
    paddingHorizontal: spacing.md,
    borderRadius: radius.md,
  },
  drawerItemOn: { backgroundColor: colors.mintSoft },
});
