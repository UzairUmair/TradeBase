import { BarChart3 } from 'lucide-react-native';
import { View } from 'react-native';

import { AppText } from '@/components/ui/AppText';
import { colors, spacing } from '@/theme';

export interface ChartEmptyProps {
  height?: number;
  title?: string;
  hint?: string;
}

export function ChartEmpty({ height = 160, title = 'No data for this period', hint }: ChartEmptyProps) {
  return (
    <View
      accessibilityRole="text"
      accessibilityLabel={hint ? `${title}. ${hint}` : title}
      style={{ height, alignItems: 'center', justifyContent: 'center', gap: spacing.xs, paddingHorizontal: spacing.lg }}>
      <BarChart3 size={22} color={colors.textDisabled} strokeWidth={1.75} />
      <AppText variant="captionMedium" color="textMuted" align="center">
        {title}
      </AppText>
      {hint ? (
        <AppText variant="caption" color="textMuted" align="center">
          {hint}
        </AppText>
      ) : null}
    </View>
  );
}
