import type { LucideIcon } from 'lucide-react-native';
import { CircleAlert, CircleCheck, Info, TriangleAlert } from 'lucide-react-native';
import type { ReactNode } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { colors, radius, spacing, type ColorToken, type SpacingToken, type TextVariant } from '@/theme';
import { initialsOf } from '@/utils/format';

import { AppText } from './AppText';
import { PressableScale } from './Pressables';

export type SurfaceTone = 'surface' | 'alt' | 'mint' | 'warning' | 'danger' | 'info';

const SURFACE: Record<SurfaceTone, { bg: string; border: string }> = {
  surface: { bg: colors.surface, border: colors.border },
  alt: { bg: colors.surfaceAlt, border: colors.surfaceAlt },
  mint: { bg: colors.mintSoft, border: colors.mint },
  warning: { bg: colors.warningBg, border: colors.warningBorder },
  danger: { bg: colors.dangerBg, border: colors.dangerBorder },
  info: { bg: colors.infoBg, border: colors.infoBg },
};

export interface CardProps {
  children?: ReactNode;
  tone?: SurfaceTone;
  padding?: SpacingToken;
  /** `lg` (16) for standard cards, `xl` (20) for hero cards. */
  corner?: 'md' | 'lg' | 'xl';
  onPress?: () => void;
  accessibilityLabel?: string;
  style?: StyleProp<ViewStyle>;
}

/** Bordered surface. Hierarchy comes from borders and spacing, not shadows. */
export function Card({ children, tone = 'surface', padding = 'lg', corner = 'lg', onPress, accessibilityLabel, style }: CardProps) {
  const s = SURFACE[tone];
  const base: StyleProp<ViewStyle> = [
    { backgroundColor: s.bg, borderColor: s.border, borderWidth: 1, borderRadius: radius[corner], padding: spacing[padding] },
    style,
  ];
  if (onPress) {
    return (
      <PressableScale onPress={onPress} pressedScale={0.985} accessibilityLabel={accessibilityLabel} style={base}>
        {children}
      </PressableScale>
    );
  }
  return (
    <View accessibilityLabel={accessibilityLabel} style={base}>
      {children}
    </View>
  );
}

export function Divider({ inset = 0, vertical, style }: { inset?: number; vertical?: boolean; style?: StyleProp<ViewStyle> }) {
  return (
    <View
      style={[
        vertical
          ? { width: StyleSheet.hairlineWidth * 2, alignSelf: 'stretch', backgroundColor: colors.divider }
          : { height: 1, backgroundColor: colors.divider, marginStart: inset },
        style,
      ]}
    />
  );
}

export interface SectionHeaderProps {
  title: string;
  subtitle?: string;
  /** Text action on the trailing edge, e.g. "View all". */
  actionLabel?: string;
  onAction?: () => void;
  right?: ReactNode;
  variant?: Extract<TextVariant, 'h2' | 'h3' | 'title' | 'overline'>;
  style?: StyleProp<ViewStyle>;
}

export function SectionHeader({ title, subtitle, actionLabel, onAction, right, variant = 'h3', style }: SectionHeaderProps) {
  return (
    <View style={[styles.sectionHeader, style]}>
      <View style={{ flex: 1 }}>
        <AppText variant={variant} color={variant === 'overline' ? 'textMuted' : 'textPrimary'} accessibilityRole="header">
          {title}
        </AppText>
        {subtitle ? (
          <AppText variant="caption" color="textMuted" style={{ marginTop: 2 }}>
            {subtitle}
          </AppText>
        ) : null}
      </View>
      {right}
      {actionLabel && onAction ? (
        <PressableScale onPress={onAction} hitSlop={12} accessibilityLabel={`${actionLabel}: ${title}`} style={styles.sectionAction}>
          <AppText variant="labelStrong" color="primary">
            {actionLabel}
          </AppText>
        </PressableScale>
      ) : null}
    </View>
  );
}

/** Titled group of form fields or settings rows. */
export function FormSection({
  title,
  description,
  children,
  card = true,
  gap = 'lg',
  style,
}: {
  title?: string;
  description?: string;
  children: ReactNode;
  /** Wrap the children in a card. Turn off for rows that bring their own surface. */
  card?: boolean;
  gap?: SpacingToken;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <View style={[{ gap: spacing.sm }, style]}>
      {title ? (
        <AppText variant="overline" color="textMuted" accessibilityRole="header" style={{ marginStart: spacing.xs }}>
          {title}
        </AppText>
      ) : null}
      {card ? (
        <Card padding="lg" style={{ gap: spacing[gap] }}>
          {children}
        </Card>
      ) : (
        <View style={{ gap: spacing[gap] }}>{children}</View>
      )}
      {description ? (
        <AppText variant="caption" color="textMuted" style={{ marginHorizontal: spacing.xs }}>
          {description}
        </AppText>
      ) : null}
    </View>
  );
}

export type BannerTone = 'info' | 'success' | 'warning' | 'danger' | 'neutral';

const BANNER: Record<BannerTone, { bg: string; border: string; fg: ColorToken; icon: LucideIcon }> = {
  info: { bg: colors.infoBg, border: colors.infoBg, fg: 'info', icon: Info },
  success: { bg: colors.mintSoft, border: colors.mint, fg: 'primaryDeep', icon: CircleCheck },
  warning: { bg: colors.warningBg, border: colors.warningBorder, fg: 'warning', icon: TriangleAlert },
  danger: { bg: colors.dangerBg, border: colors.dangerBorder, fg: 'danger', icon: CircleAlert },
  neutral: { bg: colors.surfaceAlt, border: colors.border, fg: 'textSecondary', icon: Info },
};

