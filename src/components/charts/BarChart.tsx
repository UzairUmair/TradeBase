import { useMemo, useRef, useState } from 'react';
import { View } from 'react-native';
import Animated, { useAnimatedProps, type SharedValue } from 'react-native-reanimated';
import Svg, { Circle, Line, Path } from 'react-native-svg';

import { colors } from '@/theme';
import { formatCompact } from '@/utils/format';

import { ChartTooltip, PlotTouch, XAxisLabels, YAxisLabels, labelWidth } from './ChartParts';
import { ChartEmpty } from './ChartEmpty';
import { SeriesPath } from './LineChart';
import { useChartWidth, useEntrance } from './hooks';
import { barPath, clamp, isEmptyData, linePath, niceScale, pathLength, pickLabelIndices, type Pt } from './utils';

const AnimatedPath = Animated.createAnimatedComponent(Path);

export interface BarSeries {
  key: string;
  label: string;
  color?: string;
  values: number[];
}

export interface BarOverlayLine {
  label: string;
  values: number[];
  color?: string;
  formatValue?: (n: number) => string;
}

export interface BarChartProps {
  labels: string[];
  series: BarSeries[];
  /** Overlay line on a secondary right axis (e.g. margin %). */
  line?: BarOverlayLine;
  height?: number;
  stacked?: boolean;
  interactive?: boolean;
  /** Controlled/initial selected group. */
  selectedIndex?: number;
  maxXLabels?: number;
  formatValue?: (n: number) => string;
  accessibilityLabel?: string;
  onSelect?: (index: number | null) => void;
}

const PAD_T = 12;
const PAD_B = 24;
const SERIES_COLORS = [colors.chart1, colors.chart3, colors.chart4, colors.chart5, colors.chart2, colors.chart6];

function Bar({
  x,
  w,
  y0,
  h,
  zeroY,
  r,
  color,
  opacity,
  progress,
}: {
  x: number;
  w: number;
  y0: number;
  h: number;
  zeroY: number;
  r: number;
  color: string;
  opacity: number;
  progress: SharedValue<number>;
}) {
  const props = useAnimatedProps(() => ({ d: barPath(x, w, zeroY + (y0 - zeroY) * progress.value, h * progress.value, r) }));
  return <AnimatedPath fill={color} opacity={opacity} animatedProps={props} />;
}

