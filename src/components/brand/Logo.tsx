import { View, type StyleProp, type ViewStyle } from 'react-native';
import Svg, { Path, Rect } from 'react-native-svg';

import { AppText } from '@/components/ui/AppText';
import { brand } from '@/config/brand';
import { colors, fonts } from '@/theme';

export type LogoTone = 'brand' | 'mono' | 'inverse';

const TONES: Record<LogoTone, { bars: string; base: string; first: string; second: string }> = {
  brand: { bars: colors.primary, base: colors.secondary, first: colors.textPrimary, second: colors.primary },
  mono: { bars: colors.textPrimary, base: colors.textPrimary, first: colors.textPrimary, second: colors.textPrimary },
  inverse: { bars: '#FFFFFF', base: '#6EE7B7', first: '#FFFFFF', second: '#A7F3D0' },
};

/**
 * Brand symbol, drawn from the geometry in `src/config/brand.json`: three
 * ledger columns whose tops share one rising line (growth), standing on a
 * single slab (the "base"). Reads at 16dp and prints in one ink.
 */
export function LogoMark({ size = 32, tone = 'brand' }: { size?: number; tone?: LogoTone }) {
  const c = TONES[tone];
  const { viewBox, columns, base } = brand.logo;
  return (
    <Svg
      width={size}
      height={size}
      viewBox={`0 0 ${viewBox} ${viewBox}`}
      accessibilityRole="image"
      accessibilityLabel={brand.name}>
      {columns.map((d) => (
        <Path key={d} d={d} fill={c.bars} />
      ))}
      <Rect x={base.x} y={base.y} width={base.width} height={base.height} rx={base.rx} fill={c.base} />
    </Svg>
  );
}

export function Wordmark({ size = 22, tone = 'brand' }: { size?: number; tone?: LogoTone }) {
  const c = TONES[tone];
  const [first, second = ''] = brand.nameParts;
  const base = { fontFamily: fonts.bold, fontSize: size, lineHeight: Math.round(size * 1.2), letterSpacing: -size * 0.035 };
  return (
    <AppText accessibilityRole="header" accessibilityLabel={brand.name} style={[base, { color: c.first }]}>
      {first}
      <AppText style={[base, { color: c.second }]}>{second}</AppText>
    </AppText>
  );
}

/** Horizontal lockup: symbol + wordmark. */
export function Logo({
  size = 28,
  tone = 'brand',
  style,
}: {
  size?: number;
  tone?: LogoTone;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <View style={[{ flexDirection: 'row', alignItems: 'center', gap: size * 0.3, direction: 'ltr' }, style]}>
      <LogoMark size={size} tone={tone} />
      <Wordmark size={size * 0.78} tone={tone} />
    </View>
  );
}

/** App-icon tile: inverse symbol on deep emerald. Also used for the splash. */
export function LogoTile({ size = 72 }: { size?: number }) {
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: size * 0.24,
        backgroundColor: colors.primaryDeep,
        alignItems: 'center',
        justifyContent: 'center',
      }}>
      <LogoMark size={size * 0.6} tone="inverse" />
    </View>
  );
}
