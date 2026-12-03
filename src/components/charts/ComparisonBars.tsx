import { View } from 'react-native';
import Animated, { useAnimatedStyle, type SharedValue } from 'react-native-reanimated';

import { AppText } from '@/components/ui/AppText';
import { colors, spacing } from '@/theme';
import { formatCompact } from '@/utils/format';

import { ChartEmpty } from './ChartEmpty';
import { ChartLegend } from './ChartLegend';
import { useEntrance } from './hooks';

export interface ComparisonRow {
  key: string;
  label: string;
  value: number;
  compareValue?: number;
  color?: string;
}

export interface ComparisonBarsProps {
  rows: ComparisonRow[];
  formatValue?: (n: number) => string;
  /** Names the comparison series (e.g. "Last month"); shows a legend. */
  compareLabel?: string;
  /** Names the primary series in the legend. Default "Current". */
  valueLabel?: string;
  accessibilityLabel?: string;
}

function Fill({ pct, color, thin, progress }: { pct: number; color: string; thin?: boolean; progress: SharedValue<number> }) {
  const style = useAnimatedStyle(() => ({ width: `${pct * progress.value}%` }));
  return <Animated.View style={[{ height: thin ? 4 : 8, borderRadius: thin ? 2 : 4, backgroundColor: color, minWidth: pct > 0 ? 2 : 0 }, style]} />;
}

export function ComparisonBars({
  rows,
  formatValue = formatCompact,
  compareLabel,
  valueLabel = 'Current',
  accessibilityLabel,
}: ComparisonBarsProps) {
  const progress = useEntrance();
  const max = Math.max(0, ...rows.flatMap((r) => [r.value, r.compareValue ?? 0]));
  if (rows.length === 0 || max <= 0) return <ChartEmpty height={120} />;
  const hasCompare = rows.some((r) => r.compareValue !== undefined);
  const pctOf = (v: number) => (Math.max(0, v) / max) * 100;

  return (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel={accessibilityLabel ?? `Comparison, ${rows.length} rows, top ${rows[0].label} ${formatValue(rows[0].value)}`}
      style={{ gap: spacing.md }}>
      {hasCompare && compareLabel ? (
        <ChartLegend items={[{ label: valueLabel, color: colors.chart1, shape: 'square' }, { label: compareLabel, color: colors.chart6, shape: 'square' }]} />
      ) : null}
      {rows.map((r) => (
        <View key={r.key} style={{ gap: 6 }}>
          <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: spacing.sm }}>
            <AppText variant="label" numberOfLines={1} style={{ flex: 1 }}>
              {r.label}
            </AppText>
            <AppText variant="labelStrong" tabular align="right">
              {formatValue(r.value)}
            </AppText>
          </View>
          <View style={{ height: 8, justifyContent: 'center' }}>
            <View style={{ position: 'absolute', left: 0, right: 0, height: 8, borderRadius: 4, backgroundColor: colors.divider }} />
            <Fill pct={pctOf(r.value)} color={r.color ?? colors.chart1} progress={progress} />
          </View>
          {r.compareValue !== undefined ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
              <View style={{ flex: 1, height: 4, justifyContent: 'center' }}>
                <Fill pct={pctOf(r.compareValue)} color={colors.chart6} thin progress={progress} />
              </View>
              <AppText variant="caption" color="textMuted" tabular align="right">
                {formatValue(r.compareValue)}
              </AppText>
            </View>
          ) : null}
        </View>
      ))}
    </View>
  );
}
