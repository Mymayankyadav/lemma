import type { Account, MoneySnapshot } from '../../data/money/contract';
import { localWallParts } from '../time-log/local-time';
import { moneyDate } from './format';

export const liabilityKind = (kind: Account['kind']) => kind === 'credit_card' || kind === 'bnpl' || kind === 'loan' || kind === 'payable';
export const cardDebt = (account: Account) => account.kind === 'credit_card' || account.kind === 'bnpl';

export function accountDay(at: string, timeZone: string): string {
  try { return localWallParts(at, timeZone).day; }
  catch { return at.slice(0, 10); }
}

export function accountAmount(account: Account): number | null {
  const amount = account.availableMinor ?? account.balanceMinor;
  return account.grade === 'missing' || !Number.isSafeInteger(amount) ? null : amount;
}

export function accountsSummary(snapshot: MoneySnapshot, accounts: readonly Account[]) {
  const usable = accounts.filter(account => !liabilityKind(account.kind) && account.liquidity === 'instant' && account.includeInAvailable);
  const debts = accounts.filter(account => liabilityKind(account.kind));
  const includedIds = new Set(snapshot.availableNow.basis.filter(item => item.startsWith('account:')).map(item => item.slice(8).split('@')[0]));
  const dueCards = debts.filter(account => cardDebt(account) || includedIds.has(account.id));
  const sum = (items: readonly Account[], signed = true) => {
    const amounts = items.map(accountAmount);
    if (amounts.some(amount => amount == null)) return null;
    const exact = amounts.reduce<bigint>((value, amount) => value + BigInt(signed ? amount! : Math.max(0, -amount!)), 0n);
    return Number.isSafeInteger(Number(exact)) ? Number(exact) : null;
  };
  const usableMinor = sum(usable), cardMinor = sum(dueCards, false);
  const heldMinor = snapshot.reservations.filter(row => row.status === 'active').reduce((total, row) => total + row.amountMinor, 0);
  const availableMinor = snapshot.availableNow.value;
  const reconciles = availableMinor !== null && usableMinor !== null && cardMinor !== null && Number.isSafeInteger(heldMinor)
    && usableMinor - cardMinor - heldMinor === availableMinor;
  return { usable, debts, usableMinor, owedMinor: sum(debts, false), cardMinor, heldMinor, availableMinor, reconciles };
}

export function accountProvenance(account: Account, zone: string, today: string) {
  if (account.grade === 'missing') return { label: 'Balance unavailable', stale: false };
  const at = accountDay(account.asOf, zone);
  const source = account.balanceSource;
  const statementDate = account.statementThrough || (source === 'statement' ? at : null);
  const hasStatement = Boolean(statementDate || !source && /statement/i.test(account.coverage));
  const hasAlert = source === 'alert' || !source && /sms|bank alerts/i.test(account.coverage);
  const manual = account.balanceIncludesManual === true || /manual|your entries/i.test(account.coverage) && !source;
  const synced = source === 'provider';
  const parts = [hasStatement && `Statement${statementDate ? ` to ${moneyDate(statementDate)}` : ''}`,
    hasAlert && 'Bank alerts', synced && 'Synced',
    (manual || source === 'manual') && 'Your entries', !manual && source !== 'manual' && account.balanceIncludesEntries && 'Ledger entries'].filter(Boolean);
  const label = parts.length ? parts.join(' · ') : 'Ledger balance';
  const freshness = account.kind === 'epf' || account.kind === 'ppf' ? 400 : hasAlert || synced ? 3 : account.kind === 'investment' ? 7 : 35;
  const age = (Date.parse(today) - Date.parse(at)) / 86_400_000;
  const stale = account.grade === 'stale' || age > freshness;
  const dateAlreadyShown = statementDate === at && !hasAlert && !synced && !account.balanceIncludesEntries;
  return { label: stale ? `${label} · Last updated ${moneyDate(at)}` : dateAlreadyShown ? label : `${label} · ${moneyDate(at)}`, stale };
}

export function configuredCardDate(today: string, dueDay: number | null | undefined): string | null {
  if (dueDay == null || !Number.isInteger(dueDay) || dueDay < 1 || dueDay > 31) return null;
  const day = new Date(`${today}T00:00:00Z`);
  if (!Number.isFinite(day.getTime())) return null;
  const inMonth = (offset: number) => {
    const last = new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth() + offset + 1, 0));
    last.setUTCDate(Math.min(last.getUTCDate(), dueDay));
    return last.toISOString().slice(0, 10);
  };
  const current = inMonth(0);
  return current >= today ? current : inMonth(1);
}
