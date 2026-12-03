import { View } from 'react-native';

import type { CurrencyCode } from '@/types';

import { DocText, Rule, SignatureLine, Stamp, paper } from './paper';
import type { DocBusiness, DocLine, DocTotals } from './types';
import { money, num, taxRateOf } from './utils';

export type InvoiceTemplate = 'classic' | 'minimal' | 'emerald';
export type InvoiceVariant = 'standard' | 'tax' | 'service';

export const invoiceTitle = (v: InvoiceVariant = 'standard') =>
  v === 'tax' ? 'SALES TAX INVOICE' : v === 'service' ? 'SERVICE INVOICE' : 'INVOICE';

interface Col {
  key: string;
  label: string;
  flex: number;
  align: 'left' | 'right';
}

const columnsFor = (v: InvoiceVariant): Col[] => {
  const no: Col = { key: 'no', label: '#', flex: 0.35, align: 'left' };
  const desc = (label: string): Col => ({ key: 'desc', label, flex: 3.4, align: 'left' });
  const disc: Col = { key: 'disc', label: 'Disc.', flex: 0.8, align: 'right' };
  const amount: Col = { key: 'amount', label: 'Amount', flex: 1.4, align: 'right' };
  if (v === 'service')
    return [no, desc('Description'), { key: 'qty', label: 'Hours / Qty', flex: 1, align: 'right' }, { key: 'price', label: 'Rate', flex: 1.1, align: 'right' }, disc, amount];
  const qty: Col = { key: 'qty', label: 'Qty', flex: 0.9, align: 'right' };
  const price: Col = { key: 'price', label: 'Unit price', flex: 1.1, align: 'right' };
  if (v === 'tax') return [no, desc('Item description'), qty, price, disc, { key: 'tax', label: 'Tax', flex: 0.7, align: 'right' }, amount];
  return [no, desc('Item description'), qty, price, disc, amount];
};

export interface TableCtx {
  variant: InvoiceVariant;
  look: InvoiceTemplate;
  taxRate: number;
  maxRows?: number;
}

export function ItemTable({ lines, ctx }: { lines: DocLine[]; ctx: TableCtx }) {
  const { variant, look, taxRate, maxRows = 12 } = ctx;
  const cols = columnsFor(variant);
  const shown = lines.length > maxRows ? lines.slice(0, maxRows - 1) : lines;
  const hidden = lines.length - shown.length;
  const classic = look === 'classic';
  const emerald = look === 'emerald';
  const headColor = emerald ? paper.onDeep : classic ? paper.ink : paper.faint;

  const cell = (c: Col, l: DocLine): string => {
    switch (c.key) {
      case 'no':
        return String(l.no);
      case 'qty':
        return `${num(l.qty)}${l.unit ? ` ${l.unit}` : ''}`;
      case 'price':
        return num(l.unitPrice);
      case 'disc':
        return l.discountPct > 0 ? `${l.discountPct}%` : '—';
      case 'tax':
        return `${taxRate}%`;
      default:
        return num(l.amount);
    }
  };

  const box = (c: Col, i: number, last: boolean) => ({
    flex: c.flex,
    paddingHorizontal: classic ? 5 : 4,
    justifyContent: 'center' as const,
    ...(classic && !last ? { borderRightWidth: 1, borderRightColor: paper.hair } : null),
    ...(i === 0 && !classic ? { paddingLeft: emerald ? 8 : 0 } : null),
  });

  return (
    <View
      style={[
        classic && { borderWidth: 1, borderColor: paper.ink },
        emerald && { borderRadius: 3, overflow: 'hidden', borderWidth: 1, borderColor: paper.mint },
      ]}>
      <View
        style={[
          { flexDirection: 'row', paddingVertical: 5 },
          classic && { backgroundColor: paper.tint, borderBottomWidth: 1, borderBottomColor: paper.ink },
          look === 'minimal' && { borderBottomWidth: 1, borderBottomColor: paper.ink },
          emerald && { backgroundColor: paper.deep },
        ]}>
        {cols.map((c, i) => (
          <View key={c.key} style={box(c, i, i === cols.length - 1)}>
            <DocText kind="label" color={headColor} align={c.align} weight={classic ? 'bold' : 'semibold'}>
              {c.label}
            </DocText>
          </View>
        ))}
      </View>
      {shown.map((l, ri) => (
        <View
          key={l.no}
          style={[
            { flexDirection: 'row', paddingVertical: 4.5, minHeight: 24 },
            emerald && ri % 2 === 1 && { backgroundColor: paper.mintSoft },
            !emerald && ri < shown.length - 1 && { borderBottomWidth: 1, borderBottomColor: paper.hair },
            emerald && { borderBottomWidth: 1, borderBottomColor: paper.hair },
          ]}>
          {cols.map((c, i) => (
            <View key={c.key} style={box(c, i, i === cols.length - 1)}>
              {c.key === 'desc' ? (
                <>
                  <DocText kind="strong" numberOfLines={1}>
                    {l.name}
                  </DocText>
                  {l.sku ? (
                    <DocText kind="small" size={6.5} color={paper.faint} numberOfLines={1}>
                      {l.sku}
                    </DocText>
                  ) : null}
                </>
              ) : (
                <DocText kind={c.key === 'amount' ? 'strong' : 'body'} align={c.align} color={c.key === 'no' ? paper.faint : undefined}>
                  {cell(c, l)}
                </DocText>
              )}
            </View>
          ))}
        </View>
      ))}
      {hidden > 0 ? (
        <View style={{ paddingVertical: 5, paddingHorizontal: 6 }}>
          <DocText kind="small" color={paper.faint}>
            … {hidden + 1} more items
          </DocText>
        </View>
      ) : null}
    </View>
  );
}

