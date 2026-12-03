import { View } from 'react-native';

import { formatDate } from '@/utils/format';

import {
  ItemTable,
  NotesTerms,
  SignRow,
  Spacer,
  TotalsBlock,
  buildTotalRows,
  invoiceTitle,
  type InvoiceTemplate,
  type InvoiceVariant,
} from './invoiceParts';
import { BusinessBlock, DocFooter, DocText, Meta, Monogram, Page, PartyBlock, Rule, paper } from './paper';
import type { DocBusiness, DocLine, DocParty, DocTotals } from './types';
import { money, taxRateOf } from './utils';
import type { CurrencyCode } from '@/types';

export interface InvoiceDocumentProps {
  template: InvoiceTemplate;
  variant?: InvoiceVariant;
  business: DocBusiness;
  customer: DocParty;
  number: string;
  date: string;
  dueDate: string;
  lines: DocLine[];
  totals: DocTotals;
  paid: number;
  balance: number;
  statusLabel?: string;
  notes?: string;
  terms?: string;
  currency?: CurrencyCode;
  /** Tax rate (%) shown beside tax; derived from totals when omitted. */
  taxRate?: number;
  showSignature?: boolean;
  showStamp?: boolean;
}

const PAD = 34;

function setup(p: InvoiceDocumentProps) {
  const variant = p.variant ?? 'standard';
  const currency = p.currency ?? 'PKR';
  const taxRate = taxRateOf(p.totals.tax, p.totals.taxable, p.taxRate);
  return {
    variant,
    currency,
    title: invoiceTitle(variant),
    taxRate,
    tax: variant === 'tax',
    table: (look: InvoiceTemplate) => <ItemTable lines={p.lines} ctx={{ variant, look, taxRate, maxRows: variant === 'tax' ? 11 : 12 }} />,
    totalsRows: buildTotalRows({ totals: p.totals, paid: p.paid, balance: p.balance, variant, taxRate, currency }),
  };
}

function Pill({ label, fg, border }: { label: string; fg: string; border: string }) {
  return (
    <View style={{ borderWidth: 1, borderColor: border, borderRadius: 20, paddingHorizontal: 8, paddingVertical: 2, alignSelf: 'flex-start' }}>
      <DocText size={6.5} weight="bold" color={fg} upper letterSpacing={0.8}>
        {label}
      </DocText>
    </View>
  );
}

export function ClassicInvoice(p: InvoiceDocumentProps) {
  const s = setup(p);
  return (
    <Page style={{ padding: PAD, gap: 14 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' }}>
        <View style={{ flexDirection: 'row', gap: 10, alignItems: 'flex-start', flex: 1 }}>
          <Monogram initials={p.business.initials} size={42} tone="ink" />
          <BusinessBlock business={p.business} showTax={s.tax} />
        </View>
        <View style={{ alignItems: 'flex-end', gap: 4 }}>
          <DocText size={s.tax ? 17 : 24} weight="bold" letterSpacing={1.5}>
            {s.title}
          </DocText>
          {p.statusLabel ? <Pill label={p.statusLabel} fg={paper.ink} border={paper.ink} /> : null}
        </View>
      </View>
      <Rule color={paper.ink} h={1.5} />
      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
        <PartyBlock title="Bill to" party={p.customer} showTax={s.tax} />
        <View style={{ borderWidth: 1, borderColor: paper.ink, minWidth: 190 }}>
          {[
            ['Invoice no.', p.number],
            ['Invoice date', formatDate(p.date)],
            ['Due date', formatDate(p.dueDate)],
          ].map(([k, v], i) => (
            <View key={k} style={{ flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 4, paddingHorizontal: 8, borderTopWidth: i ? 1 : 0, borderTopColor: paper.hair }}>
              <DocText kind="small">{k}</DocText>
              <DocText kind="strong">{v}</DocText>
            </View>
          ))}
        </View>
      </View>
      {s.table('classic')}
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 16 }}>
        <NotesTerms notes={p.notes} terms={p.terms} />
        <TotalsBlock rows={s.totalsRows} look="classic" />
      </View>
      <Spacer />
      <SignRow business={p.business} showSignature={p.showSignature ?? true} showStamp={p.showStamp} stampColor={paper.ink} />
      <DocFooter />
    </Page>
  );
}

