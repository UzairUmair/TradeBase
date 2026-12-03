import { View } from 'react-native';

import { AppText } from '@/components/ui/AppText';
import { colors, spacing } from '@/theme';

export interface ChartLegendItem {
  label: string;
  color: string;
  shape?: 'dot' | 'line' | 'square';
}

export function LegendSwatch({ color, shape = 'dot' }: { color: string; shape?: ChartLegendItem['shape'] }) {
  const dims =
    shape === 'line'
      ? { width: 14, height: 3, borderRadius: 2 }
      : shape === 'square'
        ? { width: 9, height: 9, borderRadius: 2 }
        : { width: 8, height: 8, borderRadius: 4 };
  return <View style={[dims, { backgroundColor: color }]} />;
}

export function ChartLegend({ items }: { items: ChartLegendItem[] }) {
  if (items.length === 0) return null;
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: spacing.lg, rowGap: spacing.xs }}>
      {items.map((it) => (
        <View key={it.label} style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <LegendSwatch color={it.color} shape={it.shape} />
          <AppText variant="caption" style={{ color: colors.textSecondary }}>
            {it.label}
          </AppText>
        </View>
      ))}
    </View>
  );
}
