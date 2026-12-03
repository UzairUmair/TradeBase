import type { ReactNode } from 'react';
import { View } from 'react-native';

import { AppText } from '@/components/ui/AppText';
import { colors, radius, spacing } from '@/theme';

import { ChartLegend, type ChartLegendItem } from './ChartLegend';

export interface ChartCardProps {
  title: string;
  subtitle?: string;
  right?: ReactNode;
  legend?: ChartLegendItem[];
  footer?: ReactNode;
  children: ReactNode;
}

export function ChartCard({ title, subtitle, right, legend, footer, children }: ChartCardProps) {
  return (
    <View
      style={{
        backgroundColor: colors.surface,
        borderWidth: 1,
        borderColor: colors.border,
        borderRadius: radius.lg,
        padding: spacing.lg,
        gap: spacing.md,
      }}>
      <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: spacing.md }}>
        <View style={{ flex: 1, gap: 2 }}>
          <AppText variant="h3" accessibilityRole="header">
            {title}
          </AppText>
          {subtitle ? (
            <AppText variant="caption" color="textMuted">
              {subtitle}
            </AppText>
          ) : null}
        </View>
        {right}
      </View>
      {legend && legend.length > 0 ? <ChartLegend items={legend} /> : null}
      {children}
      {footer}
    </View>
  );
}