export function MinimalInvoice(p: InvoiceDocumentProps) {
  const s = setup(p);
  return (
    <Page style={{ paddingHorizontal: 44, paddingVertical: 40, gap: 22 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Monogram initials={p.business.initials} size={24} tone="ink" />
          <DocText kind="h">{p.business.name}</DocText>
        </View>
        <DocText kind="label" size={7} letterSpacing={1.2}>
          {s.title}
        </DocText>
      </View>
      <View style={{ width: 28, height: 2, backgroundColor: paper.accent }} />
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end' }}>
        <View style={{ gap: 4 }}>
          <DocText kind="label">{p.balance > 0 ? 'Amount due' : 'Total'}</DocText>
          <DocText size={30} weight="bold" letterSpacing={-0.8}>
            {money(p.balance > 0 ? p.balance : p.totals.total, s.currency)}
          </DocText>
          {p.statusLabel ? <Pill label={p.statusLabel} fg={paper.accent} border={paper.mint} /> : null}
        </View>
        <View style={{ flexDirection: 'row', gap: 26 }}>
          <Meta label="Invoice no." value={p.number} />
          <Meta label="Issued" value={formatDate(p.date)} />
          <Meta label="Due" value={formatDate(p.dueDate)} />
        </View>
      </View>
      <View style={{ flexDirection: 'row', gap: 40 }}>
        <PartyBlock title="Billed to" party={p.customer} showTax={s.tax} />
        <View style={{ gap: 1.5 }}>
          <DocText kind="label">From</DocText>
          <BusinessBlock business={p.business} showTax={s.tax} />
        </View>
      </View>
      {s.table('minimal')}
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 24 }}>
        <NotesTerms notes={p.notes} terms={p.terms} />
        <TotalsBlock rows={s.totalsRows} look="minimal" width={210} />
      </View>
      <Spacer />
      <SignRow business={p.business} showSignature={p.showSignature ?? true} showStamp={p.showStamp} />
      <DocFooter />
    </Page>
  );
}

export function EmeraldInvoice(p: InvoiceDocumentProps) {
  const s = setup(p);
  return (
    <Page>
      <View style={{ backgroundColor: paper.deep, paddingHorizontal: PAD, paddingTop: 28, paddingBottom: 22, overflow: 'hidden' }}>
        <View pointerEvents="none" style={{ position: 'absolute', right: -34, top: -34, width: 120, height: 120, backgroundColor: paper.onDeepMuted, opacity: 0.08, transform: [{ rotate: '45deg' }] }} />
        <View pointerEvents="none" style={{ position: 'absolute', right: 20, top: -50, width: 80, height: 80, backgroundColor: paper.onDeepMuted, opacity: 0.08, transform: [{ rotate: '45deg' }] }} />
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' }}>
          <View style={{ flexDirection: 'row', gap: 10, alignItems: 'flex-start', flex: 1 }}>
            <Monogram initials={p.business.initials} size={40} tone="inverse" />
            <BusinessBlock business={p.business} color={paper.onDeep} subColor={paper.onDeepMuted} showTax={s.tax} />
          </View>
          <View style={{ alignItems: 'flex-end', gap: 3 }}>
            <DocText size={s.tax ? 14 : 20} weight="bold" color={paper.onDeep} letterSpacing={1.2}>
              {s.title}
            </DocText>
            <DocText kind="strong" color={paper.onDeep}>
              {p.number}
            </DocText>
            <DocText kind="small" color={paper.onDeepMuted}>
              Issued {formatDate(p.date)}  ·  Due {formatDate(p.dueDate)}
            </DocText>
          </View>
        </View>
      </View>
      <View style={{ height: 3, backgroundColor: paper.accent }} />
      <View style={{ flex: 1, paddingHorizontal: PAD, paddingTop: 18, paddingBottom: 26, gap: 14 }}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' }}>
          <PartyBlock title="Invoice to" party={p.customer} showTax={s.tax} titleColor={paper.accent} />
          <View style={{ backgroundColor: paper.mintSoft, borderRadius: 3, paddingVertical: 7, paddingHorizontal: 12, gap: 2, alignItems: 'flex-end', minWidth: 150 }}>
            <DocText kind="label" color={paper.accent}>
              {p.balance > 0 ? 'Balance due' : 'Total'}
            </DocText>
            <DocText size={15} weight="bold" color={paper.deep}>
              {money(p.balance > 0 ? p.balance : p.totals.total, s.currency)}
            </DocText>
            {p.statusLabel ? (
              <DocText size={6.5} weight="bold" color={paper.accent} upper letterSpacing={0.8}>
                {p.statusLabel}
              </DocText>
            ) : null}
          </View>
        </View>
        {s.table('emerald')}
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 16 }}>
          <NotesTerms notes={p.notes} terms={p.terms} />
          <TotalsBlock rows={s.totalsRows} look="emerald" />
        </View>
        <Spacer />
        <SignRow business={p.business} showSignature={p.showSignature ?? true} showStamp={p.showStamp} />
        <DocFooter />
      </View>
    </Page>
  );
}
