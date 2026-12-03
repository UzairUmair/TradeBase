import { colors, lightColors, type ColorScheme, type ColorToken } from './colors';
import { motion } from './motion';
import { shadows } from './shadows';
import { radius, sizes, spacing } from './spacing';
import { fonts, typography } from './typography';

export * from './colors';
export * from './motion';
export * from './shadows';
export * from './spacing';
export * from './typography';

export const theme = { colors, spacing, radius, sizes, typography, fonts, shadows, motion };
export type Theme = typeof theme;

/** Registry for future schemes; `dark` is added here in a later phase. */
export const themes: Record<'light', ColorScheme> = { light: lightColors };

export const useTheme = (): Theme => theme;
export const color = (token: ColorToken): string => colors[token];
