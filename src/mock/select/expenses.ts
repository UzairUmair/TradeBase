import type { Expense } from '@/types';

/** Keep dated history: reversal offsets the expense on its accounting date. */
export function expenseEffects(expense: Expense): { date: string; amount: number }[] {
  if (expense.state !== 'reversed') return [{ date: expense.date, amount: expense.amount }];
  if (!expense.reversalDate) return [];
  return [{ date: expense.date, amount: expense.amount }, { date: expense.reversalDate, amount: -expense.amount }];
}