export function BarChart({
  labels,
  series,
  line,
  height = 200,
  stacked = false,
  interactive = true,
  selectedIndex,
  maxXLabels = 8,
  formatValue = formatCompact,
  accessibilityLabel,
  onSelect,
}: BarChartProps) {
  const [W, onLayout] = useChartWidth();
  const progress = useEntrance();
  const [sel, setSel] = useState<number | null>(selectedIndex ?? null);
  const [previousSelectedIndex, setPreviousSelectedIndex] = useState(selectedIndex);
  if (selectedIndex !== previousSelectedIndex) {
    setPreviousSelectedIndex(selectedIndex);
    if (selectedIndex !== undefined) setSel(selectedIndex);
  }
  const touch = useRef({ start: -1, prev: null as number | null, moved: false });

  const n = labels.length;
  const clean = useMemo(() => series.map((s) => labels.map((_, i) => (Number.isFinite(s.values[i]) ? s.values[i] : 0))), [series, labels]);
  const lineVals = useMemo(() => (line ? labels.map((_, i) => (Number.isFinite(line.values[i]) ? line.values[i] : 0)) : null), [line, labels]);
  const empty = n === 0 || series.length === 0 || isEmptyData(clean);

  const { lo, hi } = useMemo(() => {
    if (!stacked) return { lo: Math.min(0, ...clean.flat()), hi: Math.max(0, ...clean.flat()) };
    let lo = 0;
    let hi = 0;
    labels.forEach((_, i) => {
      lo = Math.min(lo, clean.reduce((s, v) => s + Math.min(0, v[i]), 0));
      hi = Math.max(hi, clean.reduce((s, v) => s + Math.max(0, v[i]), 0));
    });
    return { lo, hi };
  }, [clean, labels, stacked]);
  const scale = useMemo(() => niceScale(lo, hi, 4), [lo, hi]);
  const scale2 = useMemo(() => (lineVals ? niceScale(Math.min(...lineVals), Math.max(...lineVals), 4) : null), [lineVals]);
  const fmt2 = line?.formatValue ?? formatValue;

  const padL = labelWidth(scale.ticks.map(formatValue));
  const padR = scale2 ? labelWidth(scale2.ticks.map(fmt2)) : 10;
  const plotW = Math.max(0, W - padL - padR);
  const plotH = Math.max(0, height - PAD_T - PAD_B);
  const yAt = (v: number) => PAD_T + plotH * (1 - (v - scale.min) / (scale.max - scale.min || 1));
  const yAt2 = (v: number) => (scale2 ? PAD_T + plotH * (1 - (v - scale2.min) / (scale2.max - scale2.min || 1)) : 0);
  const groupW = n ? plotW / n : 0;
  const xMid = (i: number) => padL + groupW * (i + 0.5);
  const zeroY = yAt(0);

  const k = stacked ? 1 : series.length;
  const gap = 3;
  const barW = Math.max(2, Math.min(stacked ? 40 : 28, (groupW * 0.66 - gap * (k - 1)) / k));
  const colorOf = (i: number) => series[i].color ?? SERIES_COLORS[i % SERIES_COLORS.length];
  const lineColor = line?.color ?? colors.chart4;

  const linePts: Pt[] = lineVals ? lineVals.map((v, i) => ({ x: xMid(i), y: yAt2(v) })) : [];
  const peak = useMemo(() => {
    const tot = labels.map((_, i) => (stacked ? clean.reduce((s, v) => s + v[i], 0) : Math.max(...clean.map((v) => v[i]))));
    let b = 0;
    tot.forEach((t, i) => t > tot[b] && (b = i));
    return { i: b, v: tot[b] };
  }, [clean, labels, stacked]);
  const label =
    accessibilityLabel ??
    (empty ? 'Bar chart, no data' : `${series[0].label} bar chart, ${n} groups, highest ${formatValue(peak.v)} on ${labels[peak.i]}`);

  if (empty) return <ChartEmpty height={height} />;

  const update = (i: number | null) => {
    setSel(i);
    onSelect?.(i);
  };
  const idxAt = (x: number) => clamp(Math.floor(x / (groupW || 1)), 0, n - 1);

  const bars: React.ReactNode[] = [];
  labels.forEach((_, gi) => {
    const dim = sel !== null && sel !== gi ? 0.35 : 1;
    if (stacked) {
      let pos = 0;
      let neg = 0;
      const lastPos = clean.reduce((acc, v, si) => (v[gi] > 0 ? si : acc), -1);
      const lastNeg = clean.reduce((acc, v, si) => (v[gi] < 0 ? si : acc), -1);
      clean.forEach((v, si) => {
        const val = v[gi];
        if (!val) return;
        const from = val > 0 ? pos : neg;
        const to = from + val;
        if (val > 0) pos = to;
        else neg = to;
        const top = si === (val > 0 ? lastPos : lastNeg);
        bars.push(
          <Bar key={`${gi}-${si}`} x={xMid(gi) - barW / 2} w={barW} y0={yAt(from)} h={yAt(to) - yAt(from)} zeroY={zeroY} r={top ? 4 : 0} color={colorOf(si)} opacity={dim} progress={progress} />,
        );
      });
    } else {
      const start = xMid(gi) - (barW * k + gap * (k - 1)) / 2;
      clean.forEach((v, si) =>
        bars.push(
          <Bar key={`${gi}-${si}`} x={start + si * (barW + gap)} w={barW} y0={zeroY} h={yAt(v[gi]) - zeroY} zeroY={zeroY} r={4} color={colorOf(si)} opacity={dim} progress={progress} />,
        ),
      );
    }
  });

  const tipRows = (i: number) => [
    ...series.map((s, si) => ({ color: colorOf(si), label: series.length > 1 || line ? s.label : undefined, value: formatValue(clean[si][i]) })),
    ...(line && lineVals ? [{ color: lineColor, label: line.label, value: fmt2(lineVals[i]) }] : []),
  ];

  return (
    <View onLayout={onLayout} style={{ height }} accessible accessibilityRole="image" accessibilityLabel={label}>
      {W > 0 ? (
        <>
          <Svg width={W} height={height} style={{ position: 'absolute' }} pointerEvents="none">
            {scale.ticks.map((t) => (
              <Line key={t} x1={padL} x2={W - padR} y1={yAt(t)} y2={yAt(t)} stroke={t === 0 && scale.min < 0 ? colors.borderStrong : colors.divider} strokeWidth={1} />
            ))}
            {bars}
            {lineVals ? (
              <>
                <SeriesPath d={linePath(linePts, true)} len={pathLength(linePts, true)} color={lineColor} gradId="" progress={progress} />
                {linePts.map((p, i) => (
                  <Circle key={i} cx={p.x} cy={p.y} r={sel === i ? 4 : 2.5} fill={colors.surface} stroke={lineColor} strokeWidth={1.75} />
                ))}
              </>
            ) : null}
          </Svg>
          <YAxisLabels ticks={scale.ticks} yAt={yAt} format={formatValue} width={padL} />
          {scale2 ? <YAxisLabels ticks={scale2.ticks} yAt={yAt2} format={fmt2} width={padR} side="right" /> : null}
          <XAxisLabels labels={labels} indices={pickLabelIndices(n, maxXLabels)} xAt={xMid} top={height - PAD_B + 6} boundsW={W} slotW={Math.max(32, Math.min(64, groupW))} />
          {sel !== null && sel < n ? <ChartTooltip x={xMid(sel)} top={0} boundsW={W} title={labels[sel]} rows={tipRows(sel)} /> : null}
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
