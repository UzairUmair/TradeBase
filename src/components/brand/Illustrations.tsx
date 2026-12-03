import type { ReactNode } from 'react';
import Svg, { Circle, G, Line, Path, Rect } from 'react-native-svg';

import { colors } from '@/theme';

/** Shared illustration language: flat planes, 2px ink outlines, mint fills. */
const INK = colors.textPrimary;
const EMERALD = colors.primary;
const MINT = colors.mint;
const MINT_SOFT = colors.mintSoft;
const MINT_LINE = colors.mintBorder;
const PAPER = colors.surface;
const RULE = colors.borderStrong;
const AMBER = colors.warning;
const AMBER_SOFT = colors.warningBg;
const AMBER_LINE = colors.warningBorder;

const line = { stroke: INK, strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round' } as const;

type SceneProps = { width?: number; height?: number };

function Scene({ width = 280, height = 200, label, children }: SceneProps & { label: string; children: ReactNode }) {
  return (
    <Svg width={width} height={height} viewBox="0 0 280 200" accessibilityRole="image" accessibilityLabel={label}>
      <Rect x={16} y={20} width={248} height={164} rx={28} fill={MINT_SOFT} />
      {children}
    </Svg>
  );
}

/** The logo's three slanted-top columns, reused as quiet decoration. */
function MiniColumns({ x, y, fill = MINT_LINE }: { x: number; y: number; fill?: string }) {
  return (
    <G transform={`translate(${x} ${y})`}>
      <Path d="M0 12 L8 8 V20 H0 Z" fill={fill} />
      <Path d="M12 7 L20 3 V20 H12 Z" fill={fill} />
      <Path d="M24 2 L32 -2 V20 H24 Z" fill={fill} />
    </G>
  );
}

export function IllustrationInvoices({ width, height }: SceneProps) {
  return (
    <Scene width={width} height={height} label="Invoice with a paid total">
      <MiniColumns x={36} y={130} />
      <Rect x={84} y={26} width={116} height={146} rx={8} fill={MINT} stroke={EMERALD} strokeWidth={1.5} />
      <Rect x={96} y={38} width={116} height={140} rx={8} fill={PAPER} {...line} />
      <Rect x={108} y={50} width={26} height={8} rx={2} fill={EMERALD} />
      <Line x1={176} y1={54} x2={200} y2={54} stroke={RULE} strokeWidth={2} strokeLinecap="round" />
      {[74, 90, 106].map((y) => (
        <G key={y}>
          <Line x1={108} y1={y} x2={150} y2={y} stroke={RULE} strokeWidth={2} strokeLinecap="round" />
          <Line x1={176} y1={y} x2={200} y2={y} stroke={RULE} strokeWidth={2} strokeLinecap="round" />
          <Line x1={108} y1={y + 8} x2={200} y2={y + 8} stroke={colors.border} strokeWidth={1} />
        </G>
      ))}
      <Rect x={104} y={128} width={100} height={26} rx={5} fill={MINT} />
      <Rect x={112} y={137} width={24} height={8} rx={2} fill={EMERALD} />
      <Rect x={168} y={136} width={28} height={10} rx={2} fill={INK} />
      <Circle cx={212} cy={156} r={19} fill={EMERALD} stroke={MINT_SOFT} strokeWidth={4} />
      <Path d="M203 156 L209.5 162.5 L221 150" fill="none" stroke={PAPER} strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" />
    </Scene>
  );
}

export function IllustrationInventory({ width, height }: SceneProps) {
  return (
    <Scene width={width} height={height} label="Shelves of stock with level bars">
      <Line x1={52} y1={34} x2={52} y2={172} {...line} />
      <Line x1={228} y1={34} x2={228} y2={172} {...line} />
      <Rect x={46} y={94} width={188} height={7} rx={1.5} fill={EMERALD} />
      <Rect x={46} y={165} width={188} height={7} rx={1.5} fill={EMERALD} />
      <Rect x={64} y={62} width={40} height={32} rx={2} fill={MINT} {...line} />
      <Line x1={84} y1={62} x2={84} y2={72} {...line} />
      <Rect x={110} y={46} width={34} height={48} rx={2} fill={PAPER} {...line} />
      <Rect x={110} y={58} width={34} height={10} fill={MINT} stroke={INK} strokeWidth={2} />
      <Rect x={150} y={68} width={28} height={26} rx={2} fill={MINT} {...line} />
      <Rect x={64} y={122} width={50} height={43} rx={2} fill={MINT} {...line} />
      <Line x1={64} y1={134} x2={114} y2={134} {...line} />
      <Rect x={120} y={136} width={34} height={29} rx={2} fill={PAPER} {...line} />
      <Rect x={160} y={146} width={28} height={19} rx={2} fill={MINT} {...line} />
      <Rect x={166} y={128} width={22} height={18} rx={2} fill={PAPER} {...line} />
      <Rect x={186} y={34} width={64} height={52} rx={8} fill={PAPER} {...line} />
      {[
        { y: 44, w: 38, c: EMERALD },
        { y: 56, w: 24, c: EMERALD },
        { y: 68, w: 9, c: AMBER },
      ].map((r) => (
        <G key={r.y}>
          <Rect x={196} y={r.y} width={44} height={6} rx={3} fill={colors.surfaceAlt} />
          <Rect x={196} y={r.y} width={r.w} height={6} rx={3} fill={r.c} />
        </G>
      ))}
    </Scene>
  );
}

export function IllustrationGrowth({ width, height }: SceneProps) {
  return (
    <Scene width={width} height={height} label="Rising columns on a ledger card">
      <Rect x={40} y={30} width={196} height={138} rx={10} fill={PAPER} {...line} />
      {[56, 76, 96, 116].map((y) => (
        <Line key={y} x1={54} y1={y} x2={222} y2={y} stroke={colors.border} strokeWidth={1.5} />
      ))}
      <Path d="M62 125 L90 110 V138 H62 Z" fill={MINT} stroke={INK} strokeWidth={2} strokeLinejoin="round" />
      <Path d="M104 106 L132 90 V138 H104 Z" fill={colors.secondary} stroke={INK} strokeWidth={2} strokeLinejoin="round" />
      <Path d="M146 80 L174 64 V138 H146 Z" fill={EMERALD} stroke={INK} strokeWidth={2} strokeLinejoin="round" />
      <Rect x={56} y={142} width={124} height={8} rx={2} fill={INK} />
      <Rect x={188} y={50} width={62} height={44} rx={8} fill={MINT} stroke={EMERALD} strokeWidth={1.5} />
      <Rect x={198} y={60} width={22} height={6} rx={3} fill={EMERALD} />
      <Rect x={198} y={72} width={40} height={10} rx={3} fill={INK} />
      <Path d="M200 124 L212 112 L220 118 L236 100" fill="none" stroke={EMERALD} strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" />
      <Path d="M228 100 H236 V108" fill="none" stroke={EMERALD} strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" />
    </Scene>
  );
}

export function IllustrationOffline({ width, height }: SceneProps) {
  return (
    <Scene width={width} height={height} label="Data saved on the device, syncing to the cloud later">
      <Rect x={38} y={40} width={72} height={126} rx={12} fill={PAPER} {...line} />
      <Line x1={64} y1={50} x2={84} y2={50} {...line} />
      <Rect x={50} y={62} width={48} height={74} rx={4} fill={MINT_SOFT} />
      <Path d="M57 92 V114 A17 6 0 0 0 91 114 V92" fill={MINT} {...line} />
      <Path d="M57 103 A17 6 0 0 0 91 103" fill="none" {...line} />
      <Path d="M57 92 A17 6 0 0 1 91 92 A17 6 0 0 1 57 92 Z" fill={PAPER} {...line} />
      <Circle cx={98} cy={140} r={11} fill={EMERALD} stroke={PAPER} strokeWidth={3} />
      <Path d="M93 140 L96.5 143.5 L103 136.5" fill="none" stroke={PAPER} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
      <Path d="M112 120 H210 V102" fill="none" stroke={INK} strokeWidth={2} strokeLinecap="round" strokeDasharray="2 7" />
      <Circle cx={160} cy={120} r={8} fill={AMBER_SOFT} stroke={AMBER} strokeWidth={2} />
      <Path d="M160 115.5 V120 L163 122" fill="none" stroke={AMBER} strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round" />
      <Path d="M182 100 H236 A15 15 0 0 0 236 70 A20 20 0 0 0 196 68 A17 17 0 0 0 182 100 Z" fill={PAPER} {...line} />
      <Path d="M202 80 A9 9 0 0 1 218 77" fill="none" stroke={EMERALD} strokeWidth={2.5} strokeLinecap="round" />
      <Path d="M219 71 V78 H212" fill="none" stroke={EMERALD} strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" />
      <Path d="M220 86 A9 9 0 0 1 204 89" fill="none" stroke={EMERALD} strokeWidth={2.5} strokeLinecap="round" />
      <Path d="M203 95 V88 H210" fill="none" stroke={EMERALD} strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" />
    </Scene>
  );
}

export function IllustrationSetup({ width, height }: SceneProps) {
  return (
    <Scene width={width} height={height} label="Checklist for first-time setup">
      <MiniColumns x={34} y={132} />
      <MiniColumns x={214} y={60} />
      <Rect x={84} y={30} width={112} height={142} rx={10} fill={PAPER} {...line} />
      <Rect x={116} y={22} width={48} height={18} rx={5} fill={EMERALD} stroke={INK} strokeWidth={2} />
      {[
        { y: 62, done: true },
        { y: 94, done: true },
        { y: 126, done: false },
      ].map((r) => (
        <G key={r.y}>
          <Rect x={98} y={r.y} width={18} height={18} rx={4.5} fill={r.done ? MINT : PAPER} {...line} />
          {r.done && (
            <Path d={`M102 ${r.y + 9.5} L106 ${r.y + 13.5} L112.5 ${r.y + 5}`} fill="none" stroke={EMERALD} strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" />
          )}
          <Line x1={126} y1={r.y + 5} x2={178} y2={r.y + 5} stroke={r.done ? INK : RULE} strokeWidth={2.5} strokeLinecap="round" />
          <Line x1={126} y1={r.y + 14} x2={160} y2={r.y + 14} stroke={RULE} strokeWidth={2} strokeLinecap="round" />
        </G>
      ))}
    </Scene>
  );
}

export type SpotKind =
  | 'invoices'
  | 'customers'
  | 'products'
  | 'inventory'
  | 'payments'
  | 'purchases'
  | 'expenses'
  | 'reports'
  | 'notifications'
  | 'search'
  | 'offline'
  | 'error'
  | 'success'
  | 'generic';

const spot = { stroke: INK, strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round' } as const;

const SPOTS: Record<SpotKind, { label: string; art: ReactNode }> = {
  invoices: {
    label: 'Invoice',
    art: (
      <>
        <Rect x={30} y={22} width={36} height={52} rx={5} fill={PAPER} {...spot} />
        <Line x1={37} y1={34} x2={59} y2={34} {...spot} />
        <Line x1={37} y1={43} x2={52} y2={43} {...spot} />
        <Rect x={37} y={55} width={22} height={9} rx={2} fill={EMERALD} />
      </>
    ),
  },
  customers: {
    label: 'People',
    art: (
      <>
        <Circle cx={48} cy={37} r={10} fill={PAPER} {...spot} />
        <Path d="M28 72 A20 18 0 0 1 68 72 Z" fill={MINT} {...spot} />
        <Line x1={40} y1={72} x2={56} y2={72} stroke={EMERALD} strokeWidth={3} strokeLinecap="round" />
      </>
    ),
  },
  products: {
    label: 'Product',
    art: (
      <>
        <Rect x={26} y={30} width={44} height={13} rx={3} fill={MINT} {...spot} />
        <Rect x={30} y={43} width={36} height={27} rx={3} fill={PAPER} {...spot} />
        <Rect x={43} y={43} width={10} height={12} fill={EMERALD} />
      </>
    ),
  },
  inventory: {
    label: 'Inventory',
    art: (
      <>
        <Rect x={26} y={66} width={44} height={5} rx={1.5} fill={EMERALD} />
        <Rect x={30} y={44} width={16} height={22} rx={2} fill={MINT} {...spot} />
        <Rect x={50} y={32} width={16} height={34} rx={2} fill={PAPER} {...spot} />
        <Line x1={50} y1={44} x2={66} y2={44} {...spot} />
      </>
    ),
  },
  payments: {
    label: 'Payments',
    art: (
      <>
        <Rect x={24} y={31} width={48} height={34} rx={5} fill={PAPER} {...spot} />
        <Circle cx={48} cy={48} r={8} fill={MINT} {...spot} />
        <Circle cx={33} cy={48} r={2} fill={EMERALD} />
        <Circle cx={63} cy={48} r={2} fill={EMERALD} />
      </>
    ),
  },
  purchases: {
    label: 'Purchases',
    art: (
      <>
        <Path d="M38 36 V32 A10 10 0 0 1 58 32 V36" fill="none" {...spot} />
        <Path d="M29 36 H67 L70 70 Q70 73 67 73 H29 Q26 73 26 70 Z" fill={MINT} {...spot} />
        <Line x1={41} y1={50} x2={55} y2={50} stroke={EMERALD} strokeWidth={3} strokeLinecap="round" />
      </>
    ),
  },
  expenses: {
    label: 'Expenses',
    art: (
      <>
        <Circle cx={46} cy={44} r={18} fill={PAPER} {...spot} />
        <Line x1={38} y1={44} x2={54} y2={44} stroke={EMERALD} strokeWidth={3} strokeLinecap="round" />
        <Path d="M66 56 V70 M60 64 L66 70 L72 64" fill="none" stroke={AMBER} strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" />
      </>
    ),
  },
  reports: {
    label: 'Reports',
    art: (
      <>
        <Path d="M28 56 L38 51 V70 H28 Z" fill={MINT} {...spot} />
        <Path d="M42 46 L54 40 V70 H42 Z" fill={PAPER} {...spot} />
        <Path d="M58 32 L68 26 V70 H58 Z" fill={EMERALD} {...spot} />
        <Line x1={24} y1={74} x2={72} y2={74} {...spot} />
      </>
    ),
  },
  notifications: {
    label: 'Notifications',
    art: (
      <>
        <Path d="M30 62 Q35 58 35 48 V43 A13 13 0 0 1 61 43 V48 Q61 58 66 62 Z" fill={MINT} {...spot} />
        <Path d="M43 68 A5 5 0 0 0 53 68" fill="none" {...spot} />
        <Circle cx={48} cy={27} r={2.5} fill={EMERALD} />
      </>
    ),
  },
  search: {
    label: 'Search',
    art: (
      <>
        <Circle cx={43} cy={43} r={16} fill={PAPER} {...spot} />
        <Path d="M36 40 A8 8 0 0 1 43 35" fill="none" stroke={EMERALD} strokeWidth={2.5} strokeLinecap="round" />
        <Line x1={55} y1={55} x2={69} y2={69} stroke={INK} strokeWidth={5} strokeLinecap="round" />
      </>
    ),
  },
  offline: {
    label: 'Offline',
    art: (
      <>
        <Path d="M30 62 H64 A11 11 0 0 0 64 40 A15 15 0 0 0 36 38 A12 12 0 0 0 30 62 Z" fill={MINT} {...spot} />
        <Line x1={28} y1={74} x2={68} y2={24} stroke={PAPER} strokeWidth={7} strokeLinecap="round" />
        <Line x1={28} y1={74} x2={68} y2={24} stroke={INK} strokeWidth={2} strokeLinecap="round" />
      </>
    ),
  },
  error: {
    label: 'Something went wrong',
    art: (
      <>
        <Path d="M48 24 L72 66 Q74 70 70 70 H26 Q22 70 24 66 Z" fill={AMBER_SOFT} {...spot} />
        <Line x1={48} y1={39} x2={48} y2={55} stroke={AMBER} strokeWidth={3} strokeLinecap="round" />
        <Circle cx={48} cy={62} r={2} fill={AMBER} />
      </>
    ),
  },
  success: {
    label: 'Success',
    art: (
      <>
        <Circle cx={48} cy={48} r={22} fill={EMERALD} {...spot} />
        <Path d="M37 49 L45 57 L60 40" fill="none" stroke={PAPER} strokeWidth={4} strokeLinecap="round" strokeLinejoin="round" />
      </>
    ),
  },
  generic: {
    label: 'Nothing here yet',
    art: (
      <>
        <Path d="M26 46 H38 L41 52 H55 L58 46 H70 V66 Q70 70 66 70 H30 Q26 70 26 66 Z" fill={PAPER} {...spot} />
        <Path d="M26 46 L32 28 H64 L70 46" fill={MINT} {...spot} />
      </>
    ),
  },
};

/** Quiet two-tone graphic for empty, error and success states. */
export function SpotIllustration({ kind, size = 96 }: { kind: SpotKind; size?: number }) {
  const { label, art } = SPOTS[kind];
  return (
    <Svg width={size} height={size} viewBox="0 0 96 96" accessibilityRole="image" accessibilityLabel={label}>
      <Circle cx={48} cy={48} r={44} fill={kind === 'error' ? AMBER_SOFT : MINT_SOFT} />
      {kind === 'error' && <Circle cx={48} cy={48} r={44} fill="none" stroke={AMBER_LINE} strokeWidth={1} />}
      {kind !== 'error' && <Circle cx={48} cy={48} r={44} fill="none" stroke={MINT_LINE} strokeWidth={1} />}
      {art}
    </Svg>
  );
}

/**
 * Rising columns for deep-emerald hero cards: white at low opacity, bleeding
 * off the bottom-right so it sits quietly behind text.
 */
export function HeroPattern({ width, height, opacity = 0.09 }: { width: number; height: number; opacity?: number }) {
  const size = Math.min(height * 1.5, width * 0.8);
  const s = size / 48;
  const tx = width - 42 * s + size * 0.06;
  const ty = height - 33 * s + size * 0.14;
  return (
    <Svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants">
      <G transform={`translate(${tx} ${ty}) scale(${s})`} fill="#FFFFFF">
        <Path d="M6 27.6 L15 22.4 V33 H6 Z" opacity={opacity * 0.7} />
        <Path d="M19.5 19.8 L28.5 14.6 V33 H19.5 Z" opacity={opacity * 0.85} />
        <Path d="M33 12 L42 6.8 V33 H33 Z" opacity={opacity} />
        <Rect x={6} y={36} width={36} height={6} rx={1.5} opacity={opacity * 0.7} />
      </G>
    </Svg>
  );
}
