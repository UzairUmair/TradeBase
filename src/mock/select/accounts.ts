import type { Account, Dataset, ID, ISODate } from '@/types';
import { sum } from '@/utils/calc';
import { DEMO_TODAY, addDays } from '@/utils/format';
import { OPENING_DATE } from '../constants';
import { WALK_IN_LABEL, indexOf, memo, returnValue } from './core';
import { expenseEffects } from './expenses';

export type AccountTxnKind =
  | 'opening' | 'receipt' | 'supplier_payment' | 'expense' | 'transfer_in' | 'transfer_out' | 'deposit' | 'withdrawal' | 'refund';

export interface AccountTransaction {
  id: ID;
  date: ISODate;
  refNumber: string;
  refRoute?: string;
  description: string;
  kind: AccountTxnKind;
  direction: 'in' | 'out';
  amount: number;
  /** Running balance after this row. */
  balance: number;
  /** Customer / supplier for receipts and supplier payments; `null` = walk-in. */
  partyId?: ID | null;
}

type Raw = Omit<AccountTransaction, 'balance'>;

/**
 * Per account, oldest first. Inside a day money in is listed before money out,
 * which is also the order the fixtures are generated in.
 */
const txnTable = memo((db) => {
  if (db.persistedFinancialEntries) {
    const out = new Map<ID, AccountTransaction[]>();
    for (const account of db.accounts) {
      let balance = 0;
      out.set(account.id, db.persistedFinancialEntries.filter((row) => row.accountId === account.id).map((row): AccountTransaction => ({
        id: row.id, date: row.date, refNumber: row.number, description: row.description,
        refRoute: row.sourceType === 'payment' || row.sourceType === 'opening_settlement' ? `/payments/${row.sourceId}` : row.sourceType === 'expense' ? `/expenses/${row.sourceId}` : `/accounts/${account.id}`,
        kind: row.sourceType === 'expense' ? 'expense' : row.sourceType === 'payment' || row.sourceType === 'opening_settlement' ? row.debitMinor ? 'receipt' : 'supplier_payment' : row.debitMinor ? 'deposit' : 'withdrawal',
        direction: row.debitMinor ? 'in' : 'out', amount: (row.debitMinor || row.creditMinor) / 100,
        balance: (balance += (row.debitMinor - row.creditMinor) / 100),
      })));
    }
    return out;
  }
  const ix = indexOf(db);
  const raw = new Map<ID, Raw[]>(db.accounts.map((a) => [a.id, []]));
  const add = (accountId: ID, r: Raw) => raw.get(accountId)?.push(r);
  for (const a of db.accounts) {
    add(a.id, { id: `open-${a.id}`, date: OPENING_DATE, refNumber: '—', description: 'Opening balance', kind: 'opening', direction: 'in', amount: a.openingBalance });
  }
  for (const p of db.payments) {
    if (p.status !== 'completed') continue;
    if (p.direction === 'in') {
      const who = p.partyId ? ix.customers.get(p.partyId)?.name ?? 'customer' : WALK_IN_LABEL;
      add(p.accountId, { id: p.id, date: p.date, refNumber: p.number, refRoute: `/payments/${p.id}`, description: `Receipt from ${who}`, kind: 'receipt', direction: 'in', amount: p.amount, partyId: p.partyId });
    } else {
      const who = p.partyId ? ix.suppliers.get(p.partyId)?.name ?? 'supplier' : 'supplier';
      add(p.accountId, { id: p.id, date: p.date, refNumber: p.number, refRoute: `/payments/${p.id}`, description: `Payment to ${who}`, kind: 'supplier_payment', direction: 'out', amount: p.amount, partyId: p.partyId });
    }
  }
  for (const e of db.expenses) {
    for (const effect of expenseEffects(e)) add(e.accountId, { id: effect.amount < 0 ? `${e.id}-reversal` : e.id, date: effect.date, refNumber: e.number, refRoute: `/expenses/${e.id}`, description: `${effect.amount < 0 ? 'Reversal: ' : ''}${e.title}`, kind: 'expense', direction: effect.amount < 0 ? 'in' : 'out', amount: Math.abs(effect.amount) });
  }
  for (const t of db.transfers) {
    const from = ix.accounts.get(t.fromAccountId)?.name ?? 'account';
    const to = ix.accounts.get(t.toAccountId)?.name ?? 'account';
    add(t.fromAccountId, { id: `${t.id}-out`, date: t.date, refNumber: t.number, refRoute: `/accounts/${t.toAccountId}`, description: `Transfer to ${to}`, kind: 'transfer_out', direction: 'out', amount: t.amount });
    add(t.toAccountId, { id: `${t.id}-in`, date: t.date, refNumber: t.number, refRoute: `/accounts/${t.fromAccountId}`, description: `Transfer from ${from}`, kind: 'transfer_in', direction: 'in', amount: t.amount });
  }
  for (const a of db.accountAdjustments) {
    add(a.accountId, { id: a.id, date: a.date, refNumber: a.number, refRoute: `/accounts/${a.accountId}`, description: a.note || (a.type === 'deposit' ? 'Owner deposit' : 'Owner withdrawal'), kind: a.type, direction: a.type === 'deposit' ? 'in' : 'out', amount: a.amount });
  }
  for (const r of db.returns) {
    if (r.settlement !== 'cash' || !r.accountId) continue;
    const sale = r.type === 'sale';
    add(r.accountId, { id: `${r.id}-refund`, date: r.date, refNumber: r.number, refRoute: `/returns/${r.id}`, description: sale ? 'Cash refund to customer' : 'Cash refund from supplier', kind: 'refund', direction: sale ? 'out' : 'in', amount: returnValue(r), partyId: r.partyId });
  }
  const out = new Map<ID, AccountTransaction[]>();
  for (const [id, rows] of raw) {
    const group = (r: Raw) => (r.kind === 'opening' ? 0 : r.direction === 'in' ? 1 : 2);
    rows.sort((a, b) => a.date.localeCompare(b.date) || group(a) - group(b) || a.refNumber.localeCompare(b.refNumber) || a.id.localeCompare(b.id));
    let balance = 0;
    out.set(id, rows.map((r) => ({ ...r, balance: (balance += r.direction === 'in' ? r.amount : -r.amount) })));
  }
  return out;
});

