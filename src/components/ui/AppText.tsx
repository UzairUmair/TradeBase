import { Text, type StyleProp, type TextProps, type TextStyle } from 'react-native';

import { useAppStore } from '@/stores/appStore';
import { colors, fonts, typography, type ColorToken, type FontWeightToken, type TextVariant } from '@/theme';

export interface AppTextProps extends TextProps {
  variant?: TextVariant;
  color?: ColorToken;
  /** Overrides the variant's weight. */
  weight?: FontWeightToken;
  align?: 'left' | 'center' | 'right';
  /** Fixed-width digits so columns of figures line up. On by default for amount variants. */
  tabular?: boolean;
  uppercase?: boolean;
  style?: StyleProp<TextStyle>;
}

const LATIN: Record<FontWeightToken, string> = {
  regular: fonts.regular,
  medium: fonts.medium,
  semibold: fonts.semibold,
  bold: fonts.bold,
};
const URDU: Record<FontWeightToken, string> = {
  regular: fonts.urduRegular,
  medium: fonts.urduMedium,
  semibold: fonts.urduSemibold,
  bold: fonts.urduBold,
};

/**
 * The only text primitive. Applies the type scale, brand font, Urdu font
 * fallback and reading direction; honours larger OS text settings up to 2×.
 */
export function AppText({
  variant = 'body',
  color = 'textPrimary',
  weight,
  align,
  tabular,
  uppercase,
  style,
  ...rest
}: AppTextProps) {
  const isUrdu = useAppStore((s) => s.language === 'ur');
  const t = typography[variant];
  const w = weight ?? t.weight;
  const numeric = tabular ?? variant.startsWith('amount');
  return (
    <Text
      maxFontSizeMultiplier={2}
      {...rest}
      style={[
        {
          fontFamily: (isUrdu && !numeric ? URDU : LATIN)[w],
          fontSize: t.fontSize,
          // Naskh needs taller lines than Plus Jakarta Sans to avoid clipped diacritics.
          lineHeight: isUrdu && !numeric ? Math.round(t.lineHeight * 1.3) : t.lineHeight,
          letterSpacing: isUrdu ? 0 : t.letterSpacing,
          color: colors[color],
          textAlign: align ?? (isUrdu ? 'right' : 'left'),
          writingDirection: isUrdu ? 'rtl' : 'ltr',
        },
        numeric && { fontVariant: ['tabular-nums'] },
        (uppercase || variant === 'overline') && !isUrdu && { textTransform: 'uppercase' },
        style,
      ]}
    />
  );
}
