import { View } from 'react-native';

import type { CurrencyCode } from '@/types';
import { formatDate } from '@/utils/format';

import { DocHeader, Panel } from './docLayout';
import { ItemTable, NotesTerms, Spacer, TotalsBlock, buildTotalRows } from './invoiceParts';
import { DocFooter, DocText, Meta, Page, PartyBlock, SignatureLine, paper } from './paper';
import type { DocBusiness, DocLine, DocParty, DocTotals } from './types';
import { taxRateOf } from './utils';

export interface QuotationDocumentProps {
  business: DocBusiness;
  customer: DocParty;
  number: string;
  date: string;
  validUntil: string;
  lines: DocLine[];
  totals: DocTotals;
  notes?: string;
  terms?: string;
  currency?: CurrencyCode;
  taxRate?: number;
  statusLabel?: string;
}

/** Price quotation: no payment or balance section, with a customer acceptance block. */
export function QuotationDocument(p: QuotationDocumentProps) {
  const currency = p.currency ?? 'PKR';
  const taxRate = taxRateOf(p.totals.tax, p.totals.taxable, p.taxRate);
  return (
    <Page style={{ padding: 34, gap: 14 }}>
      <DocHeader business={p.business} title="QUOTATION" subtitle={p.statusLabel} />
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 16 }}>
        <PartyBlock title="Prepared for" party={p.customer} />
        <View style={{ gap: 8, alignItems: 'flex-end' }}>
          <View style={{ flexDirection: 'row', gap: 22 }}>
            <Meta label="Quotation no." value={p.number} align="right" />
            <Meta label="Date" value={formatDate(p.date)} align="right" />
          </View>
          <Panel tone="mint" style={{ alignItems: 'flex-end', minWidth: 160 }}>
            <DocText kind="label" color={paper.accent}>
              Valid until
            </DocText>
            <DocText size={13} weight="bold" color={paper.deep}>
              {formatDate(p.validUntil)}
            </DocText>
          </Panel>
        </View>
      </View>
      <ItemTable lines={p.lines} ctx={{ variant: 'standard', look: 'emerald', taxRate, maxRows: 12 }} />
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 16 }}>
        <NotesTerms notes={p.notes} terms={p.terms} />
        <TotalsBlock rows={buildTotalRows({ totals: p.totals, paid: 0, balance: 0, taxRate, currency, showPayment: false })} look="emerald" />
      </View>
      <Spacer />
      <Panel style={{ gap: 6 }}>
        <DocText kind="label">Customer acceptance</DocText>
        <DocText kind="small">
          I/we accept this quotation and authorise the supply of the goods and services listed above.
        </DocText>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', paddingTop: 2 }}>
          <SignatureLine label="Name &amp; signature" width={170} />
          <SignatureLine label="Date" width={90} />
          <SignatureLine label="Company stamp" width={110} />
        </View>
      </Panel>
      <DocText kind="small" align="center" color={paper.sub} weight="medium">
        This is a quotation, not a demand for payment.
      </DocText>
      <DocFooter />
    </Page>
  );
}
