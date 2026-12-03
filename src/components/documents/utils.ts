import type { CurrencyCode } from '@/types';
import { formatMoney, formatNumber } from '@/utils/format';

const ONES = [
  'zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve',
  'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen',
];
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
const SCALES = ['', 'thousand', 'million', 'billion', 'trillion'];

const below1000 = (n: number): string => {
  const parts: string[] = [];
  if (n >= 100) {
    parts.push(`${ONES[Math.floor(n / 100)]} hundred`);
    n %= 100;
  }
  if (n >= 20) {
    const t = TENS[Math.floor(n / 10)];
    parts.push(n % 10 ? `${t}-${ONES[n % 10]}` : t);
  } else if (n > 0) {
    parts.push(ONES[n]);
  }
  return parts.join(' ');
};

const wordsOf = (n: number): string => {
  if (n === 0) return 'zero';
  const groups: string[] = [];
  let i = 0;
  while (n > 0 && i < SCALES.length) {
    const chunk = n % 1000;
    if (chunk) groups.unshift(`${below1000(chunk)}${SCALES[i] ? ` ${SCALES[i]}` : ''}`);
    n = Math.floor(n / 1000);
    i++;
  }
  return groups.join(' ');
};

/** "Twelve thousand one hundred ten rupees only" (English, up to trillions). */
export function amountInWords(n: number): string {
  const abs = Math.abs(Number.isFinite(n) ? n : 0);
  let whole = Math.floor(abs);
  let paisa = Math.round((abs - whole) * 100);
  if (paisa === 100) {
    whole += 1;
    paisa = 0;
  }
  const text = `${n < 0 ? 'minus ' : ''}${wordsOf(whole)} ${whole === 1 ? 'rupee' : 'rupees'}${paisa ? ` and ${wordsOf(paisa)} paisa` : ''} only`;
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export const money = (n: number, currency: CurrencyCode = 'PKR', decimals = 0): string =>
  formatMoney(n, { currency, decimals });

/** Plain grouped figure for table cells. */
export const num = (n: number, decimals = 0): string => (n < 0 ? '−' : '') + formatNumber(Math.abs(n), decimals);

/** Deterministic bar widths (1–3 units) derived from a string, for decorative barcodes. */
export function barcodeBars(seed: string, count = 42): { x: number; w: number }[] {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  const bars: { x: number; w: number }[] = [];
  let x = 0;
  for (let i = 0; i < count; i++) {
    h = Math.imul(h ^ (h >>> 15), 2246822519) >>> 0;
    const w = (h % 3) + 1;
    if (i % 2 === 0) bars.push({ x, w });
    x += w;
  }
  return bars.map((b) => ({ x: b.x / x, w: b.w / x }));
}

/** Rate shown beside tax: explicit when given, otherwise derived from the totals. */
export const taxRateOf = (tax: number, taxable: number, explicit?: number): number =>
  explicit ?? (taxable > 0 ? Math.round((tax / taxable) * 1000) / 10 : 0);

export const FOOTER_NOTE = 'Generated with TradeBase · Sample document — not valid for tax purposes';
