import { parseRupees } from '../money/format';
import { civilDay, monthIndex, monthNames, monthOn, monthPattern, readCivilDay, shiftDay } from './dates';

export interface MoneyPeriod { fromOn: string; toOn: string; label: string }
export interface MoneyFilter { kind: 'category' | 'payee' | 'category-or-payee'; text: string }

export type MoneyIntent =
  | { kind: 'activity'; flow: 'expense' | 'income'; period: MoneyPeriod; filter?: MoneyFilter }
  | { kind: 'balance'; account?: string }
  | { kind: 'safe-to-spend' }
  | { kind: 'bills' }
  | { kind: 'last-payment'; payee: string }
  | { kind: 'afford'; amountMinor: number; item: string };

// Published central government holiday calendars. Unknown years require an explicit date.
const diwaliByYear: Readonly<Record<string, string>> = { '2025': '2025-10-20', '2026': '2026-11-08' };
const namedMonth = new RegExp(`\\b(?:in|during|for)\\s+(${monthPattern})(?:\\s+(\\d{4}))?$`, 'i');
const datedSince = /\bsince\s+(.+)$/i;
const relativeDays = /\b(?:in (?:the )?|over (?:the )?|for (?:the )?)?(?:last|past)\s+(\d{1,4})\s+(day|week|month)s?$/i;
const repeatedPeriod = /\b(?:in (?:the )?|over (?:the )?|for (?:the )?)?(this|last)\s+(week|month|year)$/i;
const fixedDay = /\b(today|yesterday)$/i;

function monthPeriod(year: number, month: number, today: string): MoneyPeriod {
  const fromOn = monthOn(year, month);
  const end = shiftDay(monthOn(year, month + 1), -1);
  return { fromOn, toOn: today < end && today >= fromOn ? today : end, label: `${monthNames[month]} ${year}` };
}

function moneyPeriod(query: string, today: string): { term: string; period: MoneyPeriod } | null {
  const year = Number(today.slice(0, 4)), month = Number(today.slice(5, 7)) - 1;
  const take = (match: RegExpExecArray, period: MoneyPeriod) => ({ term: query.slice(0, match.index).trim(), period });
  const named = namedMonth.exec(query);
  if (named) {
    const index = monthIndex(named[1]);
    const requestedYear = named[2] ? Number(named[2]) : year - Number(index > month);
    if (requestedYear < 1) return null;
    return take(named, monthPeriod(requestedYear, index, today));
  }
  const since = datedSince.exec(query);
  if (since) {
    const holiday = /^(?:diwali|deepavali)(?:\s+(\d{4}))?$/i.exec(since[1]);
    const day = holiday ? diwaliByYear[holiday[1] ?? String(year)] : readCivilDay(since[1], today, 'past');
    const fromOn = holiday && !holiday[1] && day && day > today ? diwaliByYear[String(year - 1)] : day;
    if (!fromOn || fromOn > today) return null;
    return take(since, { fromOn, toOn: today, label: holiday ? 'Since Diwali' : `Since ${fromOn}` });
  }
  const relative = relativeDays.exec(query);
  if (relative) {
    const count = Number(relative[1]), unit = relative[2].toLowerCase();
    if (count < 1 || count > 3660 || (unit === 'month' && count > 120)) return null;
    const fromOn = unit === 'month' ? monthOn(year, month - count + 1) : shiftDay(today, 1 - count * (unit === 'week' ? 7 : 1));
    return take(relative, { fromOn, toOn: today, label: `Last ${count} ${unit}${count === 1 ? '' : 's'}` });
  }
  const repeated = repeatedPeriod.exec(query);
  if (repeated) {
    const last = repeated[1].toLowerCase() === 'last';
    const unit = repeated[2].toLowerCase();
    if (unit === 'month') {
      const start = new Date(`${monthOn(year, month - Number(last))}T00:00:00Z`);
      return take(repeated, monthPeriod(start.getUTCFullYear(), start.getUTCMonth(), today));
    }
    if (unit === 'year') {
      const fromOn = monthOn(year - Number(last), 0);
      return take(repeated, { fromOn, toOn: last ? shiftDay(monthOn(year, 0), -1) : today, label: String(year - Number(last)) });
    }
    const weekday = new Date(`${today}T00:00:00Z`).getUTCDay();
    const monday = shiftDay(today, -((weekday + 6) % 7));
    return take(repeated, { fromOn: last ? shiftDay(monday, -7) : monday,
      toOn: last ? shiftDay(monday, -1) : today, label: last ? 'Last week' : 'This week' });
  }
  const day = fixedDay.exec(query);
  if (day) {
    const yesterday = day[1].toLowerCase() === 'yesterday';
    const on = yesterday ? shiftDay(today, -1) : today;
    return take(day, { fromOn: on, toOn: on, label: yesterday ? 'Yesterday' : 'Today' });
  }
  return { term: query, period: monthPeriod(year, month, today) };
}

