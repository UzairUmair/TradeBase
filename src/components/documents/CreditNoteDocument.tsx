import { View } from 'react-native';

import type { CurrencyCode } from '@/types';
import { formatDate } from '@/utils/format';

import { DocHeader, Panel } from './docLayout';
import { ItemTable, SignRow, Spacer, TotalsBlock, type TotalRow } from './invoiceParts';
import { DocFooter, DocText, Meta, Page, PartyBlock, paper } from './paper';
import type { DocBusiness, DocLine, DocParty } from './types';
import { money, taxRateOf } from './utils';

export interface CreditNoteDocumentProps {
  business: DocBusiness;
  party: DocParty;
  number: string;
  date: string;
  /** Invoice this credit relates to. */
  originalRef: string;
  reason: string;
  lines: DocLine[];
  subtotal: number;
  tax: number;
  total: number;
  /** How the credit is settled, e.g. "Adjusted against balance". */
  settlement: string;
  currency?: CurrencyCode;
}

export function CreditNoteDocument(p: CreditNoteDocumentProps) {
  const currency = p.currency ?? 'PKR';
  const rate = taxRateOf(p.tax, p.subtotal);
  const rows: TotalRow[] = [
    { label: 'Subtotal', value: money(p.subtotal, currency) },
    ...(p.tax > 0 ? [{ label: `Sales tax (${rate}%)`, value: money(p.tax, currency) }] : []),
    { label: 'Total credit', value: money(p.total, currency), kind: 'total' as const },
  ];
  return (
    <Page style={{ padding: 34, gap: 14 }}>
      <DocHeader business={p.business} title="CREDIT NOTE" subtitle="Sales return / adjustment" />
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 16 }}>
        <PartyBlock title="Credited to" party={p.party} />
        <View style={{ flexDirection: 'row', gap: 22 }}>
          <Meta label="Credit note no." value={p.number} align="right" />
          <Meta label="Date" value={formatDate(p.date)} align="right" />
          <Meta label="Against invoice" value={p.originalRef} align="right" />
        </View>
      </View>
      <Panel tone="mint" style={{ gap: 2 }}>
        <DocText kind="label" color={paper.accent}>
          Reason for credit
        </DocText>
        <DocText kind="body">{p.reason}</DocText>
      </Panel>
      <ItemTable lines={p.lines} ctx={{ variant: 'standard', look: 'emerald', taxRate: rate, maxRows: 12 }} />
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: 16 }}>
        <Panel style={{ flex: 1 }}>
          <DocText kind="label">Settlement</DocText>
          <DocText kind="strong">{p.settlement}</DocText>
        </Panel>
        <TotalsBlock rows={rows} look="emerald" />
      </View>
      <Spacer />
      <SignRow business={p.business} left="Received by customer" />
      <DocFooter />
    </Page>
  );
}
