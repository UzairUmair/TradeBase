import { useState, type ReactNode } from 'react';
import { View } from 'react-native';
import Svg, { Path } from 'react-native-svg';

import { colors, shadows } from '@/theme';

import { DocText, PAGE, paper } from './paper';

export type DocumentSize = 'a4' | 'thermal80' | 'thermal58';

export interface DocumentPreviewProps {
  size?: DocumentSize;
  children: ReactNode;
  /** Diagonal light watermark, e.g. "DRAFT", "CANCELLED", "SAMPLE". */
  watermark?: string;
}

const THERMAL_W = { thermal80: 226, thermal58: 164 } as const;
const TEETH = 6;

function ZigZag({ width }: { width: number }) {
  const n = Math.max(4, Math.round(width / 8));
  const step = width / n;
  let d = `M0 0`;
  for (let i = 0; i < n; i++) d += `L${(i + 0.5) * step} ${TEETH}L${(i + 1) * step} 0`;
  return (
    <Svg width={width} height={TEETH + 1} style={{ marginTop: -1 }}>
      <Path d={`${d}V0H0Z`} fill={paper.sheet} />
      <Path d={d} fill="none" stroke={colors.border} strokeWidth={1} />
    </Svg>
  );
}

/** Scales a fixed-size paper canvas to the available width. */
export function DocumentPreview({ size = 'a4', children, watermark }: DocumentPreviewProps) {
  const [W, setW] = useState(0);
  const [contentH, setContentH] = useState(0);
  const thermal = size !== 'a4';
  const logicalW = thermal ? THERMAL_W[size] : PAGE.w;
  // Thermal strips are enlarged a little for legibility, never beyond 1.6×.
  const scale = W > 0 ? (thermal ? Math.min(1.6, W / logicalW) : (W - 2) / logicalW) : 0;
  const frame = thermal ? 0 : 2;
  const h = thermal ? contentH : PAGE.h;

  return (
    <View onLayout={(e) => setW(Math.floor(e.nativeEvent.layout.width))} style={{ width: '100%', alignItems: 'center' }}>
      {scale > 0 ? (
        <View
          style={[
            { width: logicalW * scale + frame, height: h * scale + frame },
            !thermal && { backgroundColor: paper.sheet, borderWidth: 1, borderColor: colors.border, borderRadius: 2, overflow: 'hidden' },
            shadows.sm,
          ]}>
          <View
            onLayout={thermal ? (e) => setContentH(e.nativeEvent.layout.height) : undefined}
            style={[
              { position: 'absolute', left: 0, top: 0, width: logicalW, transformOrigin: 'top left', transform: [{ scale }] },
              !thermal && { height: PAGE.h },
            ]}>
            <View
              style={[
                { width: logicalW, backgroundColor: paper.sheet, overflow: 'hidden' },
                thermal && { borderWidth: 1, borderBottomWidth: 0, borderColor: colors.border },
                !thermal && { height: PAGE.h },
              ]}>
              {children}
              {watermark ? (
                <View pointerEvents="none" style={{ position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, alignItems: 'center', justifyContent: 'center' }}>
                  <DocText
                    size={thermal ? 34 : 104}
                    weight="bold"
                    color={colors.border}
                    letterSpacing={thermal ? 2 : 6}
                    style={{ transform: [{ rotate: '-32deg' }], opacity: 0.55 }}
                    numberOfLines={1}>
                    {watermark}
                  </DocText>
                </View>
              ) : null}
            </View>
            {thermal ? <ZigZag width={logicalW} /> : null}
          </View>
        </View>
      ) : null}
    </View>
  );
}
