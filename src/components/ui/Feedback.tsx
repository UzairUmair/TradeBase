import type { LucideIcon } from 'lucide-react-native';
import {
  ArrowDownRight,
  ArrowRightLeft,
  ArrowUpRight,
  Ban,
  CircleCheck,
  CircleDashed,
  CircleX,
  Clock,
  CloudAlert,
  Minus,
  PencilLine,
  RefreshCw,
  Send,
  TimerOff,
  TriangleAlert,
  Undo2,
} from 'lucide-react-native';
import { useEffect, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View, type DimensionValue, type StyleProp, type ViewStyle } from 'react-native';
import Animated, {
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';

import { SpotIllustration } from '@/components/brand/Illustrations';
import { colors, motion, radius, spacing, type ColorToken } from '@/theme';
import { formatPercent } from '@/utils/format';

import { AppText } from './AppText';
import { AppButton } from './Pressables';

export type Tone = 'success' | 'warning' | 'danger' | 'info' | 'neutral' | 'brand';

const TONE: Record<Tone, { bg: string; fg: ColorToken }> = {
  success: { bg: colors.successBg, fg: 'success' },
  warning: { bg: colors.warningBg, fg: 'warning' },
  danger: { bg: colors.dangerBg, fg: 'danger' },
  info: { bg: colors.infoBg, fg: 'info' },
  neutral: { bg: colors.neutralBg, fg: 'textSecondary' },
  brand: { bg: colors.mintSoft, fg: 'primaryDeep' },
};

export type StatusKey =
  | 'draft' | 'unpaid' | 'partial' | 'paid' | 'overdue' | 'cancelled'
  | 'sent' | 'accepted' | 'rejected' | 'expired' | 'converted'
  | 'active' | 'inactive' | 'invited' | 'suspended'
  | 'completed' | 'reversed'
  | 'inStock' | 'lowStock' | 'outOfStock'
  | 'settled' | 'advance' | 'pending' | 'failed' | 'success' | 'conflicts';

/** Every status pairs a tone with its own glyph so it never relies on colour alone. */
export const STATUS_META: Record<StatusKey, { tone: Tone; icon: LucideIcon }> = {
  draft: { tone: 'neutral', icon: PencilLine },
  unpaid: { tone: 'warning', icon: Clock },
  partial: { tone: 'info', icon: CircleDashed },
  paid: { tone: 'success', icon: CircleCheck },
  overdue: { tone: 'danger', icon: TriangleAlert },
  cancelled: { tone: 'neutral', icon: Ban },
  sent: { tone: 'info', icon: Send },
  accepted: { tone: 'success', icon: CircleCheck },
  rejected: { tone: 'danger', icon: CircleX },
  expired: { tone: 'warning', icon: TimerOff },
  converted: { tone: 'brand', icon: ArrowRightLeft },
  active: { tone: 'success', icon: CircleCheck },
  inactive: { tone: 'neutral', icon: Minus },
  invited: { tone: 'info', icon: Send },
  suspended: { tone: 'danger', icon: Ban },
  completed: { tone: 'success', icon: CircleCheck },
  reversed: { tone: 'neutral', icon: Undo2 },
  inStock: { tone: 'success', icon: CircleCheck },
  lowStock: { tone: 'warning', icon: TriangleAlert },
  outOfStock: { tone: 'danger', icon: CircleX },
  settled: { tone: 'success', icon: CircleCheck },
  advance: { tone: 'info', icon: ArrowDownRight },
  pending: { tone: 'warning', icon: Clock },
  failed: { tone: 'danger', icon: CloudAlert },
  success: { tone: 'success', icon: CircleCheck },
  conflicts: { tone: 'warning', icon: RefreshCw },
};

export interface StatusBadgeProps {
  /** Known status: supplies tone, icon and translated label. */
  status?: StatusKey;
  /** Overrides for custom badges. */
  tone?: Tone;
  label?: string;
  icon?: LucideIcon | null;
  size?: 'sm' | 'md';
  style?: StyleProp<ViewStyle>;
}

export function StatusBadge({ status, tone, label, icon, size = 'sm', style }: StatusBadgeProps) {
  const { t } = useTranslation();
  const meta = status ? STATUS_META[status] : undefined;
  const tn = TONE[tone ?? meta?.tone ?? 'neutral'];
  const Icon = icon === null ? null : (icon ?? meta?.icon);
  const text = label ?? (status ? t(`status.${status}`) : '');
  return (
    <View
      accessibilityRole="text"
      accessibilityLabel={text}
      style={[styles.badge, size === 'md' && styles.badgeMd, { backgroundColor: tn.bg }, style]}>
      {Icon ? <Icon size={size === 'md' ? 14 : 12} color={colors[tn.fg]} strokeWidth={2.4} /> : null}
      <AppText variant={size === 'md' ? 'labelStrong' : 'captionMedium'} weight="semibold" color={tn.fg} numberOfLines={1}>
        {text}
      </AppText>
    </View>
  );
}

/** Period-over-period change. Arrow + sign carry direction; `invert` flips good/bad (e.g. expenses). */
export function TrendChip({
  value,
  invert,
  onDark,
  suffix,
}: {
  /** Percentage change; `null` when there is nothing to compare with. */
  value: number | null;
  invert?: boolean;
  onDark?: boolean;
  suffix?: string;
}) {
  if (value === null || !Number.isFinite(value)) {
    return (
      <AppText variant="captionMedium" color={onDark ? 'onPrimaryMuted' : 'textMuted'}>
        —
      </AppText>
    );
  }
  const up = value > 0;
  const flat = Math.abs(value) < 0.05;
  const good = flat ? null : up !== !!invert;
  const fg: ColorToken = onDark ? 'onPrimary' : good === null ? 'textSecondary' : good ? 'success' : 'danger';
  const Icon = flat ? Minus : up ? ArrowUpRight : ArrowDownRight;
  return (
    <View
      accessibilityLabel={`${up ? 'Up' : flat ? 'No change' : 'Down'} ${formatPercent(Math.abs(value))}${suffix ? ` ${suffix}` : ''}`}
      style={[styles.trend, onDark && { backgroundColor: colors.onPrimarySubtle, paddingHorizontal: spacing.sm, paddingVertical: 3 }]}>
      <Icon size={14} color={colors[fg]} strokeWidth={2.6} />
      <AppText variant="captionMedium" weight="semibold" tabular color={fg}>
        {formatPercent(Math.abs(value))}
      </AppText>
      {suffix ? (
        <AppText variant="caption" color={onDark ? 'onPrimaryMuted' : 'textMuted'}>
          {suffix}
        </AppText>
      ) : null}
    </View>
  );
}

export function ProgressBar({
  value,
  tone = 'brand',
  height = 6,
  trackColor,
  style,
}: {
  /** 0–1. */
  value: number;
  tone?: Tone;
  height?: number;
  trackColor?: string;
  style?: StyleProp<ViewStyle>;
}) {
  const pct = Math.max(0, Math.min(1, value));
  const fill = tone === 'brand' ? colors.primary : colors[TONE[tone].fg];
  return (
    <View
      accessibilityRole="progressbar"
      accessibilityValue={{ min: 0, max: 100, now: Math.round(pct * 100) }}
      style={[{ height, borderRadius: height / 2, backgroundColor: trackColor ?? colors.surfaceAlt, overflow: 'hidden' }, style]}>
      <View style={{ width: `${pct * 100}%` as DimensionValue, height, borderRadius: height / 2, backgroundColor: fill }} />
    </View>
  );
}

/** Paid vs remaining for an invoice, purchase or allocation. */
export function PaymentProgress({
  paid,
  total,
  paidLabel,
  remainingLabel,
  format,
  compact,
}: {
  paid: number;
  total: number;
  paidLabel: string;
  remainingLabel: string;
  format: (n: number) => string;
  /** Bar and a single caption line only. */
  compact?: boolean;
}) {
  const pct = total <= 0 ? 0 : Math.min(1, paid / total);
  const remaining = Math.max(0, total - paid);
  const tone: Tone = pct >= 1 ? 'success' : 'brand';
  if (compact) {
    return (
      <View style={{ gap: spacing.xs }}>
        <ProgressBar value={pct} tone={tone} height={4} />
        <AppText variant="caption" color="textMuted" tabular>
          {paidLabel} {format(paid)} · {Math.round(pct * 100)}%
        </AppText>
      </View>
    );
  }
  return (
    <View style={{ gap: spacing.sm }}>
      <View style={styles.progressLabels}>
        <View>
          <AppText variant="caption" color="textMuted">
            {paidLabel}
          </AppText>
          <AppText variant="amountSm" color="success">
            {format(paid)}
          </AppText>
        </View>
        <View style={{ alignItems: 'flex-end' }}>
          <AppText variant="caption" color="textMuted">
            {remainingLabel}
          </AppText>
          <AppText variant="amountSm" color={remaining > 0 ? 'textPrimary' : 'textMuted'}>
            {format(remaining)}
          </AppText>
        </View>
      </View>
      <ProgressBar value={pct} tone={tone} />
    </View>
  );
}

/** Quantity on hand with a worded status — quieter than a badge for dense catalog rows. */
export function StockIndicator({
  qty,
  threshold,
  unit,
  showLabel = true,
  align = 'left',
}: {
  qty: number;
  threshold: number;
  unit?: string;
  showLabel?: boolean;
  align?: 'left' | 'right';
}) {
  const { t } = useTranslation();
  const state: StatusKey = qty <= 0 ? 'outOfStock' : qty <= threshold ? 'lowStock' : 'inStock';
  const fg: ColorToken = state === 'outOfStock' ? 'danger' : state === 'lowStock' ? 'warning' : 'textSecondary';
  const Icon = STATUS_META[state].icon;
  return (
    <View
      accessibilityLabel={`${t(`status.${state}`)}, ${qty} ${unit ?? ''}`}
      style={[styles.stock, align === 'right' && { justifyContent: 'flex-end' }]}>
      {state !== 'inStock' ? <Icon size={13} color={colors[fg]} strokeWidth={2.4} /> : null}
      <AppText variant="captionMedium" tabular color={fg}>
        {state === 'outOfStock' && showLabel ? t('status.outOfStock') : `${qty}${unit ? ` ${unit}` : ''}`}
        {state === 'lowStock' && showLabel ? ` · ${t('status.lowStock')}` : ''}
      </AppText>
    </View>
  );
}

/** Pulsing placeholder block. */
export function Skeleton({
  width = '100%',
  height = 16,
  corner = radius.sm,
  style,
}: {
  width?: DimensionValue;
  height?: number;
  corner?: number;
  style?: StyleProp<ViewStyle>;
}) {
  const reduced = useReducedMotion();
  const o = useSharedValue(1);
  useEffect(() => {
    if (!reduced) o.value = withRepeat(withTiming(0.45, { duration: 760, easing: motion.easing }), -1, true);
  }, [o, reduced]);
  const animated = useAnimatedStyle(() => ({ opacity: o.value }));
  return <Animated.View style={[{ width, height, borderRadius: corner, backgroundColor: colors.border }, animated, style]} />;
}

export type SkeletonLayout = 'list' | 'cards' | 'detail' | 'dashboard' | 'form';

/** Whole-screen loading placeholder shaped like the content that replaces it. */
export function LoadingSkeleton({ layout = 'list', rows = 6 }: { layout?: SkeletonLayout; rows?: number }) {
  const { t } = useTranslation();
  const row = (i: number) => (
    <View key={i} style={styles.skelRow}>
      <Skeleton width={40} height={40} corner={12} />
      <View style={{ flex: 1, gap: spacing.sm }}>
        <Skeleton width="62%" height={14} />
        <Skeleton width="38%" height={11} />
      </View>
      <Skeleton width={72} height={14} />
    </View>
  );
  return (
    <View accessibilityRole="progressbar" accessibilityLabel={t('states.loading')} style={{ gap: spacing.lg }}>
      {layout === 'dashboard' && (
        <>
          <Skeleton height={148} corner={radius.xl} />
          <View style={{ flexDirection: 'row', gap: spacing.md }}>
            <Skeleton height={88} corner={radius.lg} style={{ flex: 1 }} />
            <Skeleton height={88} corner={radius.lg} style={{ flex: 1 }} />
          </View>
          <Skeleton height={220} corner={radius.lg} />
        </>
      )}
      {layout === 'detail' && (
        <>
          <Skeleton height={120} corner={radius.lg} />
          <View style={{ flexDirection: 'row', gap: spacing.md }}>
            <Skeleton height={72} corner={radius.lg} style={{ flex: 1 }} />
            <Skeleton height={72} corner={radius.lg} style={{ flex: 1 }} />
            <Skeleton height={72} corner={radius.lg} style={{ flex: 1 }} />
          </View>
        </>
      )}
      {layout === 'cards' && (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md }}>
          {Array.from({ length: rows }, (_, i) => (
            <Skeleton key={i} height={150} corner={radius.lg} style={{ width: '47%' }} />
          ))}
        </View>
      )}
      {layout === 'form' &&
        Array.from({ length: rows }, (_, i) => (
          <View key={i} style={{ gap: spacing.sm }}>
            <Skeleton width="30%" height={11} />
            <Skeleton height={50} corner={radius.md} />
          </View>
        ))}
      {(layout === 'list' || layout === 'detail' || layout === 'dashboard') && (
        <View style={styles.skelList}>{Array.from({ length: layout === 'list' ? rows : 3 }, (_, i) => row(i))}</View>
      )}
    </View>
  );
}

