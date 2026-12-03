import { useId, useMemo, useRef, useState } from 'react';
import { View } from 'react-native';
import Animated, { useAnimatedProps, useAnimatedStyle, type SharedValue } from 'react-native-reanimated';
import Svg, { Circle, Defs, G, Line, LinearGradient, Path, Stop } from 'react-native-svg';

import { colors } from '@/theme';
import { formatCompact } from '@/utils/format';

import { ChartTooltip, PlotTouch, ValueTag, XAxisLabels, YAxisLabels, labelWidth } from './ChartParts';
import { ChartEmpty } from './ChartEmpty';
import { useChartWidth, useEntrance } from './hooks';
import { areaPath, clamp, isEmptyData, linePath, niceScale, pathLength, pickLabelIndices, safeId, type Pt } from './utils';

const AnimatedPath = Animated.createAnimatedComponent(Path);
const AnimatedG = Animated.createAnimatedComponent(G);

export interface LineSeries {
  key: string;
  label: string;
  color?: string;
  values: number[];
  dashed?: boolean;
}

export interface LineChartProps {
  labels: string[];
  series: LineSeries[];
  height?: number;
  area?: boolean;
  /** Monotone cubic smoothing (never overshoots the data). Default true. */
  smooth?: boolean;
  interactive?: boolean;
  maxXLabels?: number;
  formatValue?: (n: number) => string;
  accessibilityLabel?: string;
  onSelect?: (index: number | null) => void;
}

const PAD_T = 30;
const PAD_B = 24;
const PAD_R = 10;
const INSET = 6;
const SERIES_COLORS = [colors.chart1, colors.chart4, colors.chart5, colors.chart3, colors.chart2, colors.chart6];

export function SeriesPath({
  d,
  areaD,
  len,
  color,
  dashed,
  gradId,
  progress,
}: {
  d: string;
  areaD?: string;
  len: number;
  color: string;
  dashed?: boolean;
  gradId: string;
  progress: SharedValue<number>;
}) {
  const lineProps = useAnimatedProps(() => ({
    opacity: dashed ? progress.value : 1,
    strokeDashoffset: dashed ? 0 : len * (1 - progress.value),
  }));
  const areaProps = useAnimatedProps(() => ({ opacity: progress.value }));
  return (
    <>
      {areaD ? <AnimatedPath d={areaD} fill={`url(#${gradId})`} animatedProps={areaProps} /> : null}
      <AnimatedPath
        d={d}
        stroke={color}
        strokeWidth={2}
        fill="none"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeDasharray={dashed ? '5 5' : [len, len]}
        animatedProps={lineProps}
      />
    </>
  );
}

