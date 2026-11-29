import { moneyToday, parseMoney } from '../../data/money/value';

export const hiddenAmount = '₹ ••,•••';

const wholeRupees = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });
const paiseRupees = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const compactRupees = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 });
const dayLabel = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
const weekday = new Intl.DateTimeFormat('en-GB', { weekday: 'short', timeZone: 'UTC' });
const clock = new Intl.DateTimeFormat('en-IN', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'Asia/Kolkata' });

export function moneyText(minor: number | null | undefined, options: { detail?: boolean; signed?: boolean; compact?: boolean } = {}): string {
  if (minor == null || !Number.isSafeInteger(minor)) return '—';
  const sign = minor < 0 ? '−' : options.signed && minor > 0 ? '+' : '';
  const rupees = Math.abs(minor) / 100;
  if (options.compact && rupees >= 10_000_000) return `${sign}₹${compactRupees.format(rupees / 10_000_000)} Cr`;
  if (options.compact && rupees >= 100_000) return `${sign}₹${compactRupees.format(rupees / 100_000)} L`;
  return `${sign}₹${(options.detail ? paiseRupees : wholeRupees).format(rupees)}`;
}

/** Parse a currency field into exact minor units. Grouping is optional on entry. */
export function parseRupees(text: string): number | null {
  try { return parseMoney(text); }
  catch { return null; }
}

export function moneyDate(value: string | null | undefined, short = false): string {
  if (!value) return '—';
  const civil = value.slice(0, 10);
  const date = new Date(`${civil}T00:00:00Z`);
  if (!Number.isFinite(date.getTime())) return '—';
  return short ? weekday.format(date) : dayLabel.format(date).replace(',', '');
}

export function moneyClock(value: string | null | undefined): string {
  const instant = value ? new Date(value) : null;
  return instant && Number.isFinite(instant.getTime()) ? clock.format(instant) : '—';
}

export const indiaToday = () => moneyToday('Asia/Kolkata');

/** Server-written proof and detail copy can carry rupees inline. Mask before it reaches rendered text. */
export function maskMoney(text: string | null | undefined): string {
  return (text ?? '').replace(/(?:[+−-]\s*)?(?:₹|\bINR|\bRs\.?)\s*[\d.,]+(?:\s*(?:–|−|-)\s*₹?\s*[\d.,]+)?(?:\s+(?:crore|lakh|Cr|L)\b)?/gi, hiddenAmount);
}
