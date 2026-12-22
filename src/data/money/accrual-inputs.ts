import type { EvidenceGrade } from './contract';
import { civilDate, minor } from './value';

export interface MoneyAccrualAccount {
  id: string; kind: string; balanceMinor: number | null; asOf: string; openingMinor: number; openedOn: string | null;
  grade: EvidenceGrade; movementsComplete: boolean;
  movements: { on: string; amountMinor: number }[];
  posted: { on: string; amountMinor: number; source: string }[];
  /** Every interest credit while movementsComplete. The list above stops at 100. */
  credits?: { on: string; amountMinor: number }[];
  terms: { id: string; version: number; annualRate: number; compounding: 'simple' | 'annual' | 'quarterly' | 'monthly';
    dayCount: 'actual_365' | 'actual_366' | 'actual_actual'; startedOn: string; maturityOn: string; principalMinor: number } | null;
  epfPassbook: { asOfOn: string; grade: EvidenceGrade; months: { month: string; employeeClosingMinor: number; employerClosingMinor: number; epsMinor?: number }[] } | null;
}

export interface MoneyAccrualInputs {
  asOfOn: string; fromOn: string;
  rates: { kind: 'ppf' | 'epf'; on: string; rate: number; source: string; provider: string }[];
  accounts: MoneyAccrualAccount[];
}

export interface MoneyEssentialsSummary {
  asOfOn: string; months: { month: string; amountMinor: number; entryCount: number }[];
  medianMinor: number | null; grade: 'derived' | 'reported' | 'missing';
}

export const emptyMoneyAccrualInputs = (asOfOn: string): MoneyAccrualInputs => ({ asOfOn, fromOn: asOfOn, rates: [], accounts: [] });
export const emptyMoneyEssentialsSummary = (asOfOn: string): MoneyEssentialsSummary => ({ asOfOn, months: [], medianMinor: null, grade: 'missing' });

type Row = Record<string, unknown>;
const object = (value: unknown): Row => value && typeof value === 'object' && !Array.isArray(value) ? value as Row : {};
const rows = (value: unknown) => Array.isArray(value) ? value.map(object) : [];
const grade = (value: unknown): EvidenceGrade => {
  const grades: EvidenceGrade[] = ['confirmed', 'derived', 'alert', 'reported', 'estimated', 'stale', 'missing'];
  return grades.find(item => item === value) ?? 'missing';
};
const rate = (value: unknown) => {
  const result = value == null || value === '' ? NaN : Number(value);
  if (!Number.isFinite(result) || result < 0 || result > 1) throw new Error('Invalid annual rate');
  return result;
};
const month = (value: unknown) => civilDate(`${String(value).slice(0, 7)}-01`).slice(0, 7);

function accrualAccount(value: Row): MoneyAccrualAccount {
  const terms = object(value.terms), epf = object(value.epfPassbook);
  const compounding = ['simple', 'annual', 'quarterly', 'monthly'] as const;
  const dayCounts = ['actual_365', 'actual_366', 'actual_actual'] as const;
  return {
    id: String(value.id), kind: String(value.kind), balanceMinor: value.balanceMinor == null ? null : minor(value.balanceMinor),
    asOf: String(value.asOf ?? ''), openingMinor: minor(value.openingMinor), openedOn: value.openedOn ? civilDate(String(value.openedOn)) : null,
    grade: grade(value.grade), movementsComplete: value.movementsComplete === true,
    movements: rows(value.movements).map(row => ({ on: civilDate(String(row.on)), amountMinor: minor(row.amountMinor) })),
    posted: rows(value.posted).map(row => ({ on: civilDate(String(row.on)), amountMinor: minor(row.amountMinor), source: String(row.source ?? 'Recorded interest') })),
    credits: Array.isArray(value.credits) ? rows(value.credits).map(row => ({ on: civilDate(String(row.on)), amountMinor: minor(row.amountMinor) })) : undefined,
    terms: terms.id ? {
      id: String(terms.id), version: Number(terms.version), annualRate: rate(terms.annualRate), principalMinor: minor(terms.principalMinor),
      compounding: compounding.find(item => item === terms.compounding) ?? 'simple',
      dayCount: dayCounts.find(item => item === terms.dayCount) ?? 'actual_365',
      startedOn: civilDate(String(terms.startedOn)), maturityOn: civilDate(String(terms.maturityOn)),
    } : null,
    epfPassbook: epf.asOfOn ? { asOfOn: civilDate(String(epf.asOfOn)), grade: grade(epf.grade),
      months: rows(epf.months).map(row => ({ month: month(row.month), employeeClosingMinor: minor(row.employeeClosingMinor),
        employerClosingMinor: minor(row.employerClosingMinor), epsMinor: row.epsMinor === undefined ? undefined : minor(row.epsMinor) })) } : null,
  };
}

export function normalizeMoneyAccrualInputs(value: unknown): MoneyAccrualInputs {
  const row = object(value);
  return {
    asOfOn: civilDate(String(row.asOfOn)), fromOn: civilDate(String(row.fromOn)),
    rates: rows(row.rates).flatMap(item => {
      if ((item.kind !== 'ppf' && item.kind !== 'epf') || typeof item.source !== 'string' || typeof item.provider !== 'string') return [];
      try {
        const url = new URL(item.source);
        if (url.protocol !== 'https:' || !['rbi.org.in', 'indiapost.gov.in', 'epfindia.gov.in'].some(host => url.hostname === host || url.hostname.endsWith('.' + host))) return [];
        return [{ kind: item.kind, on: civilDate(String(item.on)), rate: rate(item.rate), source: url.href, provider: item.provider }];
      } catch { return []; }
    }),
    accounts: rows(row.accounts).flatMap(value => { try { return [accrualAccount(value)]; } catch { return []; } }),
  };
}

export function normalizeMoneyEssentialsSummary(value: unknown): MoneyEssentialsSummary {
  const row = object(value), asOfOn = civilDate(String(row.asOfOn));
  const months = rows(row.months).map(item => ({
    month: month(item.month), amountMinor: minor(item.amountMinor), entryCount: Number(item.entryCount),
  })).filter(item => item.month < asOfOn.slice(0, 7) && item.amountMinor >= 0 && Number.isSafeInteger(item.entryCount) && item.entryCount > 0);
  const medianMinor = row.medianMinor == null ? null : minor(row.medianMinor);
  if (medianMinor == null || medianMinor < 0 || months.length === 0 || (row.grade !== 'derived' && row.grade !== 'reported')) return emptyMoneyEssentialsSummary(asOfOn);
  return { asOfOn, months, medianMinor, grade: row.grade };
}