export function LineChart({
  labels,
  series,
  height = 200,
  area = false,
  smooth = true,
  interactive = true,
  maxXLabels = 6,
  formatValue = formatCompact,
  accessibilityLabel,
  onSelect,
}: LineChartProps) {
  const [W, onLayout] = useChartWidth();
  const progress = useEntrance();
  const uid = safeId(useId());
  const [sel, setSel] = useState<number | null>(null);
  const touch = useRef({ start: -1, prev: null as number | null, moved: false });

  const n = labels.length;
  const clean = useMemo(() => series.map((s) => s.values.slice(0, n).map((v) => (Number.isFinite(v) ? v : 0))), [series, n]);
  const empty = n === 0 || series.length === 0 || isEmptyData(clean);

  const scale = useMemo(() => {
    const all = clean.flat();
    return niceScale(Math.min(0, ...all), Math.max(0, ...all), 4);
  }, [clean]);
  const padL = labelWidth(scale.ticks.map(formatValue));
  const plotW = Math.max(0, W - padL - PAD_R);
  const plotH = Math.max(0, height - PAD_T - PAD_B);
  const xAt = (i: number) => padL + INSET + (n <= 1 ? (plotW - INSET * 2) / 2 : (i * (plotW - INSET * 2)) / (n - 1));
  const yAt = (v: number) => PAD_T + plotH * (1 - (v - scale.min) / (scale.max - scale.min || 1));
  const baseY = yAt(0);

  const geo = useMemo(
    () =>
      clean.map((vals) => {
        const pts: Pt[] = vals.map((v, i) => ({ x: xAt(i), y: yAt(v) }));
        return { pts, d: linePath(pts, smooth), areaD: areaPath(pts, baseY, smooth), len: pathLength(pts, smooth) };
      }),
    [clean, W, height, smooth, scale], // eslint-disable-line react-hooks/exhaustive-deps
  );

  const lastOpacity = useAnimatedStyle(() => ({ opacity: progress.value }));
  const markerProps = useAnimatedProps(() => ({ opacity: progress.value }));

  const hi = useMemo(() => {
    let best = { v: -Infinity, i: 0 };
    (clean[0] ?? []).forEach((v, i) => v > best.v && (best = { v, i }));
    return best;
  }, [clean]);
  const label =
    accessibilityLabel ??
    (empty
      ? 'Line chart, no data'
      : `${series[0].label} chart, ${n} point${n === 1 ? '' : 's'}, highest ${formatValue(hi.v)} on ${labels[hi.i]}`);

  if (empty) return <ChartEmpty height={height} />;

  const idxAt = (x: number) => clamp(n <= 1 ? 0 : Math.round(((x - INSET) / (plotW - INSET * 2)) * (n - 1)), 0, n - 1);
  const update = (i: number | null) => {
    setSel(i);
    onSelect?.(i);
  };
  const colorOf = (i: number) => series[i].color ?? SERIES_COLORS[i % SERIES_COLORS.length];
  const labelIdx = pickLabelIndices(n, maxXLabels);
  const lastI = n - 1;
  const showSel = sel !== null && sel < n;

  return (
    <View onLayout={onLayout} style={{ height }} accessible accessibilityRole="image" accessibilityLabel={label}>
      {W > 0 ? (
        <>
          <Svg width={W} height={height} style={{ position: 'absolute' }} pointerEvents="none">
            <Defs>
              {series.map((_, si) => (
                <LinearGradient key={si} id={`${uid}g${si}`} x1="0" y1="0" x2="0" y2="1">
                  <Stop offset="0" stopColor={colorOf(si)} stopOpacity={0.14} />
                  <Stop offset="1" stopColor={colorOf(si)} stopOpacity={0} />
                </LinearGradient>
              ))}
            </Defs>
            {scale.ticks.map((t) => (
              <Line
                key={t}
                x1={padL}
                x2={W - PAD_R}
                y1={yAt(t)}
                y2={yAt(t)}
                stroke={t === 0 && scale.min < 0 ? colors.borderStrong : colors.divider}
                strokeWidth={1}
              />
            ))}
            {geo.map((g, si) => (
              <SeriesPath
                key={series[si].key}
                d={g.d}
                areaD={area && si === 0 ? g.areaD : undefined}
                len={g.len}
                color={colorOf(si)}
                dashed={series[si].dashed}
                gradId={`${uid}g${si}`}
                progress={progress}
              />
            ))}
            {showSel ? (
              <Line x1={xAt(sel)} x2={xAt(sel)} y1={PAD_T - 4} y2={PAD_T + plotH} stroke={colors.borderStrong} strokeWidth={1} strokeDasharray="3 3" />
            ) : null}
            {showSel
              ? geo.map((g, si) => (
                  <Circle key={series[si].key} cx={g.pts[sel].x} cy={g.pts[sel].y} r={4.5} fill={colors.surface} stroke={colorOf(si)} strokeWidth={2} />
                ))
              : geo.map((g, si) => (
                  <AnimatedG key={series[si].key} animatedProps={markerProps}>
                    <Circle cx={g.pts[lastI].x} cy={g.pts[lastI].y} r={4} fill={colors.surface} stroke={colorOf(si)} strokeWidth={2} />
                  </AnimatedG>
                ))}
          </Svg>
          <YAxisLabels ticks={scale.ticks} yAt={yAt} format={formatValue} width={padL} />
          <XAxisLabels labels={labels} indices={labelIdx} xAt={xAt} top={height - PAD_B + 6} boundsW={W} />
          {showSel ? (
            <ChartTooltip
              x={xAt(sel)}
              top={0}
              boundsW={W}
              title={labels[sel]}
              rows={series.map((s, si) => ({
                color: colorOf(si),
                label: series.length > 1 ? s.label : undefined,
                value: formatValue(clean[si][sel]),
              }))}
            />
          ) : (
            <Animated.View pointerEvents="none" style={[{ position: 'absolute', left: 0, top: 0, width: W, height }, lastOpacity]}>
              <ValueTag x={geo[0].pts[lastI].x} y={geo[0].pts[lastI].y} boundsW={W} text={formatValue(clean[0][lastI])} />
            </Animated.View>
          )}
          {interactive ? (
            <PlotTouch
              left={padL}
              top={0}
              width={plotW}
              height={height - PAD_B}
              onStart={(x) => {
                const i = idxAt(x);
                touch.current = { start: i, prev: sel, moved: false };
                update(i);
              }}
              onMove={(x) => {
                touch.current.moved = true;
                update(idxAt(x));
              }}
              onEnd={() => {
                const t = touch.current;
                if (!t.moved && t.prev === t.start) update(null);
              }}
            />
          ) : null}
        </>
      ) : null}
    </View>
  );
}
