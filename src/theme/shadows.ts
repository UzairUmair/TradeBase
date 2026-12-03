import { Platform, type ViewStyle } from 'react-native';

const make = (y: number, blur: number, opacity: number, elevation: number): ViewStyle =>
  Platform.select<ViewStyle>({
    web: { boxShadow: `0px ${y}px ${blur}px rgba(16,28,24,${opacity})` },
    android: { elevation, shadowColor: '#101C18' },
    default: {
      shadowColor: '#101C18',
      shadowOffset: { width: 0, height: y },
      shadowOpacity: opacity,
      shadowRadius: blur / 2,
    },
  }) as ViewStyle;

/** Elevation is reserved for things that float: sheets, toasts, the create button. Cards use borders. */
export const shadows = {
  none: {} as ViewStyle,
  sm: make(1, 3, 0.06, 1),
  md: make(6, 16, 0.08, 4),
  lg: make(12, 32, 0.14, 10),
} as const;
