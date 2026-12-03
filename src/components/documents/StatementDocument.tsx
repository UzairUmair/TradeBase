import { View } from 'react-native';

import type { CurrencyCode } from '@/types';
import { formatDate, formatDateRange } from '@/utils/format';

import { DocHeader, SimpleTable, Stat, type SimpleRow } from './docLayout';
import { DocFooter, DocText, Page, PartyBlock, paper } from './paper';
import type { DocBusiness, DocParty } from './types';
import { money, num } from './utils';

export interface StatementEntry {
  date: string;
  ref: string;
  description: string;
  debit: number;
  credit: number;
  balance: number;
}

export interface StatementDocumentProps {
  partyType: 'customer' | 'supplier';
  business: DocBusiness;
  party: DocParty;
  range: { from: string; to: string };
  opening: number;
  entries: StatementEntry[];
  totals: { debit: number; credit: number; closing: number };
  currency?: CurrencyCode;
}

const MAX_ROWS = 22;
const dash = (n: number) => (n ? num(n) : '—');

/** Ledger statement with running balance. Rows beyond 22 collapse into "… n more entries". */
export function StatementDocument(p: StatementDocumentProps) {
  const currency = p.currency ?? 'PKR';
  const customer = p.partyType === 'customer';
  const over = p.entries.length > MAX_ROWS;
  const shown = over ? p.entries.slice(0, MAX_ROWS - 1) : p.entries;
  const rows: SimpleRow[] = [
    { cells: ['', '', 'Opening balance', '', '', num(p.opening)], kind: 'muted' },
    ...shown.map((e) => ({ cells: [formatDate(e.date, 'DD/MM/YYYY'), e.ref, e.description, dash(e.debit), dash(e.credit), num(e.balance)] })),
  ];
  return (
    <Page style={{ padding: 34, gap: 14 }}>
      <DocHeader business={p.business} title="STATEMENT OF ACCOUNT" subtitle={customer ? 'Customer statement' : 'Supplier statement'} />
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' }}>
        <PartyBlock title={customer ? 'Customer' : 'Supplier'} party={p.party} />
        <View style={{ alignItems: 'flex-end', gap: 1.5 }}>
          <DocText kind="label">Statement period</DocText>
          <DocText kind="strong">{formatDateRange(p.range.from, p.range.to)}</DocText>
        </View>
      </View>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Stat label="Opening balance" value={money(p.opening, currency)} />
        <Stat label="Total debit" value={money(p.totals.debit, currency)} />
        <Stat label="Total credit" value={money(p.totals.credit, currency)} />
        <Stat label={customer ? 'Closing receivable' : 'Closing payable'} value={money(p.totals.closing, currency)} tone="deep" flex={1.2} />
      </View>
      <SimpleTable
        cols={[
          { label: 'Date', flex: 1 },
          { label: 'Ref', flex: 1.2 },
          { label: 'Description', flex: 3 },
          { label: 'Debit', flex: 1.1, align: 'right' },
          { label: 'Credit', flex: 1.1, align: 'right' },
          { label: 'Balance', flex: 1.2, align: 'right' },
        ]}
        rows={rows}
        footer={over ? `… ${p.entries.length - shown.length} more entries` : undefined}
      />
      <View style={{ flex: 1 }} />
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', backgroundColor: paper.mint, borderRadius: 3, paddingVertical: 8, paddingHorizontal: 12 }}>
        <DocText kind="strong" color={paper.deep}>
          Closing balance as at {formatDate(p.range.to)}
        </DocText>
        <DocText size={13} weight="bold" color={paper.deep}>
          {money(p.totals.closing, currency)}
        </DocText>
      </View>
      <DocText kind="small" color={paper.faint}>
        {customer ? 'A positive balance is the amount receivable from the customer.' : 'A positive balance is the amount payable to the supplier.'}
      </DocText>
      <DocFooter />
    </Page>
  );
}
