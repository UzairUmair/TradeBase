import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AppState, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import Animated, {
  cancelAnimation,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';

import { colors, spacing } from '@/theme';
import { AppText } from './AppText';

/** One clock per indicator. Stop continuous decoration while the app is backgrounded. */
export function useLoadingPulse() {
  const reduced = useReducedMotion();
  const [active, setActive] = useState(AppState.currentState !== 'background');
  const phase = useSharedValue(0);
  useEffect(() => {
    const subscription = AppState.addEventListener('change', state => setActive(state === 'active'));
    return () => subscription.remove();
  }, []);
  useEffect(() => {
    cancelAnimation(phase);
    phase.value = 0;
    if (active && !reduced) {
      phase.value = withRepeat(withTiming(1, { duration: 1500 }), -1, false);
    }
    return () => cancelAnimation(phase);
  }, [active, phase, reduced]);
  return { phase, still: reduced || !active };
}

/** A quiet, friendly echo of the three TradeBase columns. Never represents a percentage. */
export function BrandLoader({
  size = 28,
  color = colors.primary,
  label,
  decorative = false,
}: {
  size?: number;
  color?: string;
  label?: string;
  /** Use inside a parent that already announces its busy state (e.g. a button). */
  decorative?: boolean;
}) {
  const { t } = useTranslation();
  const { phase, still } = useLoadingPulse();
  const first = useAnimatedStyle(() => ({ opacity: still ? 1 : 0.48 + 0.52 * (0.5 + 0.5 * Math.cos(phase.value * Math.PI * 2)) }));
  const second = useAnimatedStyle(() => ({ opacity: still ? 1 : 0.48 + 0.52 * (0.5 + 0.5 * Math.cos((phase.value - 0.2) * Math.PI * 2)) }));
  const third = useAnimatedStyle(() => ({ opacity: still ? 1 : 0.48 + 0.52 * (0.5 + 0.5 * Math.cos((phase.value - 0.4) * Math.PI * 2)) }));
  return <View
    accessible={!decorative}
    accessibilityRole={decorative ? undefined : 'progressbar'}
    accessibilityLabel={decorative ? undefined : label ?? t('states.loading')}
    accessibilityState={decorative ? undefined : { busy: true }}
    importantForAccessibility={decorative ? 'no-hide-descendants' : 'auto'}
    style={{ width: size, height: size, justifyContent: 'flex-end', gap: size * 0.09, direction: 'ltr' }}>
    <View style={{ flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'center', gap: size * 0.1, height: size * 0.7 }}>
      {[first, second, third].map((style, index) => <Animated.View key={index} style={[{ width: size * 0.19, height: size * (0.3 + index * 0.2), borderRadius: size * 0.055, backgroundColor: color }, style]} />)}
    </View>
    <View style={{ height: size * 0.1, borderRadius: size * 0.05, backgroundColor: color, opacity: 0.45, marginHorizontal: size * 0.115 }} />
  </View>;
}

/** Loading stays in the current task; it never clears records or implies upload success. */
export function LoadingState({ label, message, compact = false, style }: {
  label?: string;
  message?: string;
  compact?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const { t } = useTranslation();
  return <View accessible accessibilityLiveRegion="polite" accessibilityRole="progressbar" accessibilityState={{ busy: true }} accessibilityLabel={[label ?? t('states.loading'), message].filter(Boolean).join(' ')} style={[styles.state, compact && styles.compact, style]}>
    <View style={styles.mark}><BrandLoader size={compact ? 28 : 40} decorative /></View>
    <View style={{ gap: spacing.xs, alignItems: 'center' }}>
      <AppText variant="bodyMedium" align="center">{label ?? t('states.loading')}</AppText>
      {message ? <AppText color="textSecondary" align="center" style={{ maxWidth: 300 }}>{message}</AppText> : null}
    </View>
  </View>;
}

const styles = StyleSheet.create({
  state: { alignItems: 'center', justifyContent: 'center', gap: spacing.lg, padding: spacing['2xl'], minHeight: 180 },
  compact: { minHeight: 100, padding: spacing.lg, gap: spacing.md },
  mark: { padding: spacing.md, borderRadius: 20, backgroundColor: colors.mintSoft },
});
