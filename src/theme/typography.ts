export const fonts = {
  regular: 'PlusJakartaSans_400Regular',
  medium: 'PlusJakartaSans_500Medium',
  semibold: 'PlusJakartaSans_600SemiBold',
  bold: 'PlusJakartaSans_700Bold',
  urduRegular: 'NotoNaskhArabic_400Regular',
  urduMedium: 'NotoNaskhArabic_500Medium',
  urduSemibold: 'NotoNaskhArabic_600SemiBold',
  urduBold: 'NotoNaskhArabic_700Bold',
} as const;

export type FontWeightToken = 'regular' | 'medium' | 'semibold' | 'bold';

export interface TypeStyle {
  fontSize: number;
  lineHeight: number;
  letterSpacing: number;
  weight: FontWeightToken;
}

const v = (
  fontSize: number,
  lineHeight: number,
  weight: FontWeightToken,
  letterSpacing = 0,
): TypeStyle => ({ fontSize, lineHeight, letterSpacing, weight });

/** Type scale (sp). Amount variants are always rendered with tabular numerals. */
export const typography = {
  hero: v(32, 42, 'bold', -0.8),
  h1: v(26, 32, 'bold', -0.5),
  h2: v(20, 27, 'bold', -0.3),
  h3: v(17, 24, 'semibold', -0.2),
  title: v(15, 21, 'semibold', -0.1),
  body: v(15, 22, 'regular'),
  bodyMedium: v(15, 22, 'medium'),
  label: v(13, 18, 'medium'),
  labelStrong: v(13, 18, 'semibold'),
  caption: v(12, 16, 'regular'),
  captionMedium: v(12, 16, 'medium'),
  overline: v(11, 14, 'semibold', 0.7),
  amountXl: v(32, 42, 'bold', -0.8),
  amountLg: v(24, 30, 'bold', -0.5),
  amountMd: v(20, 27, 'bold', -0.3),
  amountSm: v(15, 21, 'semibold', -0.1),
  button: v(16, 22, 'semibold'),
  buttonSm: v(13, 18, 'semibold'),
} as const;

export type TextVariant = keyof typeof typography;