export interface TotalRow {
  label: string;
  value: string;
  kind?: 'normal' | 'total' | 'paid' | 'balance';
}

export interface TotalsInput {
  totals: DocTotals;
  paid: number;
  balance: number;
  variant?: InvoiceVariant;
  taxRate?: number;
  currency: CurrencyCode;
  /** Receipt-style wording for quotations/purchases. */
  paidLabel?: string;
  balanceLabel?: string;
  showPayment?: boolean;
}

export function buildTotalRows(p: TotalsInput): TotalRow[] {
  const { totals: t, currency: c } = p;
  const rate = taxRateOf(t.tax, t.taxable, p.taxRate);
  const rows: TotalRow[] = [{ label: 'Subtotal', value: money(t.subtotal, c) }];
  if (t.discount > 0) rows.push({ label: 'Discount', value: money(-t.discount, c) });
  if (p.variant === 'tax') rows.push({ label: 'Taxable value', value: money(t.taxable, c) });
  if (t.tax > 0 || p.variant === 'tax') rows.push({ label: `Sales tax (${rate}%)`, value: money(t.tax, c) });
  if (t.shipping > 0) rows.push({ label: 'Shipping', value: money(t.shipping, c) });
  if (t.otherCharges > 0) rows.push({ label: 'Other charges', value: money(t.otherCharges, c) });
  rows.push({ label: 'Total', value: money(t.total, c), kind: 'total' });
  if (p.showPayment !== false) {
    rows.push({ label: p.paidLabel ?? 'Amount received', value: money(p.paid, c), kind: 'paid' });
    rows.push({ label: p.balanceLabel ?? 'Balance due', value: money(p.balance, c), kind: 'balance' });
  }
  return rows;
}

export function TotalsBlock({ rows, look, width = 220 }: { rows: TotalRow[]; look: InvoiceTemplate; width?: number }) {
  const classic = look === 'classic';
  const emerald = look === 'emerald';
  return (
    <View
      style={[
        { width },
        classic && { borderWidth: 1, borderColor: paper.ink },
        emerald && { backgroundColor: paper.mintSoft, borderRadius: 3, borderWidth: 1, borderColor: paper.mint, overflow: 'hidden' },
      ]}>
      {rows.map((r, i) => {
        const total = r.kind === 'total';
        const balance = r.kind === 'balance';
        const filled = balance && (emerald || classic);
        const bg = filled ? (emerald ? paper.deep : paper.ink) : total && emerald ? paper.mint : undefined;
        const fg = filled ? paper.onDeep : total && emerald ? paper.deep : paper.ink;
        return (
          <View
            key={r.label}
            style={[
              {
                flexDirection: 'row',
                justifyContent: 'space-between',
                alignItems: 'center',
                paddingVertical: total || balance ? 6 : 3.5,
                paddingHorizontal: classic || emerald ? 8 : 0,
                backgroundColor: bg,
              },
              (classic || look === 'minimal') && total && { borderTopWidth: 1.2, borderTopColor: paper.ink },
              classic && i > 0 && !total && !balance && { borderTopWidth: 1, borderTopColor: paper.hair },
              look === 'minimal' && balance && { borderTopWidth: 1, borderTopColor: paper.hair },
            ]}>
            <DocText kind={total || balance ? 'strong' : 'body'} color={filled ? paper.onDeep : r.kind === 'paid' ? paper.sub : fg} size={total ? 9.5 : undefined}>
              {r.label}
            </DocText>
            <DocText kind={total || balance ? 'strong' : 'body'} color={fg} size={total || balance ? 9.5 : undefined} align="right">
              {r.value}
            </DocText>
          </View>
        );
      })}
    </View>
  );
}

export function NotesTerms({ notes, terms, width }: { notes?: string; terms?: string; width?: number }) {
  if (!notes && !terms) return null;
  return (
    <View style={{ gap: 7, width, flex: width ? undefined : 1 }}>
      {notes ? (
        <View style={{ gap: 2 }}>
          <DocText kind="label">Notes</DocText>
          <DocText kind="small" numberOfLines={3}>
            {notes}
          </DocText>
        </View>
      ) : null}
      {terms ? (
        <View style={{ gap: 2 }}>
          <DocText kind="label">Terms &amp; conditions</DocText>
          <DocText kind="small" numberOfLines={4}>
            {terms}
          </DocText>
        </View>
      ) : null}
    </View>
  );
}

export function SignRow({
  business,
  showSignature = true,
  showStamp = false,
  left = 'Customer signature',
  right = 'Authorised signature',
  stampColor,
}: {
  business: DocBusiness;
  showSignature?: boolean;
  showStamp?: boolean;
  left?: string;
  right?: string;
  stampColor?: string;
}) {
  if (!showSignature && !showStamp) return null;
  return (
    <View style={{ flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between' }}>
      {showSignature ? <SignatureLine label={left} /> : <View />}
      {showStamp ? <Stamp name={business.name} color={stampColor} /> : null}
      {showSignature ? <SignatureLine label={right} /> : <View />}
    </View>
  );
}

export const Spacer = () => <View style={{ flex: 1, minHeight: 8 }} />;
export { Rule };
