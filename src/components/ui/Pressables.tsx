import type { LucideIcon } from 'lucide-react-native';
import { Plus } from 'lucide-react-native';
import type { ReactNode } from 'react';
import {
  Pressable,
  StyleSheet,
  View,
  type GestureResponderEvent,
  type PressableProps,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import Animated, { useAnimatedStyle, useReducedMotion, useSharedValue, withTiming } from 'react-native-reanimated';

import { colors, motion, radius, shadows, sizes, spacing } from '@/theme';
import { haptics } from '@/utils/haptics';

import { AppText } from './AppText';
import { BrandLoader } from './Loading';

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

export interface PressableScaleProps extends Omit<PressableProps, 'style' | 'children'> {
  /** Scale at full press. 1 disables the scale and keeps the dim. */
  pressedScale?: number;
  haptic?: keyof typeof haptics | false;
  style?: StyleProp<ViewStyle>;
  children?: ReactNode;
}

/** Base touchable: ~100ms scale + dim on press, optional haptic. Everything tappable builds on it. */
export function PressableScale({
  pressedScale = 0.97,
  haptic = false,
  style,
  onPress,
  onPressIn,
  onPressOut,
  disabled,
  children,
  ...rest
}: PressableScaleProps) {
  const inactive = disabled ?? rest.accessibilityState?.disabled ?? false;
  const pressed = useSharedValue(0);
  const reduced = useReducedMotion();
  const animated = useAnimatedStyle(() => ({
    opacity: disabled ? 0.55 : 1 - 0.14 * pressed.value,
    transform: [{ scale: reduced ? 1 : 1 - (1 - pressedScale) * pressed.value }],
  }));
  return (
    <AnimatedPressable
      accessibilityRole="button"
      {...rest}
      accessibilityState={{ ...rest.accessibilityState, disabled: inactive }}
      disabled={inactive}
      onPressIn={(e: GestureResponderEvent) => {
        pressed.value = withTiming(1, { duration: motion.press });
        onPressIn?.(e);
      }}
      onPressOut={(e: GestureResponderEvent) => {
        pressed.value = withTiming(0, { duration: motion.fast });
        onPressOut?.(e);
      }}
      onPress={(e: GestureResponderEvent) => {
        if (haptic) haptics[haptic]();
        onPress?.(e);
      }}
      style={[style, !inactive && animated]}>
      {children}
    </AnimatedPressable>
  );
}

export type ButtonVariant = 'primary' | 'secondary' | 'tonal' | 'ghost' | 'danger' | 'dangerOutline' | 'inverse';
export type ButtonSize = 'lg' | 'md' | 'sm';

export interface AppButtonProps extends Omit<PressableScaleProps, 'children'> {
  label: string;
  variant?: ButtonVariant;
  size?: ButtonSize;
  icon?: LucideIcon;
  iconRight?: LucideIcon;
  loading?: boolean;
  /** Stretch to the container width. */
  block?: boolean;
}

const BUTTON: Record<ButtonVariant, { bg: string; fg: string; border?: string }> = {
  primary: { bg: colors.primary, fg: colors.onPrimary },
  secondary: { bg: colors.surface, fg: colors.textPrimary, border: colors.borderStrong },
  tonal: { bg: colors.mintSoft, fg: colors.primaryDeep, border: colors.mint },
  ghost: { bg: 'transparent', fg: colors.primary },
  danger: { bg: colors.danger, fg: colors.onPrimary },
  dangerOutline: { bg: colors.surface, fg: colors.danger, border: colors.dangerBorder },
  inverse: { bg: colors.onPrimarySubtle, fg: colors.onPrimary },
};
const BUTTON_HEIGHT: Record<ButtonSize, number> = { lg: 52, md: 48, sm: 48 };

export function AppButton({
  label,
  variant = 'primary',
  size = 'md',
  icon: Icon,
  iconRight: IconRight,
  loading,
  block,
  disabled,
  style,
  ...rest
}: AppButtonProps) {
  const v = BUTTON[variant];
  const inactive = (disabled ?? rest.accessibilityState?.disabled) || !!loading;
  const iconSize = size === 'sm' ? 16 : 18;
  return (
    <PressableScale
      accessibilityLabel={label}
      haptic={variant === 'primary' || variant === 'danger' ? 'light' : false}
      {...rest}
      accessibilityState={{ ...rest.accessibilityState, disabled: !!inactive, busy: !!loading || !!rest.accessibilityState?.busy }}
      disabled={inactive}
      style={[
        styles.button,
        {
          minHeight: BUTTON_HEIGHT[size],
          backgroundColor: disabled && !loading && variant === 'primary' ? colors.disabled : v.bg,
          borderColor: disabled && !loading && variant === 'primary' ? colors.disabled : v.border ?? v.bg,
          borderWidth: v.border ? 1 : 0,
          paddingHorizontal: size === 'sm' ? spacing.md : spacing.xl,
        },
        block && styles.block,
        disabled && styles.disabled,
        style,
      ]}>
      {loading ? (
        <BrandLoader size={size === 'sm' ? 18 : 20} color={v.fg} decorative />
      ) : (
        Icon && <Icon size={iconSize} color={v.fg} strokeWidth={2.2} />
      )}
      <AppText
        variant={size === 'sm' ? 'buttonSm' : 'button'}
        align="center"
        style={{ color: disabled && !loading && variant === 'primary' ? colors.textSecondary : v.fg, flexShrink: 1 }}>
        {label}
      </AppText>
      {IconRight && !loading && <IconRight size={iconSize} color={v.fg} strokeWidth={2.2} />}
    </PressableScale>
  );
}

export interface IconButtonProps extends Omit<PressableScaleProps, 'children'> {
  icon: LucideIcon;
  /** Required: the accessible name. */
  label: string;
  variant?: 'plain' | 'outline' | 'tonal' | 'filled' | 'inverse';
  size?: number;
  iconSize?: number;
  color?: string;
  /** Small unread/attention dot. */
  dot?: boolean;
}

export function IconButton({
  icon: Icon,
  label,
  variant = 'plain',
  size = sizes.touchCompact,
  iconSize = 20,
  color,
  dot,
  disabled,
  style,
  ...rest
}: IconButtonProps) {
  const fg =
    color ??
    (variant === 'filled' || variant === 'inverse'
      ? colors.onPrimary
      : variant === 'tonal'
        ? colors.primaryDeep
        : colors.textPrimary);
  const bg =
    variant === 'filled'
      ? colors.primary
      : variant === 'tonal'
        ? colors.mintSoft
        : variant === 'outline'
          ? colors.surface
          : variant === 'inverse'
            ? colors.onPrimarySubtle
            : 'transparent';
  // Keep the touch area at 48dp even when the visual is smaller.
  const slop = Math.max(0, (sizes.touch - size) / 2);
  return (
    <PressableScale
      accessibilityLabel={label}
      hitSlop={slop}
      pressedScale={0.92}
      {...rest}
      disabled={disabled}
      style={[
        styles.iconButton,
        { width: size, height: size, backgroundColor: bg },
        variant === 'outline' && styles.outlined,
        disabled && styles.disabled,
        style,
      ]}>
      <Icon size={iconSize} color={fg} strokeWidth={2} />
      {dot && <View style={styles.dot} />}
    </PressableScale>
  );
}

export interface FloatingActionButtonProps extends Omit<PressableScaleProps, 'children'> {
  label: string;
  icon?: LucideIcon;
  /** Shows the label beside the icon. */
  extended?: boolean;
}

export function FloatingActionButton({
  label,
  icon: Icon = Plus,
  extended,
  style,
  ...rest
}: FloatingActionButtonProps) {
  return (
    <PressableScale
      accessibilityLabel={label}
      haptic="light"
      pressedScale={0.94}
      {...rest}
      style={[styles.fab, extended && styles.fabExtended, shadows.md, style]}>
      <Icon size={22} color={colors.onPrimary} strokeWidth={2.4} />
      {extended && (
        <AppText variant="button" color="onPrimary" style={{ flexShrink: 1 }}>
          {label}
        </AppText>
      )}
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  button: {
    flexShrink: 1,
    paddingVertical: spacing.xs,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    borderRadius: radius.lg,
  },
  block: { alignSelf: 'stretch' },
  disabled: { opacity: 0.45 },
  iconButton: { alignItems: 'center', justifyContent: 'center', borderRadius: radius.lg },
  outlined: { borderWidth: 1, borderColor: colors.border },
  dot: {
    position: 'absolute',
    top: 9,
    right: 9,
    width: 9,
    height: 9,
    borderRadius: 5,
    backgroundColor: colors.danger,
    borderWidth: 1.5,
    borderColor: colors.surface,
  },
  fab: {
    position: 'absolute',
    right: spacing.xl,
    bottom: spacing.xl,
    minWidth: 56,
    minHeight: 56,
    borderRadius: radius.lg,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    gap: spacing.sm,
  },
  fabExtended: { maxWidth: '85%', paddingHorizontal: spacing.xl, paddingVertical: spacing.sm },
});
