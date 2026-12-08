import { addDays } from '../../../supabase/functions/_shared/money/stats';
import type { Fact, MoneySnapshot } from '../../data/money/contract';
import { withinEnvelope } from '../../data/money/demo-budget';
import { currentForecast, forecastDailyCeiling, forecastDates, forecastDuration } from './forecastPresentation';
import { moneyViewDate } from './format';

function shownFact(fact: Fact | null | undefined) {
  return fact?.grade === 'missing' ? null : fact?.value ?? null;
}

export function moneyOverviewFigures(snapshot: MoneySnapshot) {
  const { startOn, horizonOn } = forecastDates(snapshot);
  const safeToSpendMinor = shownFact(snapshot.safeToSpend);
  const duration = forecastDuration(startOn, horizonOn);
  const forecastReserve = snapshot.safeToSpend?.cashBreakdown ? undefined : currentForecast(snapshot)?.points[0]?.reserveMinor;
  const today = moneyViewDate(snapshot);
  const envelopes = snapshot.envelopes.filter(row => withinEnvelope(row.period, today, today));
  return {
    balanceMinor: shownFact(snapshot.availableNow),
    reserveMinor: forecastReserve ?? snapshot.settings.reserveMinor,
    safeToSpendMinor,
    dailyMinor: safeToSpendMinor != null && duration ? forecastDailyCeiling(safeToSpendMinor, duration) : undefined,
    allowanceMinor: snapshot.envelopes.length ? envelopes.reduce((sum, row) => sum + row.budgetMinor, 0) : undefined,
    horizonOn,
  };
}

export function moneyOverviewNeeds(snapshot: MoneySnapshot) {
  const today = moneyViewDate(snapshot);
  const through = addDays(today, 7);
  const bills = snapshot.obligations.filter(row => row.status === 'scheduled' && row.kind !== 'income' && row.dueOn <= through)
    .sort((a, b) => a.dueOn.localeCompare(b.dueOn));
  const decisions = snapshot.decisions.filter(row => row.status === 'draft' || row.status === 'evaluated')
    .filter(row => !row.outcome && row.expiresAt.slice(0, 10) >= today)
    .sort((a, b) => b.asOf.localeCompare(a.asOf));
  const wishlist = snapshot.wishlist.filter(row => row.status === 'waiting' || row.status === 'ready')
    .sort((a, b) => a.checkOn.localeCompare(b.checkOn));
  const supplies = snapshot.supplies.filter(row => !row.archived &&
    (row.status === 'low' || row.status === 'out' || (row.expiresOn && row.expiresOn <= through)));
  return { bills, decisions, wishlist, supplies };
}
