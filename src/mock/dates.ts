import type { ISODate } from '@/types';
import { parseISO, toISO } from '@/utils/format';

export const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Adds calendar months, clamping the day (31 Jan + 1 month = 28 Feb). */
export const addMonths = (iso: ISODate, months: number): ISODate => {
  const d = parseISO(iso);
  const day = d.getDate();
  d.setDate(1);
  d.setMonth(d.getMonth() + months);
  const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  d.setDate(Math.min(day, last));
  return toISO(d);
};

export const monthKey = (iso: ISODate): string => iso.slice(0, 7);
export const monthStart = (iso: ISODate): ISODate => `${iso.slice(0, 7)}-01`;
export const monthEnd = (iso: ISODate): ISODate => {
  const d = parseISO(iso);
  return toISO(new Date(d.getFullYear(), d.getMonth() + 1, 0));
};
export const monthLabel = (iso: ISODate): string => MONTHS_SHORT[parseISO(iso).getMonth()];
