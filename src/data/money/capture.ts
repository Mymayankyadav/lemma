import type { Account, Category } from './contract';
import { civilDate, cleanMoneyText, moneyToday, parseMoney } from './value';
import { onAccountChange } from '../authBoundary';

export type MoneyCaptureRoute = '/money/ask' | '/money/log' | '/money/supplies/add';
type CaptureDraft = { text: string; route: MoneyCaptureRoute };
let captureDraft: CaptureDraft | null = null;

export function setMoneyCaptureText(text: string, route: MoneyCaptureRoute = '/money/ask'): void {
  captureDraft = { text: cleanMoneyText(text, 500), route };
}
export function readMoneyCaptureDraft(route: MoneyCaptureRoute): CaptureDraft | null {
  return captureDraft?.route === route ? captureDraft : null;
}
export function clearMoneyCaptureDraft(draft: CaptureDraft | null): void {
  if (draft && captureDraft === draft) captureDraft = null;
}
onAccountChange(() => { captureDraft = null; });
export interface MoneyCapture {
  amountMinor: number | null; accountId: string | null; categoryId: string | null;
  valueOn: string; noteText: string; income: boolean; warnings: string[];
}
/** Local parsing only: every inferred chip is editable before the command is sent. */
export function parseMoneyCapture(text: string, accounts: readonly Account[], categories: readonly Category[], today = moneyToday()): MoneyCapture {
  civilDate(today);
  const normalized = text.normalize('NFKC').replace(/[०-९]/g, digit => String(digit.charCodeAt(0) - 0x0966));
  // Dates, account suffixes and quantities must not win over a stated price.
  const searchable = normalized.replace(/\b\d{4}-\d{2}-\d{2}\b|(?:[*•x]{2,}|ending\s+(?:in\s+)?)[0-9]{2,4}\b/gi, value => ' '.repeat(value.length));
  const number = '-?\\d[\\d,]*(?:\\.\\d+)?(?:\\s*(?:lakh|lac|crore|cr|k|l)\\b)?';
  const currency = new RegExp('(?:₹|\\b(?:rs\\.?|inr)\\s*)\\s*(' + number + ')(?![\\d.,])', 'gi');
  const prices = [...searchable.matchAll(currency)];
  const cue = new RegExp('\\b(?:for|paid|spent|received|cost|salary|refund|credited)\\s+(' + number + ')(?![\\d.,])', 'gi');
  const cues = [...searchable.matchAll(cue)];
  const numbers = [...searchable.matchAll(new RegExp('(?<![\\p{L}\\d.,])(' + number + ')(?![\\d.,])', 'giu'))];
  const amountCandidates = prices.length ? prices : cues.length ? cues : numbers;
  const amount = amountCandidates.length === 1 ? amountCandidates[0] : null;
  const warnings: string[] = [];
  let amountMinor: number | null = null;
  if (amount) { try { amountMinor = Math.abs(parseMoney(amount[1])); } catch { warnings.push('Check the amount.'); } }
  else warnings.push(amountCandidates.length > 1 ? 'More than one amount was found. Enter the total price.' : 'Add the amount.');
  const income = /\b(received|salary|income|refund|credited)\b|वापस|मिले|वेतन/i.test(normalized);
  const lower = normalized.toLocaleLowerCase('en-IN');
  const active = accounts.filter(row => !row.archived);
  const direct = active.filter(row => lower.includes(row.label.toLocaleLowerCase('en-IN')) || Boolean(row.mask && /^\d{2,4}$/.test(row.mask) && new RegExp(`(?:\\*|•|x){2,}${row.mask}\\b`, 'i').test(normalized)));
  const kind = /upi\s*lite/i.test(normalized) ? 'upi_lite' : /\bcash\b|नकद/i.test(normalized) ? 'cash' : /\bcard\b/i.test(normalized) ? 'credit_card' : /\bupi\b/i.test(normalized) ? 'bank' : null;
  const candidates = direct.length ? direct : kind ? active.filter(row => row.kind === kind) : active.length === 1 ? active : [];
  const accountId = candidates.length === 1 ? candidates[0].id : null;
  if (!accountId) warnings.push('Choose the account.');
  const categoryHints: [RegExp, RegExp][] = [
    [/chai|tea|coffee|चाय|snack|cafe/i, /chai|eating|food/i], [/pen|pencil|notebook|stationery|किताब/i, /stationery/i],
    [/bus|metro|train|cab|auto|petrol|fuel/i, /transport/i], [/grocery|milk|rice|दूध/i, /grocer/i],
    [/rent|किराया/i, /rent/i], [/electric|mobile|recharge|bill/i, /utilit/i], [/medicine|doctor|health/i, /health/i],
    [/salary|वेतन/i, /salary/i],
  ];
  const hint = categoryHints.find(([pattern]) => pattern.test(normalized));
  const categoryId = hint ? categories.find(row => hint[1].test(row.label))?.id ?? null : null;
  let valueOn = today;
  const explicitDate = /\b\d{4}-\d{2}-\d{2}\b/.exec(normalized)?.[0];
  if (explicitDate) { try { valueOn = civilDate(explicitDate); } catch { warnings.push('Check the date.'); } }
  else if (/\byesterday\b/i.test(normalized)) {
    const date = new Date(`${today}T12:00:00Z`); date.setUTCDate(date.getUTCDate() - 1); valueOn = date.toISOString().slice(0, 10);
  }
  else if (/कल/i.test(normalized)) warnings.push('“कल” can mean yesterday or tomorrow. Check the date.');
  const noteText = cleanMoneyText(amount ? normalized.slice(0, amount.index) + normalized.slice(amount.index + amount[0].length) : normalized);
  return { amountMinor: amountMinor === null ? null : income ? amountMinor : -amountMinor, accountId, categoryId, valueOn, noteText, income, warnings };
}
