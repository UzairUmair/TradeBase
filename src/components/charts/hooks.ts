import { useCallback, useEffect, useState } from 'react';
import type { LayoutChangeEvent } from 'react-native';
import { useReducedMotion, useSharedValue, withTiming } from 'react-native-reanimated';

import { motion } from '@/theme';

/** Measured container width via onLayout (0 until first layout). */
export function useChartWidth(): [number, (e: LayoutChangeEvent) => void] {
  const [w, setW] = useState(0);
  const onLayout = useCallback((e: LayoutChangeEvent) => {
    const next = Math.round(e.nativeEvent.layout.width);
    setW((cur) => (cur === next ? cur : next));
  }, []);
  return [w, onLayout];
}

/** 0 → 1 once on mount; jumps straight to 1 under reduced motion. */
export function useEntrance(duration: number = motion.chart) {
  const reduced = useReducedMotion();
  const progress = useSharedValue(reduced ? 1 : 0);
  useEffect(() => {
    if (reduced) {
      progress.value = 1;
      return;
    }
    progress.value = withTiming(1, { duration, easing: motion.easing });
  }, [reduced, duration, progress]);
  return progress;
}