type SpotKind = Parameters<typeof SpotIllustration>[0]['kind'];

export interface EmptyStateProps {
  title?: string;
  message?: string;
  illustration?: SpotKind;
  actionLabel?: string;
  onAction?: () => void;
  secondaryLabel?: string;
  onSecondary?: () => void;
  /** Tighter variant for use inside cards. */
  compact?: boolean;
  children?: ReactNode;
  style?: StyleProp<ViewStyle>;
}

export function EmptyState({
  title,
  message,
  illustration = 'generic',
  actionLabel,
  onAction,
  secondaryLabel,
  onSecondary,
  compact,
  children,
  style,
}: EmptyStateProps) {
  const { t } = useTranslation();
  return (
    <View style={[styles.empty, compact && { paddingVertical: spacing.xl }, style]}>
      <SpotIllustration kind={illustration} size={compact ? 64 : 96} />
      <View style={{ gap: spacing.xs, alignItems: 'center' }}>
        <AppText variant={compact ? 'title' : 'h3'} align="center">
          {title ?? t('states.emptyTitle')}
        </AppText>
        <AppText variant="body" color="textSecondary" align="center" style={{ maxWidth: 300 }}>
          {message ?? t('states.emptyBody')}
        </AppText>
      </View>
      {children}
      {actionLabel && onAction ? <AppButton label={actionLabel} onPress={onAction} size={compact ? 'sm' : 'md'} /> : null}
      {secondaryLabel && onSecondary ? (
        <AppButton label={secondaryLabel} onPress={onSecondary} variant="ghost" size="sm" />
      ) : null}
    </View>
  );
}

