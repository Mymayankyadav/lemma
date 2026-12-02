import type { CashBreakdown, CashConfidence, CashRange } from '../../../supabase/functions/_shared/money/forecast';
import { dayNumber } from '../../../supabase/functions/_shared/money/stats';
import { activeCardDue } from '../../data/money/card-statements';
import type { ForecastView, MoneySnapshot } from '../../data/money/contract';

export type CashPoint = { date: string; expected?: number; range?: CashRange; delayed?: number; delayedRange?: CashRange };
export type CashEventItem = { id: string; date: string; label: string; amountMinor: number; cardDue?: boolean; estimated?: boolean; dueOn?: string };
export type ReserveDecision = {
  amountMinor: number; minimumMinor: number; date: string; reason: 'timing' | 'reserve'; simpleLimit: boolean;
};
export type CashChart = {
  points: CashPoint[]; reserveMinor: number; openingMinor?: number; certainty: CashConfidence;
  expectedIncome?: { date: string; label: string }; events: CashEventItem[]; decision?: ReserveDecision;
};
type Calculation = { basis: CashBreakdown; reserveMinor: number; decision: ReserveDecision; fallback: boolean };
type ReserveRisk = { path: 'opening' | 'expected' | 'delayed'; date: string; cashMinor: number; rangeOnly: boolean };

export function currentForecast(snapshot: MoneySnapshot) {
  return snapshot.forecast && snapshot.forecast.grade !== 'stale' && snapshot.forecast.grade !== 'missing' ? snapshot.forecast : null;
}

function validBreakdown(basis: CashBreakdown | null | undefined): basis is CashBreakdown {
  if (!basis || !Number.isFinite(dayNumber(basis.startOn)) || !Number.isFinite(dayNumber(basis.minimumOn))) return false;
  const { startingMinor, incomeMinor, scheduledMinor, essentialsMinor, uncoveredMinor, minimumMinor } = basis;
  return [startingMinor, incomeMinor, scheduledMinor, essentialsMinor, uncoveredMinor, minimumMinor].every(Number.isSafeInteger) &&
    BigInt(startingMinor) + BigInt(incomeMinor) - BigInt(scheduledMinor) - BigInt(essentialsMinor) - BigInt(uncoveredMinor) === BigInt(minimumMinor);
}

export function reserveDecision(snapshot: MoneySnapshot, certainty: CashConfidence, amountMinor: number): Calculation | undefined {
  if (snapshot.safeToSpend?.value == null) return;
  const fallback = snapshot.safeToSpend?.cashBreakdown;
  const forecast = fallback ? null : currentForecast(snapshot);
  const explanation = forecast?.points[0]?.explanation;
  const basis = fallback ?? explanation?.baseline;
  const reserveMinor = fallback ? snapshot.settings.reserveMinor : forecast?.points[0]?.reserveMinor;
  if (!validBreakdown(basis) || reserveMinor == null || !Number.isSafeInteger(reserveMinor)) return;
  const bound = explanation?.bounds?.find(row => row.certainty === certainty);
  if (forecast?.engine === 'advanced' && (!bound || !Number.isFinite(dayNumber(bound.minimumOn)) || !Number.isSafeInteger(bound.minimumMinor))) return;
  const simulationControls = bound !== undefined && bound.minimumMinor < basis.minimumMinor;
  const minimumMinor = simulationControls ? bound.minimumMinor : basis.minimumMinor;
  if (Math.max(0, minimumMinor - reserveMinor) !== amountMinor) return;
  return { basis, reserveMinor, fallback: !!fallback, decision: {
    amountMinor, minimumMinor, date: simulationControls ? bound.minimumOn : basis.minimumOn,
    reason: simulationControls && bound.incomeDelayed ? 'timing' : 'reserve',
    simpleLimit: bound !== undefined && !simulationControls && bound.minimumMinor > basis.minimumMinor,
  } };
}

export function forecastDates(snapshot: MoneySnapshot) {
  const fallback = snapshot.safeToSpend?.cashBreakdown;
  if (validBreakdown(fallback)) return { startOn: fallback.startOn, horizonOn: fallback.minimumOn };
  const forecast = currentForecast(snapshot);
  return { startOn: forecast?.points[0]?.date, horizonOn: forecast?.horizonOn };
}

export function forecastDuration(start?: string, end?: string) {
  if (!start || !end) return null;
  const days = dayNumber(end) - dayNumber(start) + 1;
  return Number.isSafeInteger(days) && days >= 1 ? days : null;
}

export function forecastDailyCeiling(amountMinor: number, days: number): number | undefined {
  if (!Number.isSafeInteger(amountMinor) || amountMinor < 0 || !Number.isSafeInteger(days) || days < 1) return;
  return Math.floor(amountMinor / days);
}

