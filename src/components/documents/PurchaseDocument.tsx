import { View } from 'react-native';

import type { CurrencyCode } from '@/types';
import { formatDate } from '@/utils/format';

import { DocHeader, Panel } from './docLayout';
import { ItemTable, NotesTerms, Spacer, TotalsBlock, buildTotalRows } from './invoiceParts';
import { DocFooter, DocText, Meta, Page, PartyBlock, SignatureLine, paper } from './paper';
import type { DocBusiness, DocLine, DocParty, DocTotals } from './types';
import { taxRateOf } from './utils';

export interface PurchaseDocumentProps {
  kind: 'receipt' | 'order';
  business: DocBusiness;
  supplier: DocParty;
  number: string;
  /** Supplier's own bill number. */
  billNo?: string;
  date: string;
  /** Receipt: payment due date. Order: expected delivery date. */
  dueDate?: string;
  lines: DocLine[];
  totals: DocTotals;
  paid: number;
  balance: number;
  notes?: string;
  currency?: CurrencyCode;
  taxRate?: number;
}

/** Goods received note / purchase receipt, or a purchase order. */
export function PurchaseDocument(p: PurchaseDocumentProps) {
  const order = p.kind === 'order';
  const currency = p.currency ?? 'PKR';
  const taxRate = taxRateOf(p.totals.tax, p.totals.taxable, p.taxRate);
  const rows = buildTotalRows({
    totals: p.totals,
    paid: p.paid,
    balance: p.balance,
    taxRate,
    currency,
    showPayment: !order,
    paidLabel: 'Amount paid',
    balanceLabel: 'Balance payable',
  });
  return (
    <Page style={{ padding: 34, gap: 14 }}>
      <DocHeader
        business={p.business}
        title={order ? 'PURCHASE ORDER' : 'GOODS RECEIVED NOTE'}
        subtitle={order ? 'Order to supplier' : 'Purchase receipt'}
      />
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 16 }}>
        <PartyBlock title="Supplier" party={p.supplier} />
        <View style={{ flexDirection: 'row', gap: 22 }}>
          <Meta label={order ? 'PO no.' : 'GRN no.'} value={p.number} align="right" />
          {p.billNo ? <Meta label="Supplier bill" value={p.billNo} align="right" /> : null}
          <Meta label="Date" value={formatDate(p.date)} align="right" />
          {p.dueDate ? <Meta label={order ? 'Expected delivery' : 'Payment due'} value={formatDate(p.dueDate)} align="right" /> : null}
        </View>
      </View>
      <ItemTable lines={p.lines} ctx={{ variant: 'standard', look: 'classic', taxRate, maxRows: 12 }} />
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 16 }}>
        <NotesTerms notes={p.notes} />
        <TotalsBlock rows={rows} look="classic" />
      </View>
      <Spacer />
      {order ? (
        <Panel style={{ gap: 6 }}>
          <DocText kind="label">Delivery &amp; authorisation</DocText>
          <View style={{ flexDirection: 'row', gap: 24 }}>
            <View style={{ flex: 1, gap: 1.5 }}>
              <DocText kind="small" color={paper.faint}>
                Deliver to
              </DocText>
              <DocText kind="strong">{p.business.name}</DocText>
              <DocText kind="small">{[p.business.address, p.business.city].filter(Boolean).join(', ')}</DocText>
            </View>
            <SignatureLine label="Authorised by" width={170} />
          </View>
        </Panel>
      ) : (
        <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
          <SignatureLine label="Received by" />
          <SignatureLine label="Checked by" />
          <SignatureLine label="Authorised signature" />
        </View>
      )}
      <DocFooter />
    </Page>
  );
}
