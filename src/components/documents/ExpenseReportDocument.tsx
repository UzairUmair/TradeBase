import { View } from 'react-native';

import type { CurrencyCode } from '@/types';
import { formatDate, formatDateRange } from '@/utils/format';

import { DocHeader, Panel, SimpleTable } from './docLayout';
import { DocFooter, DocText, Page, paper } from './paper';
import type { DocBusiness } from './types';
import { money, num } from './utils';

export interface ExpenseReportRow {
  date: string;
  ref: string;
  title: string;
  category: string;
  payee: string;
  amount: number;
}

export interface ExpenseReportDocumentProps {
  business: DocBusiness;
  range: { from: string; to: string };
  rows: ExpenseReportRow[];
  /** `share` is a 0–100 percentage. */
  byCategory: { label: string; value: number; share: number }[];
  total: number;
  currency?: CurrencyCode;
}

const MAX_ROWS = 20;

export function ExpenseReportDocument(p: ExpenseReportDocumentProps) {
  const currency = p.currency ?? 'PKR';
  const over = p.rows.length > MAX_ROWS;
  const shown = over ? p.rows.slice(0, MAX_ROWS - 1) : p.rows;
  return (
    <Page style={{ padding: 34, gap: 14 }}>
      <DocHeader business={p.business} title="EXPENSE REPORT" subtitle={formatDateRange(p.range.from, p.range.to)} />
      <View style={{ flexDirection: 'row', gap: 12, alignItems: 'stretch' }}>
        <Panel tone="deep" style={{ width: 170, justifyContent: 'center', gap: 4 }}>
          <DocText kind="label" color={paper.onDeepMuted}>
            Total expenses
          </DocText>
          <DocText size={17} weight="bold" color={paper.onDeep}>
            {money(p.total, currency)}
          </DocText>
          <DocText kind="small" color={paper.onDeepMuted}>
            {p.rows.length} {p.rows.length === 1 ? 'entry' : 'entries'}
          </DocText>
        </Panel>
        <Panel style={{ flex: 1, gap: 5 }}>
          <DocText kind="label">By category</DocText>
          {p.byCategory.slice(0, 6).map((c) => (
            <View key={c.label} style={{ gap: 2 }}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                <DocText kind="small" color={paper.ink}>
                  {c.label}
                </DocText>
                <DocText kind="small" color={paper.ink}>
                  {num(c.value)}  ·  {Math.round(c.share)}%
                </DocText>
              </View>
              <View style={{ height: 3, borderRadius: 2, backgroundColor: paper.hair }}>
                <View style={{ height: 3, borderRadius: 2, backgroundColor: paper.accent, width: `${Math.min(100, Math.max(0, c.share))}%` }} />
              </View>
            </View>
          ))}
        </Panel>
      </View>
      <SimpleTable
        cols={[
          { label: 'Date', flex: 1 },
          { label: 'Ref', flex: 1.1 },
          { label: 'Title', flex: 2.2 },
          { label: 'Category', flex: 1.4 },
          { label: 'Payee', flex: 1.6 },
          { label: 'Amount', flex: 1.2, align: 'right' },
        ]}
        rows={shown.map((r) => ({ cells: [formatDate(r.date, 'DD/MM/YYYY'), r.ref, r.title, r.category, r.payee, num(r.amount)] }))}
        footer={over ? `… ${p.rows.length - shown.length} more entries` : undefined}
      />
      <View style={{ flex: 1 }} />
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', backgroundColor: paper.mint, borderRadius: 3, paddingVertical: 8, paddingHorizontal: 12 }}>
        <DocText kind="strong" color={paper.deep}>
          Total expenses
        </DocText>
        <DocText size={13} weight="bold" color={paper.deep}>
          {money(p.total, currency)}
        </DocText>
      </View>
      <DocFooter />
    </Page>
  );
}
