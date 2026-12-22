import { Easing } from 'react-native-reanimated';

export const motion = {
  press: 110,
  stagger: 60,
  entrance: 340,
  auth: 500,
  fast: 160,
  base: 220,
  screen: 260,
  chart: 520,
  easing: Easing.bezier(0.2, 0, 0, 1),
  spring: { damping: 28, stiffness: 280, mass: 0.9 },
} as const;
