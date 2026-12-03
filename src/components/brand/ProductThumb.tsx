import { ImageOff } from 'lucide-react-native';
import type { ReactNode } from 'react';
import { View } from 'react-native';
import Svg, { Circle, Ellipse, G, Line, Path, Rect } from 'react-native-svg';

import type { ProductImageKey } from '@/types/models';
import { colors } from '@/theme';

const OUT = colors.textSecondary;
const MINT = colors.mint;
const SOFT = colors.mintSoft;
const EMERALD = colors.primary;
const PAPER = colors.surface;
const WARM = colors.warningBorder;

const stroke = { stroke: OUT, strokeWidth: 1.75, strokeLinecap: 'round', strokeLinejoin: 'round' } as const;

/** Flat two-tone glyphs on a 48 grid; one muted warm accent for food packs. */
const GLYPHS: Record<ProductImageKey, ReactNode> = {
  bulb: (
    <>
      <Path d="M24 6 A12 12 0 0 1 31 27.7 V32 H17 V27.7 A12 12 0 0 1 24 6 Z" fill={MINT} />
      <Rect x={18} y={32} width={12} height={6} rx={1.5} fill={EMERALD} />
      <Line x1={21} y1={42} x2={27} y2={42} />
      <Path d="M20.5 22 L24 17.5 L27.5 22" fill="none" stroke={EMERALD} />
    </>
  ),
  cable: (
    <>
      <Path d="M12 31 C12 20 36 28 36 17" fill="none" strokeWidth={2.5} />
      <Rect x={7} y={31} width={10} height={10} rx={2.5} fill={EMERALD} />
      <Rect x={31} y={7} width={10} height={10} rx={2.5} fill={MINT} />
    </>
  ),
  charger: (
    <>
      <Rect x={18} y={5} width={3.5} height={7} rx={1} fill={OUT} />
      <Rect x={26.5} y={5} width={3.5} height={7} rx={1} fill={OUT} />
      <Rect x={12} y={12} width={24} height={28} rx={5} fill={MINT} />
      <Rect x={19} y={29} width={10} height={5} rx={1.5} fill={EMERALD} />
    </>
  ),
  plug: (
    <>
      <Rect x={18} y={7} width={3.5} height={9} rx={1} fill={OUT} />
      <Rect x={26.5} y={7} width={3.5} height={9} rx={1} fill={OUT} />
      <Rect x={11} y={16} width={26} height={18} rx={6} fill={MINT} />
      <Path d="M24 34 V42" strokeWidth={4} stroke={EMERALD} />
    </>
  ),
  powerbank: (
    <>
      <Rect x={12} y={6} width={24} height={36} rx={5} fill={MINT} />
      <Line x1={19} y1={6} x2={29} y2={6} stroke={EMERALD} strokeWidth={3} />
      <Rect x={17} y={17} width={14} height={3.5} rx={1.75} fill={EMERALD} stroke="none" />
      <Rect x={17} y={24} width={14} height={3.5} rx={1.75} fill={EMERALD} stroke="none" />
      <Rect x={17} y={31} width={7} height={3.5} rx={1.75} fill={PAPER} stroke="none" />
    </>
  ),
  fan: (
    <>
      <Line x1={24} y1={33} x2={24} y2={40} />
      <Rect x={14} y={40} width={20} height={3.5} rx={1.5} fill={OUT} />
      <Circle cx={24} cy={20} r={14} fill={SOFT} />
      {[0, 120, 240].map((a) => (
        <Ellipse key={a} cx={24} cy={12.5} rx={3.5} ry={6} fill={MINT} transform={`rotate(${a} 24 20)`} />
      ))}
      <Circle cx={24} cy={20} r={3} fill={EMERALD} />
    </>
  ),
  switch: (
    <>
      <Rect x={11} y={7} width={26} height={34} rx={4.5} fill={SOFT} />
      <Rect x={18} y={14} width={12} height={20} rx={2.5} fill={MINT} />
      <Rect x={18} y={14} width={12} height={10} rx={2.5} fill={EMERALD} />
    </>
  ),
  battery: (
    <>
      <Rect x={20} y={6} width={8} height={5} rx={1.5} fill={OUT} />
      <Rect x={14} y={10} width={20} height={32} rx={3.5} fill={MINT} />
      <Rect x={14} y={20} width={20} height={11} fill={EMERALD} />
      <Path d="M24 22.5 V28.5 M21 25.5 H27" stroke={PAPER} />
    </>
  ),
  phone: (
    <>
      <Rect x={14} y={5} width={20} height={38} rx={4.5} fill={PAPER} />
      <Rect x={17.5} y={10} width={13} height={25} rx={1.5} fill={MINT} stroke="none" />
      <Path d="M20 30 L24 24 L28 27" fill="none" stroke={EMERALD} />
      <Line x1={21.5} y1={39.5} x2={26.5} y2={39.5} />
    </>
  ),
  headphones: (
    <>
      <Path d="M10 28 V24 A14 14 0 0 1 38 24 V28" fill="none" strokeWidth={2.5} />
      <Rect x={8} y={26} width={8} height={14} rx={3.5} fill={EMERALD} />
      <Rect x={32} y={26} width={8} height={14} rx={3.5} fill={EMERALD} />
    </>
  ),
  speaker: (
    <>
      <Rect x={12} y={5} width={24} height={38} rx={5} fill={MINT} />
      <Circle cx={24} cy={15} r={3} fill={PAPER} />
      <Circle cx={24} cy={30} r={8.5} fill={EMERALD} />
      <Circle cx={24} cy={30} r={3} fill={MINT} />
    </>
  ),
  tv: (
    <>
      <Rect x={6} y={9} width={36} height={25} rx={3.5} fill={MINT} />
      <Rect x={10} y={13} width={28} height={17} rx={1.5} fill={EMERALD} stroke="none" />
      <Path d="M14 26 L20 20 L25 24 L33 17" fill="none" stroke={PAPER} />
      <Path d="M24 34 V39 M16 40 H32" />
    </>
  ),
  iron: (
    <>
      <Path d="M6 35 L15 21 H31 C37 21 41 28 41 35 Z" fill={MINT} />
      <Path d="M20 21 V17 Q20 12 25 12 H28 Q32 12 32 17 V21" fill="none" />
      <Rect x={6} y={35} width={35} height={5} rx={2.5} fill={EMERALD} />
    </>
  ),
  kettle: (
    <>
      <Path d="M13 40 L15 19 H33 L35 40 Z" fill={MINT} />
      <Rect x={17} y={14} width={14} height={5} rx={2} fill={PAPER} />
      <Line x1={24} y1={10} x2={24} y2={14} />
      <Path d="M34 25 L41 17" strokeWidth={2.5} />
      <Path d="M14 23 C6 23 6 35 13 35" fill="none" />
      <Rect x={13.5} y={32} width={21} height={6} fill={EMERALD} stroke="none" />
    </>
  ),
  rice: (
    <>
      <Path d="M14 13 H34 L38 40 Q38.5 43 35.5 43 H12.5 Q9.5 43 10 40 Z" fill={MINT} />
      <Rect x={15} y={7} width={18} height={6} rx={2.5} fill={WARM} />
      <Rect x={16} y={22} width={16} height={12} rx={2.5} fill={PAPER} />
      <Ellipse cx={21} cy={28} rx={1.8} ry={3} fill={EMERALD} stroke="none" transform="rotate(-25 21 28)" />
      <Ellipse cx={27} cy={28} rx={1.8} ry={3} fill={EMERALD} stroke="none" transform="rotate(25 27 28)" />
    </>
  ),
  flour: (
    <>
      <Path d="M12 9 H36 V41 H12 Z" fill={SOFT} />
      <Path d="M12 14 H36" />
      <Line x1={24} y1={36} x2={24} y2={22} stroke={EMERALD} />
      <Ellipse cx={20.5} cy={25} rx={2} ry={3.5} fill={EMERALD} stroke="none" transform="rotate(-35 20.5 25)" />
      <Ellipse cx={27.5} cy={25} rx={2} ry={3.5} fill={EMERALD} stroke="none" transform="rotate(35 27.5 25)" />
      <Ellipse cx={20.5} cy={31} rx={2} ry={3.5} fill={MINT} transform="rotate(-35 20.5 31)" strokeWidth={1.25} />
      <Ellipse cx={27.5} cy={31} rx={2} ry={3.5} fill={MINT} transform="rotate(35 27.5 31)" strokeWidth={1.25} />
    </>
  ),
  oil: (
    <>
      <Rect x={21} y={5} width={6} height={6} rx={1.5} fill={EMERALD} />
      <Path d="M18 17 Q18 12 22 11 H26 Q30 12 30 17 V40 Q30 43 27 43 H21 Q18 43 18 40 Z" fill={WARM} />
      <Rect x={18} y={24} width={12} height={12} fill={PAPER} />
      <Path d="M24 27 Q27 31 24 33.5 Q21 31 24 27 Z" fill={EMERALD} stroke="none" />
    </>
  ),
  tea: (
    <>
      <Rect x={10} y={14} width={28} height={28} rx={3} fill={MINT} />
      <Rect x={9} y={9} width={30} height={7} rx={2.5} fill={EMERALD} />
      <Path d="M18 36 Q17 25 30 25 Q31 36 18 36 Z" fill={PAPER} />
      <Path d="M18 36 L25 29" />
    </>
  ),
  sugar: (
    <>
      <Path d="M12 9 H36 V41 H12 Z" fill={SOFT} />
      <Path d="M12 14 H36" />
      <Rect x={16} y={29} width={8} height={8} rx={1.5} fill={PAPER} />
      <Rect x={24} y={29} width={8} height={8} rx={1.5} fill={MINT} />
      <Rect x={20} y={21} width={8} height={8} rx={1.5} fill={PAPER} />
    </>
  ),
  soap: (
    <>
      <Rect x={7} y={19} width={32} height={20} rx={6} fill={MINT} />
      <Rect x={12} y={24} width={22} height={10} rx={4} fill={SOFT} stroke="none" />
      <Circle cx={36} cy={11} r={4.5} fill={PAPER} />
      <Circle cx={29} cy={9} r={2.5} fill={PAPER} />
      <Circle cx={42} cy={5.5} r={2} fill={PAPER} />
    </>
  ),
  detergent: (
    <>
      <Rect x={17} y={5} width={14} height={6} rx={2} fill={EMERALD} />
      <Path d="M20 11 H28 L33 17 H15 Z" fill={SOFT} />
      <Rect x={12} y={17} width={24} height={26} rx={4.5} fill={MINT} />
      <Rect x={16} y={24} width={16} height={12} rx={2} fill={EMERALD} stroke="none" />
      <Path d="M24 26.5 Q27.5 31 24 33.5 Q20.5 31 24 26.5 Z" fill={PAPER} stroke="none" />
    </>
  ),
  biscuits: (
    <>
      <Rect x={12} y={7} width={24} height={34} rx={2.5} fill={MINT} />
      <Path d="M12 12 H36 M12 36 H36" strokeWidth={1.25} />
      <Circle cx={24} cy={24} r={7} fill={WARM} />
      <Circle cx={22} cy={22} r={1} fill={OUT} stroke="none" />
      <Circle cx={26} cy={23} r={1} fill={OUT} stroke="none" />
      <Circle cx={23.5} cy={27} r={1} fill={OUT} stroke="none" />
    </>
  ),
  drink: (
    <>
      <Rect x={15} y={6} width={18} height={36} rx={4.5} fill={MINT} />
      <Path d="M15 12 H33" />
      <Rect x={15} y={19} width={18} height={13} fill={EMERALD} />
      <Path d="M24 21.5 Q27.5 26 24 29.5 Q20.5 26 24 21.5 Z" fill={PAPER} stroke="none" />
    </>
  ),
  milk: (
    <>
      <Path d="M14 19 L18 8 H30 L34 19 Z" fill={SOFT} />
      <Rect x={14} y={19} width={20} height={23} fill={PAPER} />
      <Rect x={18} y={25} width={12} height={11} rx={2} fill={MINT} stroke="none" />
      <Path d="M24 26.5 Q27 30.5 24 33.5 Q21 30.5 24 26.5 Z" fill={EMERALD} stroke="none" />
    </>
  ),
  spice: (
    <>
      <Rect x={16} y={5} width={16} height={7} rx={2.5} fill={EMERALD} />
      <Rect x={14} y={12} width={20} height={30} rx={5} fill={WARM} />
      <Rect x={14} y={21} width={20} height={13} fill={PAPER} />
      <Circle cx={21} cy={27.5} r={1.4} fill={EMERALD} stroke="none" />
      <Circle cx={27} cy={27.5} r={1.4} fill={EMERALD} stroke="none" />
    </>
  ),
  box: (
    <>
      <Rect x={8} y={17} width={32} height={23} rx={2} fill={MINT} />
      <Rect x={6} y={11} width={36} height={8} rx={2} fill={EMERALD} />
      <Rect x={20} y={19} width={8} height={10} fill={PAPER} />
    </>
  ),
};

export function ProductThumb({
  image,
  size = 48,
  radius,
}: {
  image: ProductImageKey | null;
  size?: number;
  radius?: number;
}) {
  const art = size * 0.72;
  return (
    <View
      accessibilityRole="image"
      accessibilityLabel={image ? `${image} product image` : 'No product image'}
      style={{
        width: size,
        height: size,
        borderRadius: radius ?? size * 0.22,
        backgroundColor: colors.surfaceAlt,
        borderWidth: 1,
        borderColor: colors.border,
        alignItems: 'center',
        justifyContent: 'center',
        overflow: 'hidden',
      }}>
      {image ? (
        <Svg width={art} height={art} viewBox="0 0 48 48">
          <G {...stroke} fill="none">
            {GLYPHS[image]}
          </G>
        </Svg>
      ) : (
        <ImageOff size={size * 0.4} color={colors.textDisabled} strokeWidth={1.75} />
      )}
    </View>
  );
}

export const PRODUCT_IMAGE_KEYS = Object.keys(GLYPHS) as ProductImageKey[];