/** Oldest first with running balance; reverse for a newest-first list. */
export const accountTransactions = (db: Dataset, id: ID): AccountTransaction[] => txnTable(db).get(id) ?? [];

export const accountBalance = (db: Dataset, id: ID): number => {
  const rows = txnTable(db).get(id);
  return rows && rows.length ? rows[rows.length - 1].balance : 0;
};

/** Balance at the end of `date`. */
export const accountBalanceAsOf = (db: Dataset, id: ID, date: ISODate): number => {
  const rows = txnTable(db).get(id) ?? [];
  let bal = 0;
  for (const r of rows) {
    if (r.date > date) break;
    bal = r.balance;
  }
  return bal;
};

export const totalFunds = (db: Dataset): number => sum(db.accounts.map((a) => accountBalance(db, a.id)));
export const totalFundsAsOf = (db: Dataset, date: ISODate): number => sum(db.accounts.map((a) => accountBalanceAsOf(db, a.id, date)));

export interface AccountView {
  account: Account;
  balance: number;
  /** Share of total funds, 0–1. */
  share: number;
  transactionCount: number;
  lastTransactionDate: ISODate | null;
}

export const accountViews = memo((db): AccountView[] => {
  const total = totalFunds(db);
  return db.accounts.map((account) => {
    const rows = accountTransactions(db, account.id).filter((r) => r.kind !== 'opening');
    const balance = accountBalance(db, account.id);
    return { account, balance, share: total > 0 ? balance / total : 0, transactionCount: rows.length, lastTransactionDate: rows.length ? rows[rows.length - 1].date : null };
  });
});

export interface DailyCashSummary {
  account: Account | null;
  date: ISODate;
  opening: number;
  /** Receipts from walk-in / POS customers. */
  cashSales: number;
  /** Receipts from other customers. */
  receipts: number;
  paymentsOut: number;
  expenses: number;
  /** Transfers, owner moves and refunds, net. */
  otherNet: number;
  expectedClosing: number;
}

/** Counter reconciliation for the cash account on `date`. */
export const dailyCashSummary = (db: Dataset, date: ISODate = DEMO_TODAY): DailyCashSummary => {
  const account = db.accounts.find((a) => a.type === 'cash') ?? null;
  if (!account) return { account, date, opening: 0, cashSales: 0, receipts: 0, paymentsOut: 0, expenses: 0, otherNet: 0, expectedClosing: 0 };
  const rows = accountTransactions(db, account.id);
  const today = rows.filter((r) => r.date === date);
  const opening = accountBalanceAsOf(db, account.id, addDays(date, -1));
  const total = (f: (r: AccountTransaction) => boolean) => sum(today.filter(f).map((r) => r.amount));
  const cashSales = total((r) => r.kind === 'receipt' && r.partyId === null);
  const receipts = total((r) => r.kind === 'receipt' && r.partyId !== null);
  const paymentsOut = total((r) => r.kind === 'supplier_payment');
  const expenses = total((r) => r.kind === 'expense');
  const otherNet = sum(today.filter((r) => !['receipt', 'supplier_payment', 'expense'].includes(r.kind)).map((r) => (r.direction === 'in' ? r.amount : -r.amount)));
  return { account, date, opening, cashSales, receipts, paymentsOut, expenses, otherNet, expectedClosing: opening + cashSales + receipts - paymentsOut - expenses + otherNet };
};