const purchase = /^(?:can|could|should)\s+i\s+afford\s+(?:(?:₹|inr\b|rs\.?)\s*)?(\d+(?:,\d+)*(?:\.\d{1,2})?)(?:\s*(?:rupees?|inr)\b)?\s+(.+)$/i;
const spend = /^(?:(?:how much(?: money)?|what(?:'s| is| was)|show(?: me)?)\s+)?(?:(?:did|do|have|has)\s+)?(?:(?:i|my|we|the|our|total)\s+)*(spend(?:ing)?|spent|expenses?|paid|earn(?:ed|ings)?|received|made|income)\b/i;
const paidTo = /\b(?:last\s+payment\s+(?:to|at|for)|last\s+paid(?:\s+(?:to|at|for))?)\s+(.+)$/i;

export function parseMoneyIntent(query: string, today = civilDay(new Date())): MoneyIntent | null {
  const text = query.trim().replace(/[\s?!.]+$/, '');
  const buy = purchase.exec(text);
  if (buy) {
    const amountMinor = parseRupees(buy[1]);
    if (amountMinor !== null && amountMinor >= 0) return { kind: 'afford', amountMinor, item: buy[2].trim() };
  }
  if (/\b(?:safe[- ]to[- ]spend|how much can i spend|spending allowance)\b/i.test(text)) return { kind: 'safe-to-spend' };
  if (/^(?:(?:what(?:'s| is| are)|when (?:is|are)|show(?: me)?)\s+)?(?:my\s+|the\s+)*(?:(?:next|upcoming)\s+)?(?:bills?|dues?|(?:credit )?card dues?|upcoming payments?)(?:\s+due)?$/i.test(text)) return { kind: 'bills' };
  const last = paidTo.exec(text);
  if (last) return { kind: 'last-payment', payee: last[1] };
  const balance = /^(?:(?:what(?:'s| is)|show(?: me)?)\s+)?(?:(?:my|the|current|available|account|bank)\s+)*balances?(?:\s+(?:in|of|for|on)\s+(.+))?$/i.exec(text);
  if (balance) return { kind: 'balance', account: balance[1] };
  const activity = spend.exec(text);
  if (!activity) return null;
  const flow = /^(?:earn|receiv|made|income)/i.test(activity[1]) ? 'income' : 'expense';
  const range = moneyPeriod(text.slice(activity[0].length).trim(), today);
  if (!range || range.period.fromOn > range.period.toOn) return null;
  let filter: MoneyFilter | undefined;
  if (range.term && !/^(?:in total|altogether|overall|total)$/i.test(range.term)) {
    const match = /^(on|at|to|from|for|in)\s+(.+)$/i.exec(range.term);
    if (!match) return null;
    const prefix = match[1].toLowerCase();
    const kind = prefix === 'in' ? 'category' : /^(?:at|to|from)$/.test(prefix) ? 'payee' : 'category-or-payee';
    filter = { kind, text: match[2].trim() };
  }
  return { kind: 'activity', flow, period: range.period, filter };
}
