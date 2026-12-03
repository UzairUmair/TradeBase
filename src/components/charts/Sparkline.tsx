import { useId, useMemo } from 'react';
import { View } from 'react-native';
import Animated, { useAnimatedStyle } from 'react-native-reanimated';
import Svg, { Circle, Defs, LinearGradient, Path, Stop } from 'react-native-svg';

import { colors } from '@/theme';

import { useChartWidth, useEntrance } from './hooks';
import { areaPath, linePath, safeId, type Pt } from './utils';

export interface SparklineProps {
  values: number[];
  /** Fixed width; omit to fill the parent. */
  width?: number;
  height?: number;
  color?: string;
  area?: boolean;
}

export function Sparkline({ values, width, height = 28, color = colors.chart1, area = false }: SparklineProps) {
  const [measured, onLayout] = useChartWidth();
  const progress = useEntrance();
  const fade = useAnimatedStyle(() => ({ opacity: progress.value }));
  const id = safeId(useId());
  const w = width ?? measured;
  const pad = 3;

  const pts: Pt[] = useMemo(() => {
    const vs = values.filter(Number.isFinite);
    if (vs.length === 0 || w <= 0) return [];
    const lo = Math.min(...vs);
    const hi = Math.max(...vs);
    const span = hi - lo || 1;
    return vs.map((v, i) => ({
      x: pad + (vs.length === 1 ? (w - pad * 2) / 2 : (i * (w - pad * 2)) / (vs.length - 1)),
      y: hi === lo ? height / 2 : pad + (height - pad * 2) * (1 - (v - lo) / span),
    }));
  }, [values, w, height]);

  const last = pts[pts.length - 1];
  return (
    <View onLayout={width === undefined ? onLayout : undefined} style={{ width: width ?? '100%', height }} pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {pts.length > 0 ? (
        <Animated.View style={fade}>
          <Svg width={w} height={height}>
            <Defs>
              <LinearGradient id={id} x1="0" y1="0" x2="0" y2="1">
                <Stop offset="0" stopColor={color} stopOpacity={0.14} />
                <Stop offset="1" stopColor={color} stopOpacity={0} />
              </LinearGradient>
            </Defs>
            {area && pts.length > 1 ? <Path d={areaPath(pts, height, true)} fill={`url(#${id})`} /> : null}
            <Path d={linePath(pts, true)} stroke={color} strokeWidth={1.75} fill="none" strokeLinecap="round" strokeLinejoin="round" />
            <Circle cx={last.x} cy={last.y} r={2.5} fill={color} />
          </Svg>
        </Animated.View>
      ) : null}
    </View>
  );
}
