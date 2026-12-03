import type { ReactNode } from 'react';
import { Text, View, type StyleProp, type TextProps, type TextStyle, type ViewStyle } from 'react-native';

import { LogoMark } from '@/components/brand/Logo';
import { colors, fonts } from '@/theme';

import type { DocBusiness, DocParty } from './types';
import { FOOTER_NOTE } from './utils';

/** A4 logical canvas. */
export const PAGE = { w: 595, h: 842 } as const;

/** Paper palette, derived from the app tokens. */
export const paper = {
  sheet: colors.surface,
  ink: colors.textPrimary,
  sub: colors.textSecondary,
  faint: colors.textMuted,
  rule: colors.borderStrong,
  hair: colors.divider,
  tint: colors.surfaceAlt,
  accent: colors.primary,
  deep: colors.primaryDeep,
  mint: colors.mint,
  mintSoft: colors.mintSoft,
  onDeep: colors.onPrimary,
  onDeepMuted: colors.onPrimaryMuted,
} as const;

type Kind = 'label' | 'small' | 'body' | 'strong' | 'h' | 'title' | 'big';
const KINDS: Record<Kind, { size: number; weight: keyof typeof fonts; color: string; upper?: boolean; ls?: number }> = {
  label: { size: 6.5, weight: 'semibold', color: paper.faint, upper: true, ls: 0.7 },
  small: { size: 7.5, weight: 'regular', color: paper.sub },
  body: { size: 8.5, weight: 'regular', color: paper.ink },
  strong: { size: 8.5, weight: 'semibold', color: paper.ink },
  h: { size: 11, weight: 'semibold', color: paper.ink },
  title: { size: 20, weight: 'bold', color: paper.ink, ls: -0.4 },
  big: { size: 26, weight: 'bold', color: paper.ink, ls: -0.6 },
};

export interface DocTextProps extends Omit<TextProps, 'style'> {
  kind?: Kind;
  size?: number;
  weight?: 'regular' | 'medium' | 'semibold' | 'bold';
  color?: string;
  align?: 'left' | 'center' | 'right';
  upper?: boolean;
  letterSpacing?: number;
  style?: StyleProp<TextStyle>;
}

/** Paper text: always LTR English, Inter, tabular figures, not scaled by OS font size. */
export function DocText({ kind = 'body', size, weight, color, align, upper, letterSpacing, style, ...rest }: DocTextProps) {
  const k = KINDS[kind];
  const fs = size ?? k.size;
  return (
    <Text
      allowFontScaling={false}
      {...rest}
      style={[
        {
          fontFamily: fonts[weight ?? k.weight],
          fontSize: fs,
          lineHeight: Math.round(fs * 1.4 * 10) / 10,
          color: color ?? k.color,
          letterSpacing: letterSpacing ?? k.ls ?? 0,
          textAlign: align ?? 'left',
          writingDirection: 'ltr',
          fontVariant: ['tabular-nums'],
        },
        (upper ?? k.upper) && { textTransform: 'uppercase' },
        style,
      ]}
    />
  );
}

