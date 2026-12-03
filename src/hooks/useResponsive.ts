import { useWindowDimensions } from 'react-native';

import { sizes, spacing } from '@/theme';

export interface Responsive {
  width: number;
  height: number;
  /** < 360dp: tighten gutters, stack side-by-side tiles. */
  isCompact: boolean;
  /** ≥ 768dp: navigation rail, two-column and master–detail layouts. */
  isTablet: boolean;
  /** ≥ 1024dp. */
  isWide: boolean;
  /** Horizontal screen padding. */
  gutter: number;
  /** Suggested column count for card grids. */
  columns: number;
}

export function useResponsive(): Responsive {
  const { width, height } = useWindowDimensions();
  const isCompact = width < sizes.compactBreakpoint;
  const isTablet = width >= sizes.tabletBreakpoint;
  const isWide = width >= sizes.wideBreakpoint;
  return {
    width,
    height,
    isCompact,
    isTablet,
    isWide,
    gutter: isCompact ? spacing.lg : isTablet ? spacing['2xl'] : spacing.xl,
    columns: isWide ? 4 : isTablet ? 3 : 2,
  };
}
