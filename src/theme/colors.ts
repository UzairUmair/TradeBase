/**
 * Semantic color tokens. Components reference roles (surface, textPrimary…),
 * never raw hex values, so a dark palette can be added by supplying a second
 * object with the same shape.
 */
export const palette = {
  emerald900: '#064E3B',
  emerald800: '#065F46',
  emerald700: '#087A5C',
  emerald500: '#10B981',
  emerald200: '#A7F3D0',
  emerald100: '#D1FAE5',
  emerald50: '#ECFDF5',
  white: '#FFFFFF',
  ink900: '#101C18',
  ink600: '#586760',
  ink500: '#788780',
  ink300: '#B4C0BA',
  line: '#E2E8E5',
  lineSoft: '#EDF1EF',
  mist: '#F1F5F3',
  canvas: '#F7F9F8',
} as const;

export const lightColors = {
  // Brand
  primary: palette.emerald700,
  primaryDeep: palette.emerald800,
  primaryPressed: palette.emerald900,
  secondary: palette.emerald500,
  mint: palette.emerald100,
  mintSoft: palette.emerald50,
  mintBorder: palette.emerald200,
  onPrimary: palette.white,
  onPrimaryMuted: 'rgba(255,255,255,0.74)',
  onPrimarySubtle: 'rgba(255,255,255,0.14)',

  // Neutrals
  background: palette.canvas,
  surface: palette.white,
  surfaceAlt: palette.mist,
  textPrimary: palette.ink900,
  textSecondary: palette.ink600,
  textMuted: palette.ink500,
  textDisabled: palette.ink300,
  border: palette.line,
  borderStrong: '#CBD5D0',
  divider: palette.lineSoft,
  overlay: 'rgba(16,28,24,0.44)',

  // Semantic
  success: '#15803D',
  successBg: '#E8F6EC',
  warning: '#B45309',
  warningBg: '#FEF4E2',
  warningBorder: '#F6DDA8',
  danger: '#DC2626',
  dangerBg: '#FDECEC',
  dangerBorder: '#F7C6C6',
  info: '#2563EB',
  infoBg: '#EAF1FE',
  neutral: palette.ink600,
  neutralBg: palette.mist,

  // Data visualisation (emerald-led; never the only carrier of meaning)
  chart1: palette.emerald700,
  chart2: palette.emerald500,
  chart3: '#7DD3B0',
  chart4: '#C9A227',
  chart5: '#5B7C99',
  chart6: '#B4C0BA',
} as const;

export type ColorToken = keyof typeof lightColors;
export type ColorScheme = Record<ColorToken, string>;

/** Active scheme. Phase one ships light only. */
export const colors: ColorScheme = lightColors;
