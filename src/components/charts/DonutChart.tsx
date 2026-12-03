import { useMemo, useState } from 'react';
import { Pressable, View, type GestureResponderEvent } from 'react-native';
import Animated, { useAnimatedProps, type SharedValue } from 'react-native-reanimated';
import Svg, { Path } from 'react-native-svg';

import { AppText } from '@/components/ui/AppText';
import { colors, radius, spacing } from '@/theme';
import { formatCompact } from '@/utils/format';

import { ChartEmpty } from './ChartEmpty';
import { useChartWidth, useEntrance } from './hooks';
import { arcPath, percentages } from './utils';

const AnimatedPath = Animated.createAnimatedComponent(Path);
const PALETTE = [colors.chart1, colors.chart4, colors.chart5, colors.chart3, colors.chart2, colors.chart6];
const TAU = Math.PI * 2;

export interface DonutSegment {
  key: string;
  label: string;
  value: number;
  color?: string;
}

export interface DonutChartProps {
  segments: DonutSegment[];
  centerLabel?: string;
  centerValue?: string;
  size?: number;
  thickness?: number;
  /** Legend beside the donut when width ≥ 340, otherwise below. Default true. */
  showLegend?: boolean;
  formatValue?: (n: number) => string;
  accessibilityLabel?: string;
  onSelect?: (key: string | null) => void;
}

function Arc({
  cx,
  cy,
  r,
  a0,
  a1,
  width,
  color,
  opacity,
  progress,
}: {
  cx: number;
  cy: number;
  r: number;
  a0: number;
  a1: number;
  width: number;
  color: string;
  opacity: number;
  progress: SharedValue<number>;
}) {
  const props = useAnimatedProps(() => ({ d: arcPath(cx, cy, r, a0 * progress.value, a1 * progress.value) }));
  return <AnimatedPath fill="none" stroke={color} strokeWidth={width} opacity={opacity} animatedProps={props} />;
}

export function DonutChart({
  segments,
  centerLabel,
  centerValue,
  size = 160,
  thickness = 20,
  showLegend = true,
  formatValue = formatCompact,
  accessibilityLabel,
  onSelect,
}: DonutChartProps) {
  const [W, onLayout] = useChartWidth();
  const progress = useEntrance();
  const [selKey, setSelKey] = useState<string | null>(null);

  const segs = useMemo(() => segments.filter((s) => Number.isFinite(s.value) && s.value > 0), [segments]);
  const pcts = useMemo(() => percentages(segs.map((s) => s.value)), [segs]);
  const total = segs.reduce((s, x) => s + x.value, 0);

  if (segs.length === 0) return <ChartEmpty height={size} />;

  const d = Math.min(size, W > 0 ? W : size);
  const r = (d - thickness) / 2 - 2;
  const c = d / 2;
  const gap = segs.length > 1 ? 3 / r : 0;
  const arcs = segs.map((s, i) => {
    const preceding = segs.slice(0, i).reduce((sum, segment) => sum + segment.value, 0);
    const a0 = (preceding / total) * TAU;
    const a1 = ((preceding + s.value) / total) * TAU;
    return { s, i, a0, a1, color: s.color ?? PALETTE[i % PALETTE.length] };
  });
  const sel = arcs.find((a) => a.s.key === selKey) ?? null;
  const pick = (key: string | null) => {
    const next = key === selKey ? null : key;
    setSelKey(next);
    onSelect?.(next);
  };

  const onTap = (e: GestureResponderEvent) => {
    const dx = e.nativeEvent.locationX - c;
    const dy = e.nativeEvent.locationY - c;
    const dist = Math.hypot(dx, dy);
    if (dist < r - thickness || dist > r + thickness) return;
    const ang = (Math.atan2(dx, -dy) + TAU) % TAU;
    const hit = arcs.find((a) => ang >= a.a0 && ang < a.a1);
    if (hit) pick(hit.s.key);
  };

  const beside = W >= 340;
  const label =
    accessibilityLabel ??
    `Donut chart, ${segs.length} segments, ${segs.map((s, i) => `${s.label} ${pcts[i]}%`).join(', ')}`;
  const cLabel = sel ? sel.s.label : centerLabel;
  const cValue = sel ? formatValue(sel.s.value) : centerValue;

  return (
    <View onLayout={onLayout} style={{ flexDirection: beside ? 'row' : 'column', alignItems: beside ? 'center' : 'stretch', gap: spacing.xl }}>
      {W > 0 ? (
        <View
          accessible
          accessibilityRole="image"
          accessibilityLabel={label}
          style={{ width: d, height: d, alignSelf: 'center' }}>
          <Svg width={d} height={d} pointerEvents="none">
            {arcs.map((a) => (
              <Arc
                key={a.s.key}
                cx={c}
                cy={c}
                r={r}
                a0={a.a0 + gap / 2}
                a1={a.a1 - gap / 2}
                width={sel?.s.key === a.s.key ? thickness + 4 : thickness}
                color={a.color}
                opacity={sel && sel.s.key !== a.s.key ? 0.35 : 1}
                progress={progress}
              />
            ))}
          </Svg>
          <View pointerEvents="none" style={{ position: 'absolute', left: 0, top: 0, width: d, height: d, alignItems: 'center', justifyContent: 'center' }}>
            <View style={{ maxWidth: Math.max(40, (r - thickness / 2) * 1.7), alignItems: 'center' }}>
              {cValue ? (
                <AppText variant="amountMd" align="center" numberOfLines={1} adjustsFontSizeToFit>
                  {cValue}
                </AppText>
              ) : null}
              {cLabel ? (
                <AppText variant="caption" color="textMuted" align="center" numberOfLines={2}>
                  {cLabel}
                </AppText>
              ) : null}
            </View>
          </View>
          <View
            style={{ position: 'absolute', left: 0, top: 0, width: d, height: d }}
            onStartShouldSetResponder={() => true}
            onResponderRelease={onTap}
          />
        </View>
      ) : null}
      {showLegend && W > 0 ? (
        <View style={{ flex: beside ? 1 : undefined, gap: 2 }}>
          {arcs.map((a) => {
            const active = sel?.s.key === a.s.key;
            return (
              <Pressable
                key={a.s.key}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                accessibilityLabel={`${a.s.label}, ${formatValue(a.s.value)}, ${pcts[a.i]} percent`}
                onPress={() => pick(a.s.key)}
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: spacing.sm,
                  minHeight: 32,
                  paddingHorizontal: spacing.sm,
                  borderRadius: radius.sm,
                  backgroundColor: active ? colors.surfaceAlt : 'transparent',
                  opacity: sel && !active ? 0.55 : 1,
                }}>
                <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: a.color }} />
                <AppText variant="label" numberOfLines={1} style={{ flex: 1 }}>
                  {a.s.label}
                </AppText>
                <AppText variant="labelStrong" tabular>
                  {formatValue(a.s.value)}
                </AppText>
                <AppText variant="caption" color="textMuted" tabular align="right" style={{ width: 36 }}>
                  {pcts[a.i]}%
                </AppText>
              </Pressable>
            );
          })}
        </View>
      ) : null}
    </View>
  );
}
