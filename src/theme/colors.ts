/**
 * Semantic color tokens. Components reference roles (surface, textPrimary…),
 * never raw hex values, so a dark palette can be added by supplying a second
 * object with the same shape.
 */
export const palette = {
  emerald900: '#043329',
  emerald800: '#063D32',
  emerald700: '#08795F',
  emerald500: '#10A37F',
  emerald200: '#A7F3D0',
  emerald100: '#DFF8EC',
  emerald50: '#EFFBF6',
  white: '#FFFFFF',
  ink900: '#10251F',
  ink600: '#586D65',
  ink500: '#64756F',
  ink300: '#B4C0BA',
  line: '#E1E9E5',
  lineSoft: '#EAF0ED',
  mist: '#F1F5F3',
  canvas: '#F7FAF9',
} as const;

export const lightColors = {
  // Brand
  primary: palette.emerald700,
  primaryDeep: palette.emerald800,
  primaryPressed: palette.emerald900,
  secondary: palette.emerald500,
  accent: '#67DFB5',
  disabled: '#E9EEEB',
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
  success: '#07845C',
  successBg: '#E8F6EC',
  warning: '#B45309',
  warningBg: '#FEF4E2',
  warningBorder: '#F6DDA8',
  danger: '#C33434',
  dangerBg: '#FFF2F2',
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
