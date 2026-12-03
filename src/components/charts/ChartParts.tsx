import { useState } from 'react';
import { View, type GestureResponderEvent } from 'react-native';

import { AppText } from '@/components/ui/AppText';
import { colors, radius, shadows } from '@/theme';

import { clamp } from './utils';

/** Approximate pixel width of a caption-size label, for axis gutters. */
export const labelWidth = (labels: string[]) => Math.max(18, ...labels.map((l) => l.length)) * 6.4 + 8;

export function YAxisLabels({
  ticks,
  yAt,
  format,
  width,
  side = 'left',
}: {
  ticks: number[];
  yAt: (v: number) => number;
  format: (n: number) => string;
  width: number;
  side?: 'left' | 'right';
}) {
  return (
    <>
      {ticks.map((t) => (
        <View
          key={t}
          pointerEvents="none"
          style={[{ position: 'absolute', top: yAt(t) - 8, width, height: 16, justifyContent: 'center' }, side === 'left' ? { left: 0 } : { right: 0 }]}>
          <AppText
            variant="caption"
            color="textMuted"
            tabular
            numberOfLines={1}
            align={side === 'left' ? 'right' : 'left'}
            style={{ fontSize: 11, lineHeight: 14, paddingRight: side === 'left' ? 6 : 0, paddingLeft: side === 'right' ? 6 : 0 }}>
            {format(t)}
          </AppText>
        </View>
      ))}
    </>
  );
}

export function XAxisLabels({
  labels,
  indices,
  xAt,
  top,
  boundsW,
  slotW = 56,
}: {
  labels: string[];
  indices: Set<number>;
  xAt: (i: number) => number;
  top: number;
  boundsW: number;
  slotW?: number;
}) {
  return (
    <>
      {labels.map((l, i) =>
        indices.has(i) ? (
          <View
            key={`${i}-${l}`}
            pointerEvents="none"
            style={{ position: 'absolute', top, width: slotW, left: clamp(xAt(i) - slotW / 2, 0, boundsW - slotW) }}>
            <AppText variant="caption" color="textMuted" numberOfLines={1} align="center" style={{ fontSize: 11, lineHeight: 14 }}>
              {l}
            </AppText>
          </View>
        ) : null,
      )}
    </>
  );
}

export interface TipRow {
  color?: string;
  label?: string;
  value: string;
}

/** Compact callout centred on `x`, clamped inside `boundsW`. */
export function ChartTooltip({ x, top, boundsW, title, rows }: { x: number; top: number; boundsW: number; title: string; rows: TipRow[] }) {
  const [w, setW] = useState(0);
  const left = clamp(x - w / 2, 0, Math.max(0, boundsW - w));
  return (
    <View
      pointerEvents="none"
      onLayout={(e) => setW(e.nativeEvent.layout.width)}
      style={[
        {
          position: 'absolute',
          top,
          left,
          opacity: w ? 1 : 0,
          maxWidth: boundsW,
          backgroundColor: colors.surface,
          borderWidth: 1,
          borderColor: colors.border,
          borderRadius: radius.sm,
          paddingHorizontal: 10,
          paddingVertical: 6,
          gap: 2,
        },
        shadows.sm,
      ]}>
      <AppText variant="caption" color="textMuted" style={{ fontSize: 11, lineHeight: 14 }}>
        {title}
      </AppText>
      {rows.map((r, i) => (
        <View key={i} style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          {r.color ? <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: r.color }} /> : null}
          {r.label ? (
            <AppText variant="caption" color="textSecondary" style={{ fontSize: 11, lineHeight: 14 }}>
              {r.label}
            </AppText>
          ) : null}
          <AppText variant="captionMedium" tabular style={{ marginLeft: r.label ? 'auto' : 0, paddingLeft: r.label ? 8 : 0 }}>
            {r.value}
          </AppText>
        </View>
      ))}
    </View>
  );
}

/** Dark pill value tag anchored above a point. */
export function ValueTag({ x, y, boundsW, text }: { x: number; y: number; boundsW: number; text: string }) {
  const [w, setW] = useState(0);
  return (
    <View
      pointerEvents="none"
      onLayout={(e) => setW(e.nativeEvent.layout.width)}
      style={{
        position: 'absolute',
        top: Math.max(0, y - 30),
        left: clamp(x - w / 2, 0, Math.max(0, boundsW - w)),
        opacity: w ? 1 : 0,
        backgroundColor: colors.textPrimary,
        borderRadius: radius.xs,
        paddingHorizontal: 8,
        paddingVertical: 3,
      }}>
      <AppText variant="captionMedium" color="onPrimary" tabular numberOfLines={1} style={{ fontSize: 11, lineHeight: 14 }}>
        {text}
      </AppText>
    </View>
  );
}

/** Transparent responder surface reporting x within the plot (tap + drag). */
export function PlotTouch({
  left,
  top,
  width,
  height,
  onStart,
  onMove,
  onEnd,
}: {
  left: number;
  top: number;
  width: number;
  height: number;
  onStart: (x: number) => void;
  onMove: (x: number) => void;
  onEnd: () => void;
}) {
  return (
    <View
      style={{ position: 'absolute', left, top, width, height }}
      onStartShouldSetResponder={() => true}
      onMoveShouldSetResponder={() => true}
      onResponderTerminationRequest={() => false}
      onResponderGrant={(e: GestureResponderEvent) => onStart(e.nativeEvent.locationX)}
      onResponderMove={(e: GestureResponderEvent) => onMove(e.nativeEvent.locationX)}
      onResponderRelease={onEnd}
      onResponderTerminate={onEnd}
    />
  );
}
