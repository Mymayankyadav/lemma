import type { MoneySnapshot } from '../../data/money/contract';
import { moneyToday, parseMoney } from '../../data/money/value';
import { localWallParts } from '../time-log/local-time';

export const hiddenAmount = '₹ •••••';

const wholeRupees = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });
const compactRupees = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 });
const dayLabel = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
const weekday = new Intl.DateTimeFormat('en-GB', { weekday: 'short', timeZone: 'UTC' });
const clock = new Intl.DateTimeFormat('en-IN', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: 'Asia/Kolkata' });

export function moneyText(minor: number | null | undefined, options: { detail?: boolean; signed?: boolean; compact?: boolean } = {}): string {
  if (minor == null || !Number.isSafeInteger(minor)) return '—';
  const sign = minor < 0 ? '−' : options.signed && minor > 0 ? '+' : '';
  const absolute = Math.abs(minor);
  const rupees = absolute / 100;
  if (options.compact && rupees >= 10_000_000) return `${sign}₹${compactRupees.format(rupees / 10_000_000)} Cr`;
  if (options.compact && rupees >= 100_000) return `${sign}₹${compactRupees.format(rupees / 100_000)} L`;
  const paise = absolute % 100;
  const whole = (absolute - paise) / 100;
  return options.detail ? `${sign}₹${wholeRupees.format(whole)}.${String(paise).padStart(2, '0')}`
    : `${sign}₹${wholeRupees.format(whole + (paise >= 50 ? 1 : 0))}`;
}

/** Forecasts display whole rupees. Keep the raw values for the calculation and data table. */
export function forecastEstimateText(minor: number | null | undefined, signed = false): string {
  if (minor == null || !Number.isSafeInteger(minor)) return '—';
  const absolute = Math.abs(minor);
  const step = absolute >= 1_000_000 ? 10_000 : 1_000;
  const lower = absolute - absolute % step;
  const upper = lower + step;
  const magnitude = absolute - lower >= step / 2 && Number.isSafeInteger(upper) ? upper : lower;
  const rounded = minor < 0 ? -magnitude : magnitude;
  return `${rounded === minor ? '' : '≈ '}${moneyText(rounded, { signed })}`;
}

/** A spending ceiling always rounds down. Use finer whole-rupee steps for small values. */
export function spendingCeilingMinor(minor: number | null | undefined, daily = false): number | null {
  if (minor == null || !Number.isSafeInteger(minor) || minor < 0) return null;
  const step = !daily && minor >= 10_000 ? 10_000 : minor >= 1_000 ? 1_000 : 100;
  return minor - minor % step;
}

export function spendingCeilingText(minor: number | null | undefined, daily = false): string {
  const rounded = spendingCeilingMinor(minor, daily);
  return `${rounded !== null && rounded !== minor ? '≈ ' : ''}${moneyText(rounded)}`;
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

export const moneyViewDate = (snapshot: MoneySnapshot) =>
  snapshot.mode === 'demo' ? localWallParts(snapshot.asOf, snapshot.settings.timeZone).day : moneyToday(snapshot.settings.timeZone);

export const indiaToday = () => moneyToday('Asia/Kolkata');

/** Server-written proof and detail copy can carry rupees inline. Mask before it reaches rendered text. */
export function maskMoney(text: string | null | undefined): string {
  return (text ?? '').replace(/(?:[+−-]\s*)?(?:₹|\bINR|\bRs\.?)\s*\d+(?:,\d+)*(?:\.\d+)?(?:\s*(?:–|−|-)\s*₹?\s*\d+(?:,\d+)*(?:\.\d+)?)?(?:\s+(?:crore|lakh|Cr|L)\b)?/gi, hiddenAmount)
    .replace(/(?:[+−-]\s*)?\b\d+(?:,\d+)*(?:\.\d+)?\s*(?:\b(?:INR|Rs)\b|\/-)/gi, hiddenAmount);
}