/** Warn for each displayed scenario that can cross the reserve, even if cash recovers by the end. */
export function forecastReserveRisks(chart: CashChart | null): ReserveRisk[] {
  if (!chart) return [];
  const risks: ReserveRisk[] = [];
  if (chart.points.length && chart.openingMinor !== undefined && chart.openingMinor < chart.reserveMinor) {
    risks.push({ path: 'opening', date: chart.points[0].date, cashMinor: chart.openingMinor, rangeOnly: false });
  }
  for (const path of ['expected', 'delayed'] as const) {
    const rangeKey = path === 'expected' ? 'range' : 'delayedRange';
    let centerRisk: ReserveRisk | undefined, rangeRisk: ReserveRisk | undefined;
    for (const point of chart.points) {
      const center = point[path], low = point[rangeKey]?.lowMinor;
      if (center !== undefined && center < chart.reserveMinor && (!centerRisk || center < centerRisk.cashMinor)) {
        centerRisk = { path, date: point.date, cashMinor: center, rangeOnly: false };
      }
      if (low !== undefined && low < chart.reserveMinor && (!rangeRisk || low < rangeRisk.cashMinor)) {
        rangeRisk = { path, date: point.date, cashMinor: low, rangeOnly: true };
      }
    }
    const risk = centerRisk ?? rangeRisk;
    if (risk) risks.push(risk);
  }
  return risks;
}

function forecastLabel(snapshot: MoneySnapshot, id: string, kind: string): string {
  const row = snapshot.obligations.find(item => item.id === id);
  const series = id.startsWith('series:') ? snapshot.series.find(item => item.id === id.split(':')[1]) : undefined;
  return row?.label ?? series?.label ?? (kind === 'income' ? 'Expected income' : kind === 'sip' ? 'Scheduled investment' : 'Scheduled bill');
}

function listedEvents(snapshot: MoneySnapshot, forecast: ForecastView, startOn: string): CashEventItem[] {
  const modelEvents = forecast.points[0]?.explanation?.events;
  const planned = modelEvents ? modelEvents.map(event => ({ ...event, label: forecastLabel(snapshot, event.id, event.kind) })) : [];
  // Older forecasts have no sturdy model-to-bill mapping. The exact card due
  // date is separately recorded and card balances are already in available cash.
  const cardAccounts = snapshot.accounts.filter(account => !account.archived && account.kind === 'credit_card');
  const cards = cardAccounts.flatMap(account => activeCardDue(snapshot.obligations, account.id, startOn) ?? []);
  const unlinked = snapshot.obligations.filter(row => !row.accountId && row.kind === 'card_due' && row.status === 'scheduled');
  const cardDues = [...cards, ...unlinked].filter(row => row.dueOn >= startOn && row.dueOn <= forecast.horizonOn)
    .map(row => ({ id: row.id, date: row.dueOn, label: row.label, amountMinor: -Math.abs(row.amountMinor), cardDue: true }));
  return [...planned, ...cardDues].sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id));
}

export function chartFromSnapshot(snapshot: MoneySnapshot, certainty = snapshot.settings.certainty): CashChart | null {
  const forecast = currentForecast(snapshot);
  if (!forecast?.points.length || snapshot.safeToSpend?.cashBreakdown) return null;
  const explanation = forecast.points[0].explanation;
  const points = forecast.points.filter(point => point.date <= forecast.horizonOn).map(point => ({
    date: point.date, expected: point.expected?.p50 ?? (point.delayed ? undefined : point.p50),
    range: point.expected?.ranges?.[certainty], delayed: point.delayed?.p50, delayedRange: point.delayed?.ranges?.[certainty],
  }));
  if (!points.length) return null;
  const amountMinor = forecast.safeToSpend.find(bound => bound.certainty === certainty)?.amountMinor;
  const matchesHeadline = certainty !== snapshot.settings.certainty || snapshot.safeToSpend?.value === amountMinor;
  const decision = matchesHeadline && amountMinor != null ? reserveDecision(snapshot, certainty, amountMinor)?.decision : undefined;
  return { points, reserveMinor: forecast.points[0].reserveMinor,
    openingMinor: validBreakdown(explanation?.baseline) ? explanation.baseline.startingMinor : undefined,
    expectedIncome: explanation?.income ? { date: explanation.income.date, label: forecastLabel(snapshot, explanation.income.id, 'income') } : undefined,
    certainty, decision, events: listedEvents(snapshot, forecast, points[0].date) };
}

export function forecastCommitments(snapshot: MoneySnapshot) {
  const { startOn, horizonOn } = forecastDates(snapshot);
  if (!horizonOn) return null;
  const forecast = currentForecast(snapshot);
  const planned = forecast?.points[0]?.explanation?.events?.filter(event => event.kind !== 'income');
  if (planned && !snapshot.safeToSpend?.cashBreakdown) {
    const amount = planned.reduce((total, event) => total - event.amountMinor, 0);
    if (!Number.isSafeInteger(amount)) return null;
    const next = [...planned].sort((a, b) => a.date.localeCompare(b.date))[0];
    return { amount, count: planned.length, next: next && { label: forecastLabel(snapshot, next.id, next.kind), date: next.date } };
  }
  const amount = snapshot.safeToSpend?.cashBreakdown?.scheduledMinor ?? snapshot.committed?.value;
  if (amount == null || !Number.isSafeInteger(amount)) return null;
  const listed = snapshot.obligations.filter(row => row.status === 'scheduled' && (row.kind === 'bill' || row.kind === 'sip') && row.dueOn <= horizonOn);
  const exact = listed.reduce((total, item) => total + item.amountMinor, 0) === amount;
  const next = exact ? [...listed].sort((a, b) => a.dueOn.localeCompare(b.dueOn))[0] : undefined;
  return { amount, count: exact ? listed.length : undefined, next: next && { label: next.label, date: startOn && next.dueOn < startOn ? startOn : next.dueOn } };
}
