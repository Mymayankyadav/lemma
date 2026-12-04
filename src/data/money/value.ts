import type { Fact, MoneyCommand, MoneyResource, MoneySnapshot, MoneyTodayCard } from './contract';

export function minor(value: unknown, label = 'Amount'): number {
  const parsed = typeof value === 'string' && /^-?\d+$/.test(value) ? Number(value) : value;
  if (typeof parsed !== 'number' || !Number.isSafeInteger(parsed)) throw new Error(`${label} must be safe integer paise`);
  return parsed;
}
/** Decimal parsing avoids multiplying a binary floating point amount by 100. */
export function parseMoney(text: string): number {
  const raw = text.normalize('NFKC').trim().replace(/^(?:₹|rs\.?|inr)\s*/i, '');
  if (raw.includes(',') && !/^-?(?:\d{1,3}(?:,\d{3})+|\d{1,2}(?:,\d{2})*,\d{3})(?:\.\d{1,2})?\s*(?:k|lakh|lac|l|crore|cr)?$/i.test(raw)) throw new Error('Check the amount separators');
  const cleaned = raw.replace(/[,\s]/g, '');
  const match = /^(-?)(\d+)(?:\.(\d{1,2}))?(k|lakh|lac|l|crore|cr)?$/i.exec(cleaned);
  if (!match) throw new Error('Enter an amount with at most two decimal places');
  const scale = ({ k: 1000n, lakh: 100000n, lac: 100000n, l: 100000n, crore: 10000000n, cr: 10000000n } as Record<string, bigint>)[match[4]?.toLowerCase()] ?? 1n;
  const result = (BigInt(match[2]) * 100n + BigInt((match[3] ?? '').padEnd(2, '0'))) * scale * (match[1] ? -1n : 1n);
  return minor(Number(result));
}
export function moneyText(value: number, paise = false): string {
  return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: paise ? 2 : 0, maximumFractionDigits: paise ? 2 : 0 }).format(minor(value) / 100);
}
export function cleanMoneyText(value: unknown, max = 2000): string {
  return String(value ?? '').normalize('NFKC').replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}
/** The exact-merchant filter accepts short names and excludes pasted identifiers. */
export function merchantLookupName(raw: string | undefined): string | null {
  const name = raw?.trim();
  return name && name.length <= 60 && !/[0-9]{4,}|[@/\\:]|https?|[\u0000-\u001f\u007f-\u009f]/.test(name) ? name : null;
}
export function civilDate(value: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error('Use a calendar date');
  const date = new Date(`${value}T00:00:00Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) throw new Error('Invalid calendar date');
  return value;
}
export function moneyToday(timeZone = 'Asia/Kolkata'): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}
export function makeMoneyCommand(resource: MoneyResource, operation: string, patch: Record<string, unknown>, targetId: string = crypto.randomUUID(), expectedVersion = 0): MoneyCommand {
  return { operationId: crypto.randomUUID(), schemaVersion: 1, resource, operation, target: { id: targetId }, expectedVersion, patch };
}
export function moneyFact(value: number, asOf: string, grade: Fact['grade'] = 'derived', basis: string[] = []): Fact {
  return { value: grade === 'missing' ? null : minor(value), unit: 'INR_minor', grade, asOf, basis };
}
export function todayCardFromSnapshot(snapshot: MoneySnapshot): MoneyTodayCard {
  const due = snapshot.obligations.filter(row => row.status === 'scheduled' && row.kind !== 'income').sort((a, b) => a.dueOn.localeCompare(b.dueOn))[0];
  return { availableNow: snapshot.availableNow, safeToSpend: snapshot.safeToSpend,
    urgent: due ? { label: due.label, dueOn: due.dueOn, amountMinor: due.amountMinor, href: '/money/bills' } : null,
    hidden: snapshot.settings.hideOnToday, blurAmounts: snapshot.settings.blurAmounts, asOf: snapshot.asOf,
    todayAllowance: snapshot.todayAllowance, horizonOn: snapshot.forecast?.horizonOn };
}
