/** Pure chart helpers: scales, paths, label selection, percentage rounding. */

export interface NiceScale {
  min: number;
  max: number;
  step: number;
  ticks: number[];
}

const niceStep = (raw: number): number => {
  const exp = Math.floor(Math.log10(raw));
  const f = raw / 10 ** exp;
  const nice = f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10;
  return nice * 10 ** exp;
};

/** Rounded axis ticks covering [min, max]; zero is always included. */
export function niceScale(minValue: number, maxValue: number, tickCount = 4): NiceScale {
  let lo = Math.min(minValue, 0);
  let hi = Math.max(maxValue, 0);
  if (hi === lo) hi = lo + 1;
  const step = niceStep((hi - lo) / Math.max(1, tickCount));
  lo = Math.floor(lo / step + 1e-9) * step;
  hi = Math.ceil(hi / step - 1e-9) * step;
  const ticks: number[] = [];
  const decimals = Math.max(0, 3 - Math.floor(Math.log10(step)));
  for (let v = lo; v <= hi + step / 2; v += step) ticks.push(Number(v.toFixed(decimals)));
  return { min: lo, max: hi, step, ticks };
}

export interface Pt {
  x: number;
  y: number;
}

/** Fritsch–Carlson tangents: the curve never overshoots the data. */
function tangents(p: Pt[]): number[] {
  const n = p.length;
  const d: number[] = [];
  for (let i = 0; i < n - 1; i++) d.push((p[i + 1].y - p[i].y) / (p[i + 1].x - p[i].x || 1));
  const m = [d[0]];
  for (let i = 1; i < n - 1; i++) m.push(d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2);
  m.push(d[n - 2]);
  for (let i = 0; i < n - 1; i++) {
    if (d[i] === 0) {
      m[i] = 0;
      m[i + 1] = 0;
      continue;
    }
    const a = m[i] / d[i];
    const b = m[i + 1] / d[i];
    const s = a * a + b * b;
    if (s > 9) {
      const t = 3 / Math.sqrt(s);
      m[i] = t * a * d[i];
      m[i + 1] = t * b * d[i];
    }
  }
  return m;
}

type Seg = [number, number, number, number, number, number];

function segments(p: Pt[], smooth: boolean): Seg[] {
  if (p.length < 2) return [];
  const m = smooth && p.length > 2 ? tangents(p) : null;
  return p.slice(1).map((b, i) => {
    const a = p[i];
    if (!m) return [a.x, a.y, b.x, b.y, b.x, b.y] as Seg;
    const dx = (b.x - a.x) / 3;
    return [a.x + dx, a.y + m[i] * dx, b.x - dx, b.y - m[i + 1] * dx, b.x, b.y] as Seg;
  });
}

const f = (n: number) => Number(n.toFixed(2));

/** SVG path for a polyline or monotone cubic curve through `p`. */
export function linePath(p: Pt[], smooth = true): string {
  if (p.length === 0) return '';
  if (p.length === 1) return `M${f(p[0].x)} ${f(p[0].y)}`;
  const straight = !smooth || p.length < 3;
  const segs = segments(p, !straight);
  return (
    `M${f(p[0].x)} ${f(p[0].y)}` +
    segs.map((s) => (straight ? `L${f(s[4])} ${f(s[5])}` : `C${s.map(f).join(' ')}`)).join('')
  );
}

export function areaPath(p: Pt[], baseY: number, smooth = true): string {
  if (p.length < 2) return '';
  return `${linePath(p, smooth)}L${f(p[p.length - 1].x)} ${f(baseY)}L${f(p[0].x)} ${f(baseY)}Z`;
}

/** Approximate path length (sampled), used for the draw-in animation. */
export function pathLength(p: Pt[], smooth = true): number {
  if (p.length < 2) return 0;
  const straight = !smooth || p.length < 3;
  let len = 0;
  let prev = p[0];
  let px = prev.x;
  let py = prev.y;
  segments(p, !straight).forEach((s) => {
    px = prev.x;
    py = prev.y;
    for (let t = 1; t <= 10; t++) {
      const u = t / 10;
      const k = 1 - u;
      const x = k * k * k * prev.x + 3 * k * k * u * s[0] + 3 * k * u * u * s[2] + u * u * u * s[4];
      const y = k * k * k * prev.y + 3 * k * k * u * s[1] + 3 * k * u * u * s[3] + u * u * u * s[5];
      len += Math.hypot(x - px, y - py);
      px = x;
      py = y;
    }
    prev = { x: s[4], y: s[5] };
  });
  return len + 2;
}

/** Bar with only its far end rounded; `h` is signed (negative = below the baseline). */
export function barPath(x: number, w: number, y0: number, h: number, r: number): string {
  'worklet';
  if (Math.abs(h) < 0.5 || w <= 0) return '';
  const rr = Math.min(r, w / 2, Math.abs(h));
  const y1 = y0 + h;
  const s = h < 0 ? -1 : 1;
  return (
    `M${x} ${y0}L${x} ${y1 - s * rr}Q${x} ${y1} ${x + rr} ${y1}` +
    `L${x + w - rr} ${y1}Q${x + w} ${y1} ${x + w} ${y1 - s * rr}L${x + w} ${y0}Z`
  );
}

/** Circular arc (angles in radians, 0 = 12 o'clock, clockwise). */
export function arcPath(cx: number, cy: number, r: number, a0: number, a1: number): string {
  'worklet';
  const sweep = a1 - a0;
  if (sweep <= 0.0001) return '';
  const pt = (a: number) => `${cx + r * Math.sin(a)} ${cy - r * Math.cos(a)}`;
  return `M${pt(a0)}A${r} ${r} 0 ${sweep > Math.PI ? 1 : 0} 1 ${pt(Math.min(a1, a0 + 2 * Math.PI - 0.0002))}`;
}

/** Whole-number percentages that always sum to 100 (largest remainder). */
export function percentages(values: number[]): number[] {
  const total = values.reduce((s, v) => s + Math.max(0, v), 0);
  if (total <= 0) return values.map(() => 0);
  const raw = values.map((v) => (Math.max(0, v) / total) * 100);
  const out = raw.map(Math.floor);
  let left = 100 - out.reduce((s, v) => s + v, 0);
  raw
    .map((r, i) => ({ i, rem: r - Math.floor(r) }))
    .sort((a, b) => b.rem - a.rem)
    .forEach(({ i }) => {
      if (left > 0) {
        out[i] += 1;
        left -= 1;
      }
    });
  return out;
}

/** Indices of x labels to show so they don't collide. */
export function pickLabelIndices(count: number, max: number): Set<number> {
  const out = new Set<number>();
  if (count <= 0) return out;
  if (count <= max) return new Set(Array.from({ length: count }, (_, i) => i));
  const stepN = Math.max(2, max);
  for (let k = 0; k < stepN; k++) out.add(Math.round((k * (count - 1)) / (stepN - 1)));
  return out;
}

export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export const isEmptyData = (all: number[][]): boolean =>
  all.every((vs) => vs.length === 0 || vs.every((v) => !v || !Number.isFinite(v)));

/** Strips characters that break `url(#id)` references on web. */
export const safeId = (raw: string) => raw.replace(/[^a-zA-Z0-9_-]/g, '');
