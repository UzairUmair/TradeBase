import { View } from 'react-native';
import Animated, { useAnimatedProps } from 'react-native-reanimated';
import Svg, { Circle } from 'react-native-svg';

import { AppText } from '@/components/ui/AppText';
import { colors } from '@/theme';

import { useEntrance } from './hooks';
import { clamp } from './utils';

const AnimatedCircle = Animated.createAnimatedComponent(Circle);

export interface ProgressRingProps {
  /** 0..1 */
  value: number;
  size?: number;
  thickness?: number;
  color?: string;
  /** Centre text; defaults to the rounded percentage. */
  label?: string;
}

export function ProgressRing({ value, size = 48, thickness = 5, color = colors.chart1, label }: ProgressRingProps) {
  const progress = useEntrance();
  const v = clamp(Number.isFinite(value) ? value : 0, 0, 1);
  const r = (size - thickness) / 2;
  const circ = 2 * Math.PI * r;
  const props = useAnimatedProps(() => ({ strokeDashoffset: circ * (1 - v * progress.value) }));
  const text = label ?? `${Math.round(v * 100)}%`;
  return (
    <View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={`${Math.round(v * 100)} percent`}
      accessibilityValue={{ min: 0, max: 100, now: Math.round(v * 100) }}
      style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      <Svg width={size} height={size} style={{ position: 'absolute', transform: [{ rotate: '-90deg' }] }}>
        <Circle cx={size / 2} cy={size / 2} r={r} stroke={colors.divider} strokeWidth={thickness} fill="none" />
        <AnimatedCircle
          cx={size / 2}
          cy={size / 2}
          r={r}
          stroke={color}
          strokeWidth={thickness}
          fill="none"
          strokeLinecap="round"
          strokeDasharray={[circ, circ]}
          animatedProps={props}
        />
      </Svg>
      <AppText variant="caption" tabular weight="semibold" align="center" style={{ fontSize: Math.max(9, size * 0.24), lineHeight: Math.max(11, size * 0.28) }}>
        {text}
      </AppText>
    </View>
  );
}
