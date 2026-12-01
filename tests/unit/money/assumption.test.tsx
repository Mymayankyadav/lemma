import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { describe, expect, it } from 'vitest';
import { buildMoneyPersona } from '../../../src/data/money/persona';
import { moneyFact } from '../../../src/data/money/value';
import { MoneyPrivacyProvider } from '../../../src/features/money/components';
import { chartFromSnapshot, forecastReserveRisks } from '../../../src/features/money/forecastPresentation';
import { Overview } from '../../../src/features/money/Overview';

const renderOverview = (snapshot = buildMoneyPersona(), blur = false) => renderToStaticMarkup(
  <MemoryRouter><MoneyPrivacyProvider blur={blur}>
    <Overview snapshot={snapshot} invest supplies proposals={false}/>
  </MoneyPrivacyProvider></MemoryRouter>,
);

describe('Forecast assumptions on Overview', () => {
  it('names a delayed income scenario and states the dated assumption in the exact breakdown', () => {
    const markup = renderOverview();
    expect(markup).toContain('money-forecast-assumption');
    expect(markup).toContain('Counts on Salary arriving by');
    expect(markup).toContain('If income is late, cash');
    expect(markup).toContain('₹2,590 short');
    expect(markup).toContain('href="/money/forecast#forecast-confidence"');
    expect(markup).toContain('<dt>Assumes</dt><dd>Salary by Tue 1 Dec</dd>');
    expect(markup).toContain('Shown rounded as');
  });

  it('leaves the warning out when both projected paths and ranges stay above the reserve', () => {
    const snapshot = buildMoneyPersona();
    snapshot.forecast!.points = snapshot.forecast!.points.map(point => ({
      ...point,
      expected: { p50: point.reserveMinor + 10_000 },
      delayed: { p50: point.reserveMinor + 1_000 },
    }));
    const markup = renderOverview(snapshot);
    expect(markup).not.toContain('money-forecast-assumption');
    expect(markup).not.toContain('<dt>Assumes</dt>');
  });

  it('finds deficits on both paths even when the low point is before the last day', () => {
    const chart = chartFromSnapshot(buildMoneyPersona())!;
    const [first, second, third] = chart.points;
    const cash = chart.reserveMinor + 1_000;
    chart.points = [
      { date: first.date, expected: cash, delayed: cash },
      { date: second.date, expected: cash, range: { lowMinor: cash - 2_000, highMinor: cash + 200 }, delayed: -1_400 },
      { date: third.date, expected: cash, delayed: cash },
    ];
    expect(forecastReserveRisks(chart)).toEqual([
      { path: 'expected', cashMinor: cash - 2_000, rangeOnly: true, date: second.date },
      { path: 'delayed', cashMinor: -1_400, rangeOnly: false, date: second.date },
    ]);
  });

  it('preserves the conservative calculation when no current chart is available', () => {
    const snapshot = buildMoneyPersona();
    snapshot.forecast!.grade = 'stale';
    snapshot.safeToSpend = { ...moneyFact(99, snapshot.asOf, 'estimated'), cashBreakdown: {
      startOn: '2026-11-28', minimumOn: '2026-11-29', startingMinor: 1_720_000,
      incomeMinor: 0, scheduledMinor: 200_000, essentialsMinor: 519_901, uncoveredMinor: 0, minimumMinor: 1_000_099,
    } };
    const markup = renderOverview(snapshot);
    expect(markup).not.toMatch(/money-forecast-assumption|money-cash-svg/);
    expect(markup).toContain('Conservative estimate');
    expect(markup).toMatch(/money-overview-amount[^>]*>.*₹0/);
    expect(markup).toMatch(/money-overview-context[^>]*>.*₹0/);
    expect(markup).toMatch(/money-forecast-breakdown-total.*₹0\.99/);
  });

  it('keeps the warning text available while masking projection values and the exact breakdown', () => {
    const markup = renderOverview(buildMoneyPersona(), true);
    expect(markup).toContain('If income is late, cash');
    expect(markup).toContain('Amount hidden');
    expect(markup).not.toMatch(/₹(?:2,590|3,300|3,340|62,000)|money-cash-(?:svg|bracket|band)/);
  });

  it('rounds the headline and daily guide down while retaining the exact reconciled total', () => {
    const snapshot = buildMoneyPersona();
    const ceiling = 335_099;
    snapshot.safeToSpend = moneyFact(ceiling, snapshot.asOf, 'estimated');
    const forecast = snapshot.forecast!;
    forecast.safeToSpend.find(bound => bound.certainty === 95)!.amountMinor = ceiling;
    forecast.points[0].explanation!.bounds!.find(bound => bound.certainty === 95)!.minimumMinor = ceiling + snapshot.settings.reserveMinor;
    const markup = renderOverview(snapshot);
    expect(markup).toMatch(/money-overview-amount[^>]*>.*₹3,300/);
    expect(markup).toMatch(/money-overview-context[^>]*>.*₹550/);
    expect(markup).toMatch(/money-forecast-breakdown-total.*₹3,350\.99/);
    expect(markup).not.toMatch(/₹3,400|₹560/);
  });
});