/** Search or filters returned nothing — distinct from "no records yet". */
export function NoResults({ query, onClear }: { query?: string; onClear?: () => void }) {
  const { t } = useTranslation();
  return (
    <EmptyState
      illustration="search"
      title={query ? `${t('states.noResultsTitle')} — “${query}”` : t('states.noResultsTitle')}
      message={t('states.noResultsBody')}
      secondaryLabel={onClear ? t('actions.clearAll') : undefined}
      onSecondary={onClear}
    />
  );
}

export function ErrorState({
  title,
  message,
  onRetry,
  compact,
  style,
}: {
  title?: string;
  message?: string;
  onRetry?: () => void;
  compact?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const { t } = useTranslation();
  return (
    <EmptyState
      illustration="error"
      compact={compact}
      title={title ?? t('states.errorTitle')}
      message={message ?? t('states.errorBody')}
      actionLabel={onRetry ? t('actions.retry') : undefined}
      onAction={onRetry}
      style={style}
    />
  );
}

/** Small marker for controls whose effect is simulated in this phase. */
export function SimulatedTag({ label, style }: { label?: string; style?: StyleProp<ViewStyle> }) {
  const { t } = useTranslation();
  return (
    <View style={[styles.simulated, style]}>
      <AppText variant="overline" color="textMuted">
        {label ?? t('simulated')}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 4,
    paddingHorizontal: spacing.sm,
    paddingVertical: 3,
    borderRadius: radius.xs,
  },
  badgeMd: { paddingHorizontal: spacing.md, paddingVertical: 5, borderRadius: radius.sm, gap: 6 },
  trend: { flexDirection: 'row', alignItems: 'center', gap: 2, borderRadius: radius.xs, alignSelf: 'flex-start' },
  progressLabels: { flexDirection: 'row', justifyContent: 'space-between' },
  stock: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  skelRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingVertical: spacing.md },
  skelList: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: spacing.lg,
  },
  empty: { alignItems: 'center', justifyContent: 'center', gap: spacing.lg, paddingVertical: spacing['4xl'], paddingHorizontal: spacing.xl },
  simulated: {
    alignSelf: 'flex-start',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: radius.xs,
    borderWidth: 1,
    borderColor: colors.border,
    borderStyle: 'dashed',
  },
});
