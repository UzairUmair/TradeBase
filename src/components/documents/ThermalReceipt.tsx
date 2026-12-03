import { View } from 'react-native';
import Svg, { Rect } from 'react-native-svg';

import { LogoMark } from '@/components/brand/Logo';
import type { CurrencyCode } from '@/types';
import { formatDate } from '@/utils/format';

import { Dashed } from './docLayout';
import { DocText, Monogram, paper } from './paper';
import type { DocBusiness, DocLine, DocTotals } from './types';
import { barcodeBars, money, num, taxRateOf } from './utils';

export interface ThermalReceiptProps {
  width: 58 | 80;
  business: DocBusiness;
  number: string;
  date: string;
  time?: string;
  cashier?: string;
  customerName?: string;
  lines: DocLine[];
  totals: DocTotals;
  received: number;
  change: number;
  method: string;
  footerNote?: string;
  currency?: CurrencyCode;
  taxRate?: number;
}

export const THERMAL_WIDTH = { 58: 164, 80: 226 } as const;

function Row({ left, right, strong, size }: { left: string; right: string; strong?: boolean; size: number }) {
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 6 }}>
      <DocText size={size} weight={strong ? 'bold' : 'regular'} style={{ flexShrink: 1 }}>
        {left}
      </DocText>
      <DocText size={size} weight={strong ? 'bold' : 'regular'} align="right">
        {right}
      </DocText>
    </View>
  );
}

/** Narrow POS receipt for 58/80 mm paper. Render inside `DocumentPreview size="thermal58|thermal80"`. */
export function ThermalReceipt(p: ThermalReceiptProps) {
  const w = THERMAL_WIDTH[p.width];
  const pad = p.width === 58 ? 8 : 12;
  const fs = p.width === 58 ? 7 : 8;
  const cur = p.currency ?? 'PKR';
  const t = p.totals;
  const bars = barcodeBars(p.number);
  const bw = w - pad * 2;
  const rate = taxRateOf(t.tax, t.taxable, p.taxRate);
  const meta: [string, string][] = [
    ['Receipt', p.number],
    ['Date', `${formatDate(p.date)}${p.time ? ` ${p.time}` : ''}`],
    ...(p.cashier ? ([['Cashier', p.cashier]] as [string, string][]) : []),
    ...(p.customerName ? ([['Customer', p.customerName]] as [string, string][]) : []),
  ];

  return (
    <View style={{ width: w, padding: pad, paddingBottom: pad + 4, gap: 6, backgroundColor: paper.sheet, direction: 'ltr' }}>
      <View style={{ alignItems: 'center', gap: 2 }}>
        <Monogram initials={p.business.initials} size={26} tone="ink" />
        <DocText size={fs + 3} weight="bold" align="center" style={{ marginTop: 2 }}>
          {p.business.name}
        </DocText>
        <DocText size={fs - 0.5} align="center" color={paper.sub}>
          {[p.business.address, p.business.city].filter(Boolean).join(', ')}
        </DocText>
        <DocText size={fs - 0.5} align="center" color={paper.sub}>
          {p.business.phone}
        </DocText>
        <DocText size={fs - 0.5} align="center" color={paper.sub}>
          NTN {p.business.ntn}
        </DocText>
      </View>
      <Dashed />
      <View style={{ gap: 1 }}>
        {meta.map(([k, v]) => (
          <Row key={k} left={k} right={v} size={fs} />
        ))}
      </View>
      <Dashed />
      <View style={{ gap: 4 }}>
        {p.lines.map((l) => (
          <View key={l.no} style={{ gap: 0.5 }}>
            <DocText size={fs} weight="semibold">
              {l.name}
            </DocText>
            <Row
              left={`${num(l.qty)}${l.unit ? ` ${l.unit}` : ''} × ${num(l.unitPrice)}${l.discountPct > 0 ? `  −${l.discountPct}%` : ''}`}
              right={num(l.amount)}
              size={fs}
            />
          </View>
        ))}
      </View>
      <Dashed />
      <View style={{ gap: 1.5 }}>
        <Row left="Subtotal" right={money(t.subtotal, cur)} size={fs} />
        {t.discount > 0 ? <Row left="Discount" right={money(-t.discount, cur)} size={fs} /> : null}
        {t.tax > 0 ? <Row left={`Tax (${rate}%)`} right={money(t.tax, cur)} size={fs} /> : null}
        {t.shipping > 0 ? <Row left="Shipping" right={money(t.shipping, cur)} size={fs} /> : null}
        {t.otherCharges > 0 ? <Row left="Other" right={money(t.otherCharges, cur)} size={fs} /> : null}
      </View>
      <View style={{ borderTopWidth: 1.2, borderBottomWidth: 1.2, borderColor: paper.ink, paddingVertical: 3 }}>
        <Row left="TOTAL" right={money(t.total, cur)} size={fs + 2.5} strong />
      </View>
      <View style={{ gap: 1.5 }}>
        <Row left={`Received (${p.method})`} right={money(p.received, cur)} size={fs} />
        <Row left="Change" right={money(p.change, cur)} size={fs} />
      </View>
      <Dashed />
      <View style={{ alignItems: 'center', gap: 3 }}>
        <Svg width={bw} height={24}>
          {bars.map((b, i) => (
            <Rect key={i} x={b.x * bw} y={0} width={Math.max(0.8, b.w * bw)} height={24} fill={paper.ink} />
          ))}
        </Svg>
        <DocText size={fs - 1} color={paper.sub} letterSpacing={1.5}>
          {p.number}
        </DocText>
      </View>
      <DocText size={fs} weight="medium" align="center">
        {p.footerNote ?? 'Thank you for shopping with us!'}
      </DocText>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4 }}>
        <LogoMark size={8} tone="mono" />
        <DocText size={fs - 1.5} color={paper.faint}>
          Generated with TradeBase · Sample
        </DocText>
      </View>
    </View>
  );
}