/** Inline notice. Tone is carried by icon + text, never colour alone. */
export function InfoBanner({
  tone = 'info',
  title,
  message,
  icon,
  actionLabel,
  onAction,
  style,
}: {
  tone?: BannerTone;
  title?: string;
  message?: string;
  icon?: LucideIcon;
  actionLabel?: string;
  onAction?: () => void;
  style?: StyleProp<ViewStyle>;
}) {
  const b = BANNER[tone];
  const Icon = icon ?? b.icon;
  return (
    <View
      accessibilityRole="alert"
      style={[styles.banner, { backgroundColor: b.bg, borderColor: b.border }, style]}>
      <Icon size={18} color={colors[b.fg]} strokeWidth={2.2} style={{ marginTop: 2 }} />
      <View style={{ flex: 1, gap: 2 }}>
        {title ? (
          <AppText variant="labelStrong" color="textPrimary">
            {title}
          </AppText>
        ) : null}
        {message ? (
          <AppText variant="label" weight="regular" color="textSecondary">
            {message}
          </AppText>
        ) : null}
      </View>
      {actionLabel && onAction ? (
        <PressableScale onPress={onAction} hitSlop={10} style={styles.bannerAction}>
          <AppText variant="labelStrong" color={b.fg}>
            {actionLabel}
          </AppText>
        </PressableScale>
      ) : null}
    </View>
  );
}

const AVATAR_TINTS: { bg: string; fg: string }[] = [
  { bg: colors.mint, fg: colors.primaryDeep },
  { bg: '#E6EEF5', fg: '#35556F' },
  { bg: '#F4ECDD', fg: '#7A5A16' },
  { bg: '#ECEBF3', fg: '#4D4A6B' },
  { bg: '#E3F1EE', fg: '#1F5E57' },
];

export interface AvatarProps {
  name: string;
  size?: number;
  /** `square` reads as a business or shop; `round` as a person. */
  shape?: 'round' | 'square';
  icon?: LucideIcon;
  /** Force the brand tint instead of hashing the name. */
  brand?: boolean;
}

export function Avatar({ name, size = 40, shape = 'round', icon: Icon, brand }: AvatarProps) {
  const hash = [...name].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 997, 7);
  const tint = brand ? AVATAR_TINTS[0] : AVATAR_TINTS[hash % AVATAR_TINTS.length];
  return (
    <View
      accessible={false}
      style={{
        width: size,
        height: size,
        borderRadius: shape === 'round' ? size / 2 : Math.round(size * 0.28),
        backgroundColor: tint.bg,
        alignItems: 'center',
        justifyContent: 'center',
      }}>
      {Icon ? (
        <Icon size={size * 0.46} color={tint.fg} strokeWidth={2} />
      ) : (
        <AppText
          tabular={false}
          style={{ color: tint.fg, fontSize: Math.round(size * 0.36), lineHeight: Math.round(size * 0.5) }}
          weight="semibold"
          align="center">
          {initialsOf(name) || '•'}
        </AppText>
      )}
    </View>
  );
}

/** Tinted square that carries a line icon — the standard leading element for rows and tiles. */
export function IconTile({
  icon: Icon,
  size = 40,
  tone = 'brand',
}: {
  icon: LucideIcon;
  size?: number;
  tone?: 'brand' | 'neutral' | 'warning' | 'danger' | 'info' | 'inverse';
}) {
  const map = {
    brand: { bg: colors.mintSoft, fg: colors.primary },
    neutral: { bg: colors.surfaceAlt, fg: colors.textSecondary },
    warning: { bg: colors.warningBg, fg: colors.warning },
    danger: { bg: colors.dangerBg, fg: colors.danger },
    info: { bg: colors.infoBg, fg: colors.info },
    inverse: { bg: colors.onPrimarySubtle, fg: colors.onPrimary },
  }[tone];
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: Math.round(size * 0.28),
        backgroundColor: map.bg,
        alignItems: 'center',
        justifyContent: 'center',
      }}>
      <Icon size={Math.round(size * 0.48)} color={map.fg} strokeWidth={2} />
    </View>
  );
}

/** Label on the leading edge, value on the trailing edge — totals, detail lists. */
export function KeyValueRow({
  label,
  value,
  children,
  strong,
  valueColor,
  hint,
  style,
}: {
  label: string;
  value?: string;
  /** Custom trailing content instead of `value`. */
  children?: ReactNode;
  strong?: boolean;
  valueColor?: ColorToken;
  hint?: string;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <View style={[styles.kv, style]}>
      <View style={{ flexShrink: 1 }}>
        <AppText variant={strong ? 'title' : 'body'} color={strong ? 'textPrimary' : 'textSecondary'}>
          {label}
        </AppText>
        {hint ? (
          <AppText variant="caption" color="textMuted">
            {hint}
          </AppText>
        ) : null}
      </View>
      {children ?? (
        <AppText
          variant={strong ? 'amountSm' : 'bodyMedium'}
          tabular
          color={valueColor ?? 'textPrimary'}
          align="right"
          style={{ flexShrink: 1, marginStart: spacing.lg }}>
          {value}
        </AppText>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  sectionHeader: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: 28 },
  sectionAction: { paddingVertical: spacing.xs },
  banner: {
    flexDirection: 'row',
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    borderRadius: radius.md,
    borderWidth: 1,
  },
  bannerAction: { alignSelf: 'center', paddingVertical: spacing.xs },
  kv: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 28 },
});
