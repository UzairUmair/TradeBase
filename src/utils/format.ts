import type { CurrencyCode, DateFormatKey, ISODate } from '@/types';
import { todayLocal } from './localDate';

/** The prototype's fixed "today". All fixtures and period maths are relative to it. */
export const DEMO_TODAY: ISODate = '2026-11-28';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const group = (digits: string): string => digits.replace(/\B(?=(\d{3})+(?!\d))/g, ',');

export interface MoneyOptions {
  currency?: CurrencyCode | null;
  decimals?: number;
  /** 1.2M / 450K style, for chart axes and tight tiles. */
  compact?: boolean;
  /** Prefix positive values with "+". */
  signed?: boolean;
}

export const formatNumber = (value: number, decimals = 0): string => {
  const fixed = Math.abs(value).toFixed(decimals);
  const [int, frac] = fixed.split('.');
  return `${value < 0 ? '−' : ''}${group(int)}${frac ? `.${frac}` : ''}`;
};

export const formatCompact = (value: number): string => {
  const abs = Math.abs(value);
  const sign = value < 0 ? '−' : '';
  const trim = (n: number, d: number) => n.toFixed(d).replace(/\.?0+$/, '');
  if (abs >= 1_000_000_000) return `${sign}${trim(abs / 1_000_000_000, 2)}B`;
  if (abs >= 1_000_000) return `${sign}${trim(abs / 1_000_000, 2)}M`;
  if (abs >= 10_000) return `${sign}${trim(abs / 1_000, 0)}K`;
  if (abs >= 1_000) return `${sign}${trim(abs / 1_000, 1)}K`;
  return `${sign}${trim(abs, 0)}`;
};

/** `PKR 12,110` — code prefix, grouped thousands, true minus sign for negatives. */
export const formatMoney = (value: number, opts: MoneyOptions = {}): string => {
  const { currency = 'PKR', decimals = 0, compact = false, signed = false } = opts;
  const body = compact ? formatCompact(Math.abs(value)) : formatNumber(Math.abs(value), decimals);
  const sign = value < 0 ? '−' : signed && value > 0 ? '+' : '';
  return `${sign}${currency ? `${currency} ` : ''}${body}`;
};

export const formatPercent = (value: number | null, decimals = 1, signed = false): string => {
  if (value === null || !Number.isFinite(value)) return '—';
  const sign = value < 0 ? '−' : signed && value > 0 ? '+' : '';
  return `${sign}${Math.abs(value).toFixed(decimals)}%`;
};

export const formatQty = (qty: number, unit?: string): string => `${formatNumber(qty)}${unit ? ` ${unit}` : ''}`;

export const parseISO = (iso: string): Date => {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  return new Date(y, m - 1, d);
};

export const toISO = (date: Date): ISODate => {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())}`;
};

export const addDays = (iso: ISODate, days: number): ISODate => {
  const d = parseISO(iso);
  d.setDate(d.getDate() + days);
  return toISO(d);
};

export const diffDays = (a: ISODate, b: ISODate): number =>
  Math.round((parseISO(a).getTime() - parseISO(b).getTime()) / 86_400_000);

export const formatDate = (iso: string, format: DateFormatKey = 'DD MMM YYYY'): string => {
  const d = parseISO(iso);
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = String(d.getFullYear());
  switch (format) {
    case 'DD/MM/YYYY':
      return `${dd}/${mm}/${yyyy}`;
    case 'MM/DD/YYYY':
      return `${mm}/${dd}/${yyyy}`;
    case 'YYYY-MM-DD':
      return `${yyyy}-${mm}-${dd}`;
    default:
      return `${dd} ${MONTHS[d.getMonth()]} ${yyyy}`;
  }
};

/** `28 Nov` — for dense rows and chart axes. */
export const formatDayMonth = (iso: string): string => {
  const d = parseISO(iso);
  return `${d.getDate()} ${MONTHS[d.getMonth()]}`;
};

export const formatMonth = (iso: string, withYear = false): string => {
  const d = parseISO(iso);
  return withYear ? `${MONTHS[d.getMonth()]} ${d.getFullYear()}` : MONTHS[d.getMonth()];
};

export const formatWeekday = (iso: string): string => WEEKDAYS[parseISO(iso).getDay()];

export const formatTime = (isoDateTime: string): string => {
  const d = new Date(isoDateTime);
  const h = d.getHours();
  const m = String(d.getMinutes()).padStart(2, '0');
  return `${h % 12 === 0 ? 12 : h % 12}:${m} ${h < 12 ? 'AM' : 'PM'}`;
};

/** Today / Yesterday / formatted date, relative to the device's local day. */
export const formatRelativeDay = (iso: string, format: DateFormatKey = 'DD MMM YYYY'): string => {
  const days = diffDays(todayLocal(), iso.slice(0, 10));
  if (days === 0) return 'Today';
  if (days === 1) return 'Yesterday';
  return formatDate(iso, format);
};

export const formatDateRange = (from: ISODate, to: ISODate): string => {
  const a = parseISO(from);
  const b = parseISO(to);
  if (from === to) return formatDate(from);
  if (a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth()) {
    return `${a.getDate()} – ${b.getDate()} ${MONTHS[b.getMonth()]} ${b.getFullYear()}`;
  }
  if (a.getFullYear() === b.getFullYear()) return `${formatDayMonth(from)} – ${formatDate(to)}`;
  return `${formatDate(from)} – ${formatDate(to)}`;
};

/** `+92 300 1234567` from any reasonable Pakistani mobile input. */
export const formatPhonePK = (raw: string): string => {
  const digits = raw.replace(/\D/g, '');
  const national = digits.startsWith('92') ? digits.slice(2) : digits.startsWith('0') ? digits.slice(1) : digits;
  if (national.length !== 10) return raw;
  return `+92 ${national.slice(0, 3)} ${national.slice(3)}`;
};

export const initialsOf = (name: string): string =>
  name
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? '')
    .join('');

/** Parses user-typed money ("12,500") into a number; invalid input yields 0. */
export const parseAmount = (text: string): number => {
  const n = Number(text.replace(/[^0-9.]/g, ''));
  return Number.isFinite(n) ? n : 0;
};
