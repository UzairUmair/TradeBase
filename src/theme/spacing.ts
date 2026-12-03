export const spacing = {
  none: 0,
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  '2xl': 24,
  '3xl': 32,
  '4xl': 40,
} as const;
export type SpacingToken = keyof typeof spacing;

export const radius = {
  xs: 6,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  sheet: 24,
  pill: 999,
} as const;

export const sizes = {
  touch: 48,
  touchCompact: 44,
  input: 50,
  header: 56,
  tabBar: 62,
  icon: 20,
  iconSm: 16,
  iconLg: 24,
  maxContent: 640,
  maxContentWide: 1120,
  tabletBreakpoint: 768,
  wideBreakpoint: 1024,
  compactBreakpoint: 360,
} as const;
