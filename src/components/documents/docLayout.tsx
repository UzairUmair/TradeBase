import type { ReactNode } from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';

import Svg, { Line } from 'react-native-svg';

import { DocText, Monogram, BusinessBlock, paper } from './paper';
import type { DocBusiness } from './types';

/** Shared letterhead for non-invoice documents: monogram + business left, title right. */
export function DocHeader({ business, title, subtitle, right }: { business: DocBusiness; title: string; subtitle?: string; right?: ReactNode }) {
  return (
    <View>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' }}>
        <View style={{ flexDirection: 'row', gap: 10, alignItems: 'flex-start', flex: 1 }}>
          <Monogram initials={business.initials} size={38} tone="emerald" />
          <BusinessBlock business={business} />
        </View>
        <View style={{ alignItems: 'flex-end', gap: 3 }}>
          <DocText size={19} weight="bold" color={paper.deep} letterSpacing={1.2}>
            {title}
          </DocText>
          {subtitle ? <DocText kind="small">{subtitle}</DocText> : null}
          {right}
        </View>
      </View>
      <View style={{ flexDirection: 'row', marginTop: 12, height: 2 }}>
        <View style={{ width: 64, backgroundColor: paper.accent }} />
        <View style={{ flex: 1, backgroundColor: paper.hair }} />
      </View>
    </View>
  );
}

export function Panel({ children, style, tone = 'plain' }: { children: ReactNode; style?: StyleProp<ViewStyle>; tone?: 'plain' | 'mint' | 'deep' }) {
  return (
    <View
      style={[
        { borderRadius: 3, padding: 10, gap: 3, borderWidth: 1 },
        tone === 'plain' && { borderColor: paper.hair, backgroundColor: paper.sheet },
        tone === 'mint' && { borderColor: paper.mint, backgroundColor: paper.mintSoft },
        tone === 'deep' && { borderColor: paper.deep, backgroundColor: paper.deep },
        style,
      ]}>
      {children}
    </View>
  );
}

/** Small stat box: label over figure. */
export function Stat({ label, value, tone = 'plain', flex = 1 }: { label: string; value: string; tone?: 'plain' | 'mint' | 'deep'; flex?: number }) {
  const deep = tone === 'deep';
  return (
    <Panel tone={tone} style={{ flex }}>
      <DocText kind="label" color={deep ? paper.onDeepMuted : tone === 'mint' ? paper.accent : undefined}>
        {label}
      </DocText>
      <DocText size={12} weight="bold" color={deep ? paper.onDeep : paper.ink}>
        {value}
      </DocText>
    </Panel>
  );
}

export interface SimpleCol {
  label: string;
  flex: number;
  align?: 'left' | 'right';
}
export interface SimpleRow {
  cells: string[];
  kind?: 'normal' | 'muted' | 'bold';
}

/** Hairline ledger table: ink header rule, divider rows. */
export function SimpleTable({ cols, rows, footer }: { cols: SimpleCol[]; rows: SimpleRow[]; footer?: string }) {
  return (
    <View>
      <View style={{ flexDirection: 'row', paddingVertical: 5, borderBottomWidth: 1, borderBottomColor: paper.ink, backgroundColor: paper.tint }}>
        {cols.map((c, i) => (
          <View key={i} style={{ flex: c.flex, paddingHorizontal: 5 }}>
            <DocText kind="label" align={c.align} weight="bold" color={paper.ink}>
              {c.label}
            </DocText>
          </View>
        ))}
      </View>
      {rows.map((r, ri) => (
        <View key={ri} style={{ flexDirection: 'row', paddingVertical: 4.5, borderBottomWidth: 1, borderBottomColor: paper.hair }}>
          {cols.map((c, i) => (
            <View key={i} style={{ flex: c.flex, paddingHorizontal: 5 }}>
              <DocText kind={r.kind === 'bold' ? 'strong' : 'body'} color={r.kind === 'muted' ? paper.faint : undefined} align={c.align} numberOfLines={1}>
                {r.cells[i] ?? ''}
              </DocText>
            </View>
          ))}
        </View>
      ))}
      {footer ? (
        <View style={{ paddingVertical: 5, paddingHorizontal: 5 }}>
          <DocText kind="small" color={paper.faint}>
            {footer}
          </DocText>
        </View>
      ) : null}
    </View>
  );
}

/** Dashed horizontal separator (renders on iOS, Android and web). */
export function Dashed({ color = paper.rule }: { color?: string }) {
  return (
    <Svg width="100%" height={1} style={{ alignSelf: 'stretch' }}>
      <Line x1="0" x2="100%" y1="0.5" y2="0.5" stroke={color} strokeWidth={1} strokeDasharray="3 3" />
    </Svg>
  );
}
