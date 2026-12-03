import { View } from 'react-native';

import type { CurrencyCode } from '@/types';
import { formatDate } from '@/utils/format';

import { Dashed, DocHeader, Panel } from './docLayout';
import { DocFooter, DocText, Meta, Page, PartyBlock, SignatureLine, paper } from './paper';
import type { DocBusiness, DocParty } from './types';
import { amountInWords as toWords, money } from './utils';

export type ReceiptKind = 'payment' | 'cash' | 'supplier_payment' | 'refund';

export interface ReceiptDocumentProps {
  kind: ReceiptKind;
  business: DocBusiness;
  party: DocParty;
  number: string;
  date: string;
  amount: number;
  /** Payment method key, e.g. "bank", "cash", "easypaisa". */
  method: string;
  /** Display label for the method; falls back to `method`. */
  methodLabel?: string;
  account?: string;
  allocations?: { ref: string; amount: number }[];
  note?: string;
  /** Defaults to `amountInWords(amount)`. */
  amountInWords?: string;
  currency?: CurrencyCode;
}

const COPY: Record<ReceiptKind, { title: string; party: string; sign: string; verb: string }> = {
  payment: { title: 'PAYMENT RECEIPT', party: 'Received from', sign: 'Received by', verb: 'Received' },
  cash: { title: 'CASH RECEIPT', party: 'Received from', sign: 'Received by', verb: 'Received' },
  supplier_payment: { title: 'PAYMENT VOUCHER', party: 'Paid to', sign: 'Supplier signature', verb: 'Paid' },
  refund: { title: 'REFUND RECEIPT', party: 'Refunded to', sign: 'Customer signature', verb: 'Refunded' },
};

/** Half-page receipt/voucher drawn at the top of an A4 canvas. */
export function ReceiptDocument(p: ReceiptDocumentProps) {
  const c = COPY[p.kind];
  const currency = p.currency ?? 'PKR';
  const allocations = p.allocations ?? [];
  return (
    <Page style={{ padding: 34, gap: 14 }}>
      <DocHeader business={p.business} title={c.title} />
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 16 }}>
        <PartyBlock title={c.party} party={p.party} />
        <View style={{ flexDirection: 'row', gap: 22 }}>
          <Meta label="Receipt no." value={p.number} align="right" />
          <Meta label="Date" value={formatDate(p.date)} align="right" />
          <Meta label="Method" value={p.methodLabel ?? p.method} align="right" />
        </View>
      </View>
      <Panel tone="mint" style={{ paddingVertical: 14, paddingHorizontal: 16, gap: 4 }}>
        <DocText kind="label" color={paper.accent}>
          Amount {c.verb.toLowerCase()}
        </DocText>
        <DocText size={28} weight="bold" color={paper.deep} letterSpacing={-0.6}>
          {money(p.amount, currency)}
        </DocText>
        <DocText kind="small" color={paper.sub}>
          {p.amountInWords ?? toWords(p.amount)}
        </DocText>
      </Panel>
      <View style={{ flexDirection: 'row', gap: 16 }}>
        {p.account ? (
          <Panel style={{ flex: 1 }}>
            <DocText kind="label">Account</DocText>
            <DocText kind="strong">{p.account}</DocText>
          </Panel>
        ) : null}
        {allocations.length > 0 ? (
          <Panel style={{ flex: 1.4 }}>
            <DocText kind="label">Applied to</DocText>
            {allocations.slice(0, 5).map((a) => (
              <View key={a.ref} style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                <DocText kind="body">{a.ref}</DocText>
                <DocText kind="strong">{money(a.amount, currency)}</DocText>
              </View>
            ))}
            {allocations.length > 5 ? (
              <DocText kind="small" color={paper.faint}>
                … {allocations.length - 5} more
              </DocText>
            ) : null}
          </Panel>
        ) : null}
      </View>
      {p.note ? (
        <View style={{ gap: 2 }}>
          <DocText kind="label">Note</DocText>
          <DocText kind="small" numberOfLines={3}>
            {p.note}
          </DocText>
        </View>
      ) : null}
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', paddingTop: 6 }}>
        <SignatureLine label={c.sign} />
        <SignatureLine label="Authorised signature" />
      </View>
      <DocFooter />
      <Dashed />
      <DocText kind="small" color={paper.faint} align="center">
        Cut or fold here
      </DocText>
    </Page>
  );
}
