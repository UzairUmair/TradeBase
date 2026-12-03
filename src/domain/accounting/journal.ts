import { DomainError } from '../errors';

export interface JournalLine {
  accountKey: string;
  debitMinor: number;
  creditMinor: number;
  partyType?: 'customer' | 'supplier';
  partyId?: string;
  memo?: string;
}

export function assertBalancedJournal(lines: readonly JournalLine[]): void {
  if (lines.length < 2) throw new DomainError('UNBALANCED_JOURNAL', 'A journal requires at least two lines.');
  let debit = 0n;
  let credit = 0n;
  for (const line of lines) {
    if (!line.accountKey || !Number.isSafeInteger(line.debitMinor) || !Number.isSafeInteger(line.creditMinor) || line.debitMinor < 0 || line.creditMinor < 0 || (line.debitMinor > 0) === (line.creditMinor > 0)) {
      throw new DomainError('UNBALANCED_JOURNAL', 'Each journal line must contain exactly one non-zero debit or credit.');
    }
    debit += BigInt(line.debitMinor);
    credit += BigInt(line.creditMinor);
  }
  if (debit === 0n || debit !== credit) throw new DomainError('UNBALANCED_JOURNAL', 'Journal debits and credits must balance.');
}

export function reverseJournalLines(lines: readonly JournalLine[]): JournalLine[] {
  assertBalancedJournal(lines);
  return lines.map((line) => ({ ...line, debitMinor: line.creditMinor, creditMinor: line.debitMinor, memo: `Reversal: ${line.memo ?? ''}`.trim() }));
}

export function trialBalance(lines: readonly (JournalLine & { accountKey: string })[]): Map<string, { debitMinor: number; creditMinor: number }> {
  const result = new Map<string, { debitMinor: number; creditMinor: number }>();
  for (const line of lines) {
    const current = result.get(line.accountKey) ?? { debitMinor: 0, creditMinor: 0 };
    current.debitMinor += line.debitMinor;
    current.creditMinor += line.creditMinor;
    result.set(line.accountKey, current);
  }
  const debit = [...result.values()].reduce((sum, row) => sum + BigInt(row.debitMinor), 0n);
  const credit = [...result.values()].reduce((sum, row) => sum + BigInt(row.creditMinor), 0n);
  if (debit !== credit) throw new DomainError('UNBALANCED_JOURNAL', 'Trial balance is out of balance.');
  return result;
}
