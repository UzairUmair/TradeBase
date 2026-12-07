import type { LucideIcon } from 'lucide-react-native';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';
import Svg, { Path } from 'react-native-svg';

import { brand } from '@/config/brand';
import { useBusiness } from '@/hooks/useData';
import { useAppStore } from '@/stores/appStore';
import { colors, radius, spacing, typography, type ColorToken, type TextVariant } from '@/theme';
import { formatCompact, formatNumber } from '@/utils/format';

import { AppText } from './AppText';
import { TrendChip } from './Feedback';
import { PressableScale } from './Pressables';
import { IconTile } from './Surfaces';

/** Eases a displayed number toward its target; snaps when motion is reduced. */
function useAnimatedNumber(target: number, enabled: boolean, duration = 480): number {
  const reduced = useReducedMotion();
  const [shown, setShown] = useState(target);
  const from = useRef(target);
  useEffect(() => {
    if (!enabled || reduced) {
      from.current = target;
      return;
    }
    const start = from.current;
    const t0 = Date.now();
    let raf = 0;
    const tick = () => {
      const p = Math.min(1, (Date.now() - t0) / duration);
      const eased = 1 - (1 - p) ** 3;
      const next = start + (target - start) * eased;
      from.current = next;
      setShown(next);
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, enabled, reduced, duration]);
  return !enabled || reduced ? target : shown;
}

export interface FinancialAmountProps {
  value: number;
  variant?: TextVariant;
  color?: ColorToken;
  /** Show the currency code. It is set smaller and lighter so the figure leads. */
  showCurrency?: boolean;
  /** 2.45M style. */
  compact?: boolean;
  /** `+` on positive values. */
  signed?: boolean;
  /** Colour by sign: negative → danger, positive → success (use for profit, net flows). */
  tone?: 'auto' | 'none';
  /** Count toward new values (hero figures only). */
  animate?: boolean;
  /** Respect the global privacy toggle. */
  maskable?: boolean;
  align?: 'left' | 'right' | 'center';
  numberOfLines?: number;
  style?: StyleProp<TextStyle>;
}

/**
 * The one way money is rendered: tabular figures, a de-emphasised currency
 * code, a true minus sign and privacy masking.
 */
export function FinancialAmount({
  value,
  variant = 'amountSm',
  color,
  showCurrency = true,
  compact,
  signed,
  tone = 'none',
  animate = false,
  maskable = true,
  align,
  numberOfLines = 1,
  style,
}: FinancialAmountProps) {
  const { t } = useTranslation();
  const currency = useBusiness().currency;
  const decimals = useAppStore((s) => s.decimals);
  const hidden = useAppStore((s) => s.hideAmounts) && maskable;
  const shown = useAnimatedNumber(value, animate);
  const display = animate ? Math.round(shown) : value;

  const resolved: ColorToken =
    color ?? (tone === 'auto' ? (value < 0 ? 'danger' : value > 0 ? 'success' : 'textPrimary') : 'textPrimary');
  const sign = display < 0 ? '−' : signed && display > 0 ? '+' : '';
  const body = compact ? formatCompact(Math.abs(display)) : formatNumber(Math.abs(display), decimals);
  const size = typography[variant].fontSize;
  const codeSize = size >= 24 ? Math.round(size * 0.52) : Math.max(11, Math.round(size * 0.78));

  return (
    <AppText
      variant={variant}
      tabular
      color={resolved}
      align={align}
      numberOfLines={numberOfLines}
      adjustsFontSizeToFit
      minimumFontScale={0.7}
      accessibilityLabel={hidden ? t('hidden') : `${sign}${currency} ${body}`}
      style={[{ writingDirection: 'ltr' }, style]}>
      {sign}
      {showCurrency ? (
        <AppText
          variant={variant}
          weight="medium"
          color={resolved}
          style={{ fontSize: codeSize, letterSpacing: 0.2, opacity: 0.72 }}>
          {currency}{' '}
        </AppText>
      ) : null}
      {hidden ? '••••••' : body}
    </AppText>
  );
}

export interface MetricCardProps {
  label: string;
  labelLines?: 1 | 2;
  value: number;
  /** Render as a plain count instead of money. */
  kind?: 'money' | 'count';
  /** Percentage change vs the previous period. */
  change?: number | null;
  /** Increase is bad (expenses, payables). */
  invertChange?: boolean;
  icon?: LucideIcon;
  iconTone?: 'brand' | 'neutral' | 'warning' | 'danger' | 'info';
  caption?: string;
  tone?: 'auto' | 'none';
  onPress?: () => void;
  compact?: boolean;
  style?: StyleProp<ViewStyle>;
}

/** Secondary metric tile: label, figure, optional trend. */
export function MetricCard({
  label,
  labelLines = 1,
  value,
  kind = 'money',
  change,
  invertChange,
  icon,
  iconTone = 'brand',
  caption,
  tone = 'none',
  onPress,
  compact,
  style,
}: MetricCardProps) {
  const content = (
    <>
      <View style={styles.metricTop}>
        <AppText variant="label" color="textSecondary" numberOfLines={labelLines} style={{ flex: 1 }}>
          {label}
        </AppText>
        {icon ? <IconTile icon={icon} size={28} tone={iconTone} /> : null}
      </View>
      {kind === 'money' ? (
        <FinancialAmount value={value} variant={compact ? 'amountSm' : 'amountMd'} tone={tone} compact={Math.abs(value) >= 10_000_000} />
      ) : (
        <AppText variant={compact ? 'amountSm' : 'amountMd'}>{formatNumber(value)}</AppText>
      )}
      {change !== undefined ? <TrendChip value={change} invert={invertChange} /> : null}
      {caption ? (
        <AppText variant="caption" color="textMuted" numberOfLines={1}>
          {caption}
        </AppText>
      ) : null}
    </>
  );
  const base = [styles.metric, style];
  return onPress ? (
    <PressableScale onPress={onPress} pressedScale={0.98} accessibilityLabel={label} style={base}>
      {content}
    </PressableScale>
  ) : (
    <View style={base}>{content}</View>
  );
}

/** The brand's rising columns, used as a quiet tonal detail on hero cards. */
function HeroColumns({ height }: { height: number }) {
  const { viewBox, columns } = brand.logo;
  return (
    <Svg width={height} height={height} viewBox={`0 0 ${viewBox} ${viewBox - 12}`} style={styles.heroArt} pointerEvents="none">
      {columns.map((d) => (
        <Path key={d} d={d} fill="#FFFFFF" opacity={0.07} />
      ))}
    </Svg>
  );
}

export interface SummaryCardProps {
  label: string;
  value: number;
  kind?: 'money' | 'count';
  change?: number | null;
  changeSuffix?: string;
  icon?: LucideIcon;
  /** Slot on the top trailing edge (privacy toggle, period chip). */
  right?: ReactNode;
  /** Slot under the figure (secondary stats, sparkline). */
  children?: ReactNode;
  onPress?: () => void;
  style?: StyleProp<ViewStyle>;
}

/** Deep-emerald hero card for the single most important figure on a screen. */
export function SummaryCard({ label, value, kind = 'money', change, changeSuffix, icon: Icon, right, children, onPress, style }: SummaryCardProps) {
  const inner = (
    <>
      <HeroColumns height={150} />
      <View style={styles.heroTop}>
        {Icon ? <Icon size={16} color={colors.onPrimaryMuted} strokeWidth={2.2} /> : null}
        <AppText variant="label" color="onPrimaryMuted" style={{ flex: 1 }} numberOfLines={1}>
          {label}
        </AppText>
        {right}
      </View>
      {kind === 'money' ? (
        <FinancialAmount value={value} variant="amountXl" color="onPrimary" animate />
      ) : (
        <AppText variant="amountXl" color="onPrimary">
          {formatNumber(value)}
        </AppText>
      )}
      {change !== undefined ? <TrendChip value={change} onDark suffix={changeSuffix} /> : null}
      {children}
    </>
  );
  const base = [styles.hero, style];
  return onPress ? (
    <PressableScale onPress={onPress} pressedScale={0.985} accessibilityLabel={label} style={base}>
      {inner}
    </PressableScale>
  ) : (
    <View style={base}>{inner}</View>
  );
}

/** A small stat inside a `SummaryCard` (white on emerald). */
export function HeroStat({ label, value, kind = 'money' }: { label: string; value: number; kind?: 'money' | 'count' }) {
  return (
    <View style={{ flex: 1, gap: 2 }}>
      <AppText variant="caption" color="onPrimaryMuted" numberOfLines={1}>
        {label}
      </AppText>
      {kind === 'money' ? (
        <FinancialAmount value={value} variant="amountSm" color="onPrimary" compact={Math.abs(value) >= 1_000_000} />
      ) : (
        <AppText variant="amountSm" color="onPrimary">
          {formatNumber(value)}
        </AppText>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  metric: {
    flex: 1,
    minWidth: 140,
    gap: spacing.xs,
    padding: spacing.lg,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  metricTop: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 28 },
  hero: {
    overflow: 'hidden',
    gap: spacing.sm,
    padding: spacing.xl,
    borderRadius: radius.xl,
    backgroundColor: colors.primaryDeep,
  },
  heroTop: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 24 },
  heroArt: { position: 'absolute', right: -6, bottom: 0 },
});