/** A4 sheet root. */
export function Page({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return (
    <View style={[{ width: PAGE.w, height: PAGE.h, backgroundColor: paper.sheet, overflow: 'hidden', direction: 'ltr' }, style]}>
      {children}
    </View>
  );
}

export function Rule({ color = paper.hair, h = 1, style }: { color?: string; h?: number; style?: StyleProp<ViewStyle> }) {
  return <View style={[{ height: h, backgroundColor: color, alignSelf: 'stretch' }, style]} />;
}

/** Business logo placeholder. */
export function Monogram({ initials, size = 36, tone = 'ink' }: { initials: string; size?: number; tone?: 'ink' | 'emerald' | 'inverse' }) {
  const bg = tone === 'ink' ? paper.ink : tone === 'emerald' ? paper.accent : paper.onDeep;
  const fg = tone === 'inverse' ? paper.deep : paper.onDeep;
  return (
    <View style={{ width: size, height: size, borderRadius: size * 0.2, backgroundColor: bg, alignItems: 'center', justifyContent: 'center' }}>
      <DocText size={size * 0.38} weight="bold" color={fg} letterSpacing={0.5}>
        {initials}
      </DocText>
    </View>
  );
}

export function BusinessBlock({
  business,
  align = 'left',
  color = paper.ink,
  subColor = paper.sub,
  showTax = false,
}: {
  business: DocBusiness;
  align?: 'left' | 'right';
  color?: string;
  subColor?: string;
  showTax?: boolean;
}) {
  const line = [business.address, business.city].filter(Boolean).join(', ');
  return (
    <View style={{ gap: 1.5, alignItems: align === 'right' ? 'flex-end' : 'flex-start' }}>
      <DocText kind="h" color={color} align={align}>
        {business.name}
      </DocText>
      {line ? (
        <DocText kind="small" color={subColor} align={align}>
          {line}
        </DocText>
      ) : null}
      <DocText kind="small" color={subColor} align={align}>
        {[business.phone, business.email].filter(Boolean).join('  ·  ')}
      </DocText>
      {showTax ? (
        <DocText kind="small" color={subColor} align={align}>
          NTN {business.ntn}  ·  STRN {business.strn}
        </DocText>
      ) : null}
    </View>
  );
}

export function PartyBlock({
  title,
  party,
  showTax = false,
  color = paper.ink,
  subColor = paper.sub,
  titleColor = paper.faint,
}: {
  title: string;
  party: DocParty;
  showTax?: boolean;
  color?: string;
  subColor?: string;
  titleColor?: string;
}) {
  const line = [party.address, party.city].filter(Boolean).join(', ');
  return (
    <View style={{ gap: 1.5 }}>
      <DocText kind="label" color={titleColor}>
        {title}
      </DocText>
      <DocText kind="h" size={10} color={color}>
        {party.name}
      </DocText>
      {party.code ? (
        <DocText kind="small" color={subColor}>
          {party.code}
        </DocText>
      ) : null}
      {line ? (
        <DocText kind="small" color={subColor}>
          {line}
        </DocText>
      ) : null}
      {party.phone ? (
        <DocText kind="small" color={subColor}>
          {party.phone}
        </DocText>
      ) : null}
      {showTax && party.ntn ? (
        <DocText kind="small" color={subColor}>
          NTN {party.ntn}
        </DocText>
      ) : null}
    </View>
  );
}

export function SignatureLine({ label, width = 150, align = 'left' }: { label: string; width?: number; align?: 'left' | 'right' }) {
  return (
    <View style={{ width, gap: 3, alignSelf: align === 'right' ? 'flex-end' : 'flex-start' }}>
      <View style={{ height: 26 }} />
      <Rule color={paper.ink} />
      <DocText kind="small">{label}</DocText>
    </View>
  );
}

/** Round office-stamp outline. */
export function Stamp({ name, color = paper.accent }: { name: string; color?: string }) {
  return (
    <View
      style={{
        width: 60,
        height: 60,
        borderRadius: 30,
        borderWidth: 1.5,
        borderColor: color,
        alignItems: 'center',
        justifyContent: 'center',
        transform: [{ rotate: '-12deg' }],
        opacity: 0.7,
      }}>
      <View style={{ width: 52, height: 52, borderRadius: 26, borderWidth: 0.75, borderColor: color, alignItems: 'center', justifyContent: 'center', padding: 4 }}>
        <DocText size={5.5} weight="bold" color={color} align="center" upper letterSpacing={0.5} numberOfLines={2}>
          {name}
        </DocText>
        <DocText size={5} weight="semibold" color={color} align="center" upper letterSpacing={0.8}>
          Authorised
        </DocText>
      </View>
    </View>
  );
}

export function DocFooter({ color = paper.faint, rule = true }: { color?: string; rule?: boolean }) {
  return (
    <View style={{ gap: 6 }}>
      {rule ? <Rule /> : null}
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5 }}>
        <LogoMark size={9} tone="mono" />
        <DocText size={6.5} color={color} align="center">
          {FOOTER_NOTE}
        </DocText>
      </View>
    </View>
  );
}

/** Label / value pair for metadata grids. */
export function Meta({
  label,
  value,
  align = 'left',
  strong,
  labelColor,
  valueColor,
}: {
  label: string;
  value: string;
  align?: 'left' | 'right';
  strong?: boolean;
  labelColor?: string;
  valueColor?: string;
}) {
  return (
    <View style={{ gap: 1.5, alignItems: align === 'right' ? 'flex-end' : 'flex-start' }}>
      <DocText kind="label" color={labelColor} align={align}>
        {label}
      </DocText>
      <DocText kind={strong ? 'strong' : 'body'} color={valueColor} align={align}>
        {value}
      </DocText>
    </View>
  );
}
