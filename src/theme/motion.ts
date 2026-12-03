import { Easing } from 'react-native-reanimated';

export const motion = {
  press: 100,
  fast: 160,
  base: 220,
  screen: 260,
  chart: 520,
  easing: Easing.bezier(0.2, 0, 0, 1),
  spring: { damping: 28, stiffness: 280, mass: 0.9 },
} as const;
