import type { DateRange, ISODate, PeriodKey } from '@/types';
import { DEMO_TODAY, addDays, diffDays } from '@/utils/format';
import { addMonths, monthEnd, monthStart } from '../dates';

/**
 * today  = the day itself
 * week   = last 7 days including today
 * month  = month-to-date
 * year   = last 12 calendar months, from the 1st of the month 11 months back to today
 * custom = no range of its own, so it falls back to month-to-date
 */
export const periodRange = (period: PeriodKey, today: ISODate = DEMO_TODAY): DateRange => {
  switch (period) {
    case 'today':
      return { from: today, to: today };
    case 'week':
      return { from: addDays(today, -6), to: today };
    case 'year':
      return { from: monthStart(addMonths(today, -11)), to: today };
    default:
      return { from: monthStart(today), to: today };
  }
};

const monthsSpan = (from: ISODate, to: ISODate): number =>
  (Number(to.slice(0, 4)) - Number(from.slice(0, 4))) * 12 + Number(to.slice(5, 7)) - Number(from.slice(5, 7)) + 1;

/**
 * The comparison window. Ranges starting on the 1st shift back by whole
 * calendar months (month-to-date → same days of last month, year → year before);
 * anything else shifts back by its own length.
 */
export const previousRange = (range: DateRange): DateRange => {
  if (range.from.endsWith('-01')) {
    const n = monthsSpan(range.from, range.to);
    const to = addMonths(range.to, -n);
    const full = range.to === monthEnd(range.to);
    return { from: addMonths(range.from, -n), to: full ? monthEnd(to) : to };
  }
  const len = diffDays(range.to, range.from) + 1;
  return { from: addDays(range.from, -len), to: addDays(range.from, -1) };
};

export const inRange = (date: ISODate, range: DateRange): boolean => date >= range.from && date <= range.to;

export const rangeKey = (r: DateRange): string => `${r.from}|${r.to}`;
export const rangeDays = (r: DateRange): number => diffDays(r.to, r.from) + 1;
