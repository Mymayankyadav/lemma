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
  const forecast = currentForecast(snapshot);
  const forecastReserve = snapshot.safeToSpend?.cashBreakdown ? undefined : forecast?.points[0]?.reserveMinor;
  const savedCertainty = !snapshot.safeToSpend?.cashBreakdown && safeToSpendMinor != null && forecast?.engine === 'advanced' &&
    forecast.safeToSpend.some(bound => bound.certainty === snapshot.settings.certainty && bound.amountMinor === safeToSpendMinor)
    ? snapshot.settings.certainty : undefined;
  const today = moneyViewDate(snapshot);
  const envelopes = snapshot.envelopes.filter(row => withinEnvelope(row.period, today, today));
  return {
    balanceMinor: shownFact(snapshot.availableNow),
    reserveMinor: forecastReserve ?? snapshot.settings.reserveMinor,
    safeToSpendMinor,
    savedCertainty,
    dailyMinor: safeToSpendMinor != null && duration ? forecastDailyCeiling(safeToSpendMinor, duration) : undefined,
    allowanceMinor: snapshot.envelopes.length ? envelopes.reduce((sum, row) => sum + row.budgetMinor, 0) : undefined,
    horizonOn,
  };
}

export function moneyOverviewNeeds(snapshot: MoneySnapshot) {
  const today = moneyViewDate(snapshot);
  const through = addDays(today, 7);
  const decisions = snapshot.decisions.filter(row => row.status === 'draft' || row.status === 'evaluated')
    .filter(row => !row.outcome && row.expiresAt.slice(0, 10) >= today)
    .sort((a, b) => b.asOf.localeCompare(a.asOf));
  const wishlist = snapshot.wishlist.filter(row => row.status === 'waiting' || row.status === 'ready')
    .sort((a, b) => a.checkOn.localeCompare(b.checkOn));
  const supplies = snapshot.supplies.filter(row => !row.archived &&
    (row.status === 'low' || row.status === 'out' || (row.expiresOn && row.expiresOn <= through)));
  return { decisions, wishlist, supplies };
}
