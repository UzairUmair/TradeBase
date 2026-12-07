import { router } from 'expo-router';
import type { LucideIcon } from 'lucide-react-native';
import {
  ArrowLeft,
  Bell,
  CalendarRange,
  Check,
  ChevronDown,
  ChevronsUpDown,
  CircleCheck,
  CloudAlert,
  CloudOff,
  HardDriveDownload,
  Menu,
  Plus,
  RefreshCw,
  Search,
  TriangleAlert,
  UploadCloud,
} from 'lucide-react-native';
import { useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  KeyboardAvoidingView,
  Platform,
  RefreshControl,
  ScrollView,
  StyleSheet,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import Animated, {
  FadeIn,
  FadeOut,
  cancelAnimation,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Logo, LogoMark } from '@/components/brand/Logo';
import { useBusiness, useBusinesses, useData, useDataActions } from '@/hooks/useData';
import { useResponsive } from '@/hooks/useResponsive';
import { periodRange } from '@/mock';
import { useAppStore, useIsRTL } from '@/stores/appStore';
import { toast, useUIStore } from '@/stores/uiStore';
import { colors, radius, sizes, spacing, type ColorToken } from '@/theme';
import type { DateRange, PeriodKey, SyncState } from '@/types';
import { formatDateRange } from '@/utils/format';
import { todayLocal } from '@/utils/localDate';
import { haptics } from '@/utils/haptics';

import { AppText } from './AppText';
import { DateField } from './Inputs';
import { BottomSheet } from './Overlays';
import { AppButton, IconButton, PressableScale } from './Pressables';
import { Avatar } from './Surfaces';

const SYNC: Record<SyncState, { icon: LucideIcon; fg: ColorToken; bg: string; short: string; long: string }> = {
  local: { icon: HardDriveDownload, fg: 'textSecondary', bg: colors.surfaceAlt, short: 'sync.localShort', long: 'sync.local' },
  synced: { icon: CircleCheck, fg: 'success', bg: colors.successBg, short: 'sync.syncedShort', long: 'sync.synced' },
  saving: { icon: HardDriveDownload, fg: 'textSecondary', bg: colors.surfaceAlt, short: 'sync.savingShort', long: 'sync.saving' },
  offline: { icon: CloudOff, fg: 'warning', bg: colors.warningBg, short: 'sync.offlineShort', long: 'sync.offline' },
  pending: { icon: UploadCloud, fg: 'warning', bg: colors.warningBg, short: 'sync.pendingShort', long: 'sync.pending' },
  syncing: { icon: RefreshCw, fg: 'info', bg: colors.infoBg, short: 'sync.syncingShort', long: 'sync.syncing' },
  failed: { icon: CloudAlert, fg: 'danger', bg: colors.dangerBg, short: 'sync.failedShort', long: 'sync.failed' },
  conflicts: { icon: TriangleAlert, fg: 'warning', bg: colors.warningBg, short: 'sync.conflictsShort', long: 'sync.conflicts' },
};

/** Number of records waiting in the simulated sync queue for the current state. */
export function usePendingCount(): number {
  const state = useAppStore((s) => s.syncState);
  const queue = useData().syncQueue.length;
  return state === 'offline' || state === 'pending' || state === 'failed' || state === 'syncing' ? queue : 0;
}

export function syncMeta(state: SyncState) {
  return SYNC[state];
}

/** Compact header indicator of the simulated sync state; opens Backup & sync. */
export function SyncStatusIndicator({ showLabel = false, onPress }: { showLabel?: boolean; onPress?: () => void }) {
  const { t } = useTranslation();
  const state = useAppStore((s) => s.syncState);
  const pending = usePendingCount();
  const reduced = useReducedMotion();
  const meta = SYNC[state];
  const Icon = meta.icon;
  const spin = useSharedValue(0);
  useEffect(() => {
    if (state === 'syncing' && !reduced) {
      spin.value = 0;
      spin.value = withRepeat(withTiming(1, { duration: 1100 }), -1, false);
    } else {
      cancelAnimation(spin);
      spin.value = 0;
    }
  }, [state, reduced, spin]);
  const rotate = useAnimatedStyle(() => ({ transform: [{ rotate: `${spin.value * 360}deg` }] }));
  const label = t(meta.short, { count: pending });
  return (
    <PressableScale
      onPress={onPress ?? (() => router.push('/backup'))}
      hitSlop={8}
      accessibilityLabel={`${t('sync.statusLabel')}: ${t(meta.long)}`}
      style={[styles.sync, { backgroundColor: meta.bg }, !showLabel && styles.syncIconOnly]}>
      <Animated.View style={rotate}>
        <Icon size={16} color={colors[meta.fg]} strokeWidth={2.2} />
      </Animated.View>
      {showLabel ? (
        <AppText variant="captionMedium" weight="semibold" color={meta.fg} numberOfLines={1}>
          {label}
        </AppText>
      ) : pending > 0 ? (
        <AppText variant="captionMedium" weight="semibold" tabular color={meta.fg}>
          {pending}
        </AppText>
      ) : null}
    </PressableScale>
  );
}

/** Calm amber strip shown under the header while offline, pending or failed. */
export function OfflineBanner() {
  const { t } = useTranslation();
  const state = useAppStore((s) => s.syncState);
  const pending = usePendingCount();
  if (state !== 'offline' && state !== 'failed' && state !== 'pending') return null;
  const failed = state === 'failed';
  const Icon = failed ? CloudAlert : state === 'offline' ? CloudOff : UploadCloud;
  const text =
    state === 'offline' ? t('sync.offlineBanner') : failed ? t('sync.failedBanner') : t('sync.pendingBanner', { count: pending });
  return (
    <Animated.View entering={FadeIn.duration(200)} exiting={FadeOut.duration(160)}>
      <PressableScale
        pressedScale={1}
        onPress={() => router.push('/backup')}
        accessibilityRole="alert"
        accessibilityLabel={text}
        style={[styles.offline, failed && { backgroundColor: colors.dangerBg, borderBottomColor: colors.dangerBorder }]}>
        <Icon size={16} color={failed ? colors.danger : colors.warning} strokeWidth={2.2} />
        <AppText variant="label" color="textPrimary" style={{ flex: 1 }}>
          {text}
        </AppText>
        {pending > 0 && state === 'offline' ? (
          <AppText variant="captionMedium" weight="semibold" tabular color="warning">
            {t('sync.pendingShort', { count: pending })}
          </AppText>
        ) : null}
      </PressableScale>
    </Animated.View>
  );
}

/** Active local business chip; opens the switcher sheet. */
export function BusinessSwitcher({ variant = 'chip' }: { variant?: 'chip' | 'card' | 'inverse' }) {
  const { t } = useTranslation();
  const business = useBusiness();
  const businesses = useBusinesses();
  const { switchBusiness } = useDataActions();
  const [open, setOpen] = useState(false);
  const inverse = variant === 'inverse';
  return (
    <>
      <PressableScale
        onPress={() => setOpen(true)}
        pressedScale={0.98}
        accessibilityLabel={`${t('actions.switchBusiness')}: ${business.name}`}
        style={[styles.switcher, variant === 'card' && styles.switcherCard, inverse && styles.switcherInverse]}>
        <Avatar name={business.name} shape="square" size={variant === 'card' ? 40 : 28} brand />
        <View style={{ flexShrink: 1 }}>
          <AppText variant={variant === 'card' ? 'title' : 'labelStrong'} color={inverse ? 'onPrimary' : 'textPrimary'} numberOfLines={1}>
            {business.name}
          </AppText>
          {variant === 'card' && (business.city || business.ownerName) ? (
            <AppText variant="caption" color="textMuted" numberOfLines={1}>
              {[business.city, business.ownerName].filter(Boolean).join(' · ')}
            </AppText>
          ) : null}
        </View>
        <ChevronsUpDown size={16} color={inverse ? colors.onPrimaryMuted : colors.textMuted} strokeWidth={2} style={variant === 'card' ? { marginStart: 'auto' } : undefined} />
      </PressableScale>
      <BottomSheet
        visible={open}
        onClose={() => setOpen(false)}
        title={t('nav:switcher.title')}
        subtitle={t('nav:switcher.subtitle')}
        flush
        footer={
          <AppButton
            label={t('nav:switcher.add')}
            icon={Plus}
            variant="secondary"
            block
            onPress={() => {
              setOpen(false);
              router.push('/settings/add-business');
            }}
          />
        }>
        {businesses.map((b) => {
          const active = b.id === business.id;
          return (
            <PressableScale
              key={b.id}
              pressedScale={0.99}
              accessibilityState={{ selected: active }}
              onPress={() => {
                setOpen(false);
                if (active) return;
                haptics.select();
                switchBusiness(b.id).then(() => toast.success(t('nav:switcher.switched', { name: b.name }))).catch(() => toast.error('Could not switch business.'));
              }}
              style={[styles.businessRow, active && { backgroundColor: colors.mintSoft }]}>
              <Avatar name={b.name} shape="square" size={44} brand={active} />
              <View style={{ flex: 1 }}>
                <AppText variant="title" numberOfLines={1}>
                  {b.name}
                </AppText>
                {b.city || b.ownerName ? <AppText variant="caption" color="textMuted" numberOfLines={1}>
                  {[b.city, b.ownerName].filter(Boolean).join(' · ')}
                </AppText> : null}
              </View>
              {active ? <Check size={18} color={colors.primary} strokeWidth={2.6} /> : null}
            </PressableScale>
          );
        })}
      </BottomSheet>
    </>
  );
}

export interface AppHeaderProps {
  title?: string;
  subtitle?: string;
  /**
   * `root`: menu, logo, sync, notifications, profile — for tab screens.
   * `stack`: back button and title — for pushed screens.
   */
  variant?: 'root' | 'stack';
  /** Trailing actions (IconButtons). */
  right?: ReactNode;
  onBack?: () => void;
  /** Hide the back button on a stack header (e.g. success screens). */
  hideBack?: boolean;
  /** Show the sync indicator on a stack header. */
  showSync?: boolean;
  /** Draw on deep emerald (splash-adjacent / hero screens). */
  transparent?: boolean;
}

export function goBack(fallback: Parameters<typeof router.replace>[0] = '/(tabs)') {
  if (router.canGoBack()) router.back();
  else router.replace(fallback);
}

export function AppHeader({ title, subtitle, variant = 'stack', right, onBack, hideBack, showSync, transparent }: AppHeaderProps) {
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const isRTL = useIsRTL();
  const { gutter, isCompact } = useResponsive();
  const openDrawer = useUIStore((s) => s.openDrawer);
  const business = useBusiness();
  const unread = useData().notifications.some((n) => !n.read);
  const pad = Math.max(spacing.sm, gutter - spacing.md);
  return (
    <View
      style={[
        styles.header,
        { paddingTop: insets.top, paddingHorizontal: pad },
        transparent && { backgroundColor: 'transparent', borderBottomWidth: 0 },
      ]}>
      <View style={styles.headerBar}>
        {variant === 'root' ? (
          <>
            <IconButton icon={Menu} label={t('actions.menu')} onPress={openDrawer} />
            {title ? (
              <AppText variant="h3" numberOfLines={1} style={{ flex: 1 }} accessibilityRole="header">
                {title}
              </AppText>
            ) : (
              <View style={{ flex: 1, minWidth: 0, alignItems: 'flex-start' }}>
                {isCompact ? <LogoMark size={24} /> : <Logo size={24} />}
              </View>
            )}
            {right}
            <SyncStatusIndicator />
            <IconButton icon={Search} label={t('actions.openSearch')} onPress={() => router.push('/search')} />
            <IconButton icon={Bell} label={t('actions.openNotifications')} dot={unread} onPress={() => router.push('/notifications')} />
            <PressableScale
              onPress={() => router.push('/settings/profile')}
              accessibilityLabel={t('actions.openProfile')}
              hitSlop={6}
              style={{ marginStart: spacing.xs, marginEnd: spacing.sm }}>
              <Avatar name={business.ownerName || business.name} size={32} brand />
            </PressableScale>
          </>
        ) : (
          <>
            {hideBack ? (
              <View style={{ width: spacing.md }} />
            ) : (
              <IconButton
                icon={ArrowLeft}
                label={t('actions.back')}
                onPress={onBack ?? (() => goBack())}
                style={isRTL ? { transform: [{ scaleX: -1 }] } : undefined}
              />
            )}
            <View style={{ flex: 1, minWidth: 0 }}>
              <AppText variant="h3" numberOfLines={1} accessibilityRole="header">
                {title}
              </AppText>
              {subtitle ? (
                <AppText variant="caption" color="textMuted" numberOfLines={1}>
                  {subtitle}
                </AppText>
              ) : null}
            </View>
            {showSync ? <SyncStatusIndicator /> : null}
            {right}
          </>
        )}
      </View>
    </View>
  );
}

export interface ScreenContainerProps {
  header?: ReactNode;
  children?: ReactNode;
  /** Pinned action area (see `StickyFooter`). Sits above the keyboard and home indicator. */
  footer?: ReactNode;
  /** Set false when the child is a FlatList or manages its own scrolling. */
  scroll?: boolean;
  /** Apply screen gutters and vertical rhythm to the content. */
  padded?: boolean;
  /** Vertical gap between direct children. */
  gap?: keyof typeof spacing;
  /** Max content width on large screens: `content` 640dp (forms, detail), `wide` 1120dp (dashboards, grids), `full`. */
  width?: 'content' | 'wide' | 'full';
  /** Inside the tab navigator the tab bar already covers the bottom inset. */
  inTabs?: boolean;
  refreshing?: boolean;
  onRefresh?: () => void;
  /** Hide the automatic offline banner (onboarding, document previews). */
  hideBanner?: boolean;
  background?: ColorToken;
  /** Floating element positioned over the content (FAB). */
  overlay?: ReactNode;
  contentStyle?: StyleProp<ViewStyle>;
}

/**
 * Standard screen frame: header, offline banner, keyboard-safe scroll area
 * with responsive gutters and max width, optional sticky footer.
 */
export function ScreenContainer({
  header,
  children,
  footer,
  scroll = true,
  padded = true,
  gap = 'lg',
  width = 'content',
  inTabs,
  refreshing,
  onRefresh,
  hideBanner,
  background = 'background',
  overlay,
  contentStyle,
}: ScreenContainerProps) {
  const insets = useSafeAreaInsets();
  const { gutter } = useResponsive();
  const maxWidth = width === 'content' ? sizes.maxContent : width === 'wide' ? sizes.maxContentWide : undefined;
  const bottom = footer || inTabs ? spacing.xl : Math.max(insets.bottom, spacing.lg) + spacing.lg;
  const inner: StyleProp<ViewStyle> = [
    { width: '100%', maxWidth, alignSelf: 'center', gap: spacing[gap] },
    padded && { paddingHorizontal: gutter, paddingTop: spacing.lg, paddingBottom: bottom },
    !scroll && { flex: 1 },
    contentStyle,
  ];
  return (
    <View style={{ flex: 1, backgroundColor: colors[background], paddingTop: header ? 0 : insets.top }}>
      {header}
      {hideBanner ? null : <OfflineBanner />}
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
        {scroll ? (
          <ScrollView
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
            showsVerticalScrollIndicator={false}
            refreshControl={
              onRefresh ? (
                <RefreshControl refreshing={!!refreshing} onRefresh={onRefresh} tintColor={colors.primary} colors={[colors.primary]} />
              ) : undefined
            }>
            <View style={inner}>{children}</View>
          </ScrollView>
        ) : (
          <View style={inner}>{children}</View>
        )}
        {footer}
      </KeyboardAvoidingView>
      {overlay}
    </View>
  );
}

/** Pinned bottom action area. Put a total on the left and the primary action on the right. */
export function StickyFooter({ children, summary, style }: { children: ReactNode; summary?: ReactNode; style?: StyleProp<ViewStyle> }) {
  const insets = useSafeAreaInsets();
  const { gutter } = useResponsive();
  return (
    <View style={[styles.footer, { paddingHorizontal: gutter, paddingBottom: Math.max(insets.bottom, spacing.md) }, style]}>
      <View style={styles.footerInner}>
        {summary ? <View style={{ flexShrink: 1, minWidth: 0 }}>{summary}</View> : null}
        <View style={{ flex: 1, flexDirection: 'row', gap: spacing.md, justifyContent: 'flex-end' }}>{children}</View>
      </View>
    </View>
  );
}

const PERIODS: PeriodKey[] = ['today', 'week', 'month', 'year', 'custom'];

/** Resolves the globally selected reporting period to concrete dates. */
export function usePeriod(): { period: PeriodKey; range: DateRange; label: string } {
  const { t } = useTranslation();
  const period = useAppStore((s) => s.period);
  const custom = useAppStore((s) => s.customRange);
  const range = period === 'custom' ? custom : periodRange(period, todayLocal());
  return { period, range, label: period === 'custom' ? formatDateRange(range.from, range.to) : t(`period.${period}`) };
}

/**
 * Period selector shared by the dashboard and reports. Uncontrolled: reads and
 * writes the app-wide period so every figure on screen moves together.
 */
export function DateRangePicker({ showRange = true, onDark }: { showRange?: boolean; onDark?: boolean }) {
  const { t } = useTranslation();
  const { period, range, label } = usePeriod();
  const setPeriod = useAppStore((s) => s.setPeriod);
  const setCustomRange = useAppStore((s) => s.setCustomRange);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(range);
  return (
    <View style={styles.periodRow}>
      <PressableScale
        onPress={() => {
          setDraft(range);
          setOpen(true);
        }}
        accessibilityLabel={`${t('period.selectPeriod')}: ${label}`}
        style={[styles.period, onDark && { backgroundColor: colors.onPrimarySubtle, borderColor: 'transparent' }]}>
        <CalendarRange size={16} color={onDark ? colors.onPrimary : colors.textSecondary} strokeWidth={2} />
        <AppText variant="labelStrong" color={onDark ? 'onPrimary' : 'textPrimary'} numberOfLines={1}>
          {period === 'custom' ? t('period.custom') : label}
        </AppText>
        <ChevronDown size={16} color={onDark ? colors.onPrimaryMuted : colors.textMuted} strokeWidth={2} />
      </PressableScale>
      {showRange ? (
        <AppText variant="label" weight="regular" tabular color={onDark ? 'onPrimaryMuted' : 'textMuted'} numberOfLines={1} style={{ flexShrink: 1 }}>
          {formatDateRange(range.from, range.to)}
        </AppText>
      ) : null}
      <BottomSheet visible={open} onClose={() => setOpen(false)} title={t('period.selectPeriod')} flush>
        {PERIODS.filter((p) => p !== 'custom').map((p) => {
          const r = periodRange(p, todayLocal());
          const active = p === period;
          return (
            <PressableScale
              key={p}
              pressedScale={0.99}
              accessibilityState={{ selected: active }}
              onPress={() => {
                haptics.select();
                setPeriod(p);
                setOpen(false);
              }}
              style={[styles.businessRow, { minHeight: 56 }, active && { backgroundColor: colors.mintSoft }]}>
              <View style={{ flex: 1 }}>
                <AppText variant="bodyMedium">{t(`period.${p}`)}</AppText>
                <AppText variant="caption" tabular color="textMuted">
                  {formatDateRange(r.from, r.to)}
                </AppText>
              </View>
              {active ? <Check size={18} color={colors.primary} strokeWidth={2.6} /> : null}
            </PressableScale>
          );
        })}
        <View style={styles.custom}>
          <AppText variant="overline" color="textMuted">
            {t('period.customRange')}
          </AppText>
          <View style={{ flexDirection: 'row', gap: spacing.md }}>
            <DateField label={t('fields.from')} value={draft.from} max={draft.to} onChange={(from) => setDraft((d) => ({ ...d, from }))} containerStyle={{ flex: 1 }} />
            <DateField label={t('fields.to')} value={draft.to} min={draft.from} max={todayLocal()} onChange={(to) => setDraft((d) => ({ ...d, to }))} containerStyle={{ flex: 1 }} />
          </View>
          <AppButton
            label={t('actions.apply')}
            variant={period === 'custom' ? 'primary' : 'tonal'}
            onPress={() => {
              setCustomRange(draft);
              setOpen(false);
            }}
          />
        </View>
      </BottomSheet>
    </View>
  );
}

const styles = StyleSheet.create({
  header: { backgroundColor: colors.background, borderBottomWidth: 1, borderBottomColor: colors.divider },
  headerBar: { height: sizes.header, flexDirection: 'row', alignItems: 'center', gap: 2 },
  sync: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    height: 30,
    paddingHorizontal: spacing.sm + 2,
    borderRadius: radius.pill,
    marginHorizontal: spacing.xs,
  },
  syncIconOnly: { minWidth: 30, justifyContent: 'center', paddingHorizontal: 7 },
  offline: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.sm + 2,
    backgroundColor: colors.warningBg,
    borderBottomWidth: 1,
    borderBottomColor: colors.warningBorder,
  },
  switcher: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: spacing.sm,
    paddingStart: 4,
    paddingEnd: spacing.md,
    height: 38,
    maxWidth: '100%',
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  switcherCard: { alignSelf: 'stretch', height: 64, paddingStart: spacing.md, gap: spacing.md, borderRadius: radius.lg },
  switcherInverse: { backgroundColor: colors.onPrimarySubtle, borderColor: 'transparent' },
  businessRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    minHeight: 68,
    paddingHorizontal: spacing.xl,
    paddingVertical: spacing.sm,
  },
  footer: {
    paddingTop: spacing.md,
    backgroundColor: colors.surface,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  footerInner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.lg,
    width: '100%',
    maxWidth: sizes.maxContent,
    alignSelf: 'center',
  },
  periodRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  period: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    height: 38,
    paddingHorizontal: spacing.md,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  custom: {
    gap: spacing.md,
    marginTop: spacing.sm,
    paddingHorizontal: spacing.xl,
    paddingTop: spacing.lg,
    borderTopWidth: 1,
    borderTopColor: colors.divider,
  },
});
