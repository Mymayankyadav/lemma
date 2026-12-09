import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { buildMoneyPersona, moneyId } from '../../../src/data/money/persona';
import { moneyFact } from '../../../src/data/money/value';
import { AnswerOverview } from '../../../src/features/money/AnswerOverview';
import { MoneyPrivacyProvider } from '../../../src/features/money/components';
import { chartFromSnapshot, reserveDecision } from '../../../src/features/money/forecastPresentation';
import { moneyDate, moneyText } from '../../../src/features/money/format';
import { moneyOverviewFigures } from '../../../src/features/money/overviewPresentation';

function renderAnswer(client: QueryClient, snapshot = buildMoneyPersona(), hidden = false): ReactNode {
  return <QueryClientProvider client={client}><MemoryRouter>
    <MoneyPrivacyProvider blur={hidden}>
      <AnswerOverview snapshot={snapshot} invest supplies proposals reviewCount={2}/>
    </MoneyPrivacyProvider>
  </MemoryRouter></QueryClientProvider>;
}

describe('OS-L53 answer-first Money overview', () => {
  it('uses the existing forecast, balance and budget allowance at every saved confidence', () => {
    for (const certainty of [90, 95, 99] as const) {
      const snapshot = buildMoneyPersona();
      snapshot.settings.certainty = certainty;
      const amount = snapshot.forecast!.safeToSpend.find(bound => bound.certainty === certainty)!.amountMinor;
      const forecast = chartFromSnapshot(snapshot)!;
      snapshot.safeToSpend = moneyFact(amount, snapshot.asOf, 'estimated');

      const strip = moneyOverviewFigures(snapshot);
      expect(strip.balanceMinor).toBe(snapshot.availableNow.value);
      expect(strip.reserveMinor).toBe(forecast.reserveMinor);
      expect(strip.safeToSpendMinor).toBe(reserveDecision(snapshot, certainty, amount)?.decision.amountMinor);
      expect(strip.safeToSpendMinor).toBe(amount);
      expect(strip.allowanceMinor).toBe(snapshot.envelopes.reduce((sum, row) => sum + row.budgetMinor, 0));
      expect(strip.horizonOn).toBe(forecast.points.at(-1)!.date);

      snapshot.envelopes = [];
      expect(moneyOverviewFigures(snapshot).allowanceMinor).toBeUndefined();
    }
  });

  it('renders live category envelope allowance without the demo-only paced cash field', () => {
    const snapshot = buildMoneyPersona();
    snapshot.mode = 'live';
    delete snapshot.todayAllowance;
    snapshot.envelopes = [{...snapshot.envelopes[0], period: 'month', budgetMinor: 235000, spentMinor: 89000},
      {...snapshot.envelopes[0], id: 'another', period: '2026-10', budgetMinor: 999000, spentMinor: 0}];
    const strip = moneyOverviewFigures(snapshot);
    expect(strip.allowanceMinor).toBe(235000);
    expect(strip.safeToSpendMinor).toBe(snapshot.safeToSpend!.value);
    const page = new DOMParser().parseFromString(renderToStaticMarkup(renderAnswer(new QueryClient(), snapshot)), 'text/html');
    const allowance = [...page.querySelectorAll('dt')].find(row => row.textContent === 'Allowance')!.parentElement!;
    expect(allowance.textContent).toContain('₹2,350');
    expect(allowance.textContent).toContain('Budgeted');
    expect(allowance.textContent).not.toContain('Today');
  });

  it('keeps the conservative figure and upcoming items when there is no current chart', () => {
    const snapshot = buildMoneyPersona();
    snapshot.forecast!.grade = 'stale';
    snapshot.safeToSpend = { ...moneyFact(230_000, snapshot.asOf, 'estimated'), cashBreakdown: {
      startOn: '2026-11-28', minimumOn: '2026-11-30', startingMinor: 1_720_000,
      scheduledMinor: 300_000, essentialsMinor: 190_000, incomeMinor: 0, uncoveredMinor: 0, minimumMinor: 1_230_000,
    } };
    const chart = chartFromSnapshot(snapshot);
    const decision = reserveDecision(snapshot, snapshot.settings.certainty, 230_000)!;
    expect(chart).toBeNull();
    expect(moneyOverviewFigures(snapshot)).toMatchObject({
      safeToSpendMinor: decision.decision.amountMinor, reserveMinor: decision.reserveMinor,
    });

    const markup = renderToStaticMarkup(renderAnswer(new QueryClient(), snapshot));
    expect(markup).toContain('No current cash forecast');
    expect(markup).toContain('₹2,300');
    expect(markup).toContain('Needs you');
    expect(markup).toContain('To review');
    expect(markup).not.toContain('money-cash-svg');
  });

  it('shows upcoming recurring bills without a recorded obligation and omits paid occurrences', () => {
    const snapshot = buildMoneyPersona();
    const seriesId = moneyId(1810);
    snapshot.obligations = [];
    snapshot.series = [{ id: seriesId, version: 1, label: 'Mobile plan', kind: 'expense', amountMinor: 15_000,
      cadence: 'monthly', nextOn: '2026-11-29', status: 'active', accountId: null }];

    const needs = () => new DOMParser().parseFromString(renderToStaticMarkup(renderAnswer(new QueryClient(), snapshot)), 'text/html')
      .querySelector('[aria-label="Needs you"]')!.textContent;
    expect(needs()).toContain('Mobile plan');

    snapshot.obligations = [{ id: moneyId(1811), version: 2, label: 'Mobile plan', dueOn: '2026-11-29', amountMinor: 15_000,
      accountId: null, kind: 'bill', status: 'paid', autopay: false, seriesId, grade: 'reported' }];
    expect(needs()).not.toContain('Mobile plan');
  });

  it('masks all four figures and keeps private chart data out of the rendered page', () => {
    const snapshot = buildMoneyPersona();
    const markup = renderToStaticMarkup(renderAnswer(new QueryClient(), snapshot, true));
    const page = new DOMParser().parseFromString(markup, 'text/html');
    const strip = page.querySelector('.money-answer-strip')!;
    expect([...strip.querySelectorAll('dt')].map(node => node.textContent)).toEqual(['Balance', 'Reserve', 'Safe to spend', 'Allowance']);
    expect(strip.querySelectorAll('.money-mask')).toHaveLength(4);
    expect(page.querySelector('.money-cash-svg')).toBeNull();
    expect(page.querySelector('.money-cash-day-target')).toBeNull();
    expect(markup).not.toMatch(/₹(?:17,200|10,000|3,340|3,300|62,000|1,240)/);
  });

  it('opens the original forecast values for a date and shades the days below the reserve', async () => {
    const snapshot = buildMoneyPersona();
    const chart = chartFromSnapshot(snapshot)!;
    const last = chart.points.at(-1)!;
    const client = new QueryClient();
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    try {
      await act(async () => root.render(renderAnswer(client, snapshot)));
      const targets = [...host.querySelectorAll<HTMLButtonElement>('.money-cash-day-target')];
      expect(targets).toHaveLength(chart.points.length);
      expect(host.querySelector(`[data-below-reserve="${last.date}"]`)).not.toBeNull();
      expect(host.querySelector('clipPath')).not.toBeNull();
      await act(async () => targets[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true })));
      expect(document.activeElement).toBe(targets.at(-1));
      await act(async () => targets.at(-1)!.click());
      const sheet = host.querySelector('dialog');
      expect(sheet?.textContent).toContain(`Cash on ${moneyDate(last.date)}`);
      expect(sheet?.textContent).toContain(moneyText(last.expected, { detail: last.expected! % 100 !== 0 }));
      expect(sheet?.textContent).toContain(moneyText(last.delayed, { detail: last.delayed! % 100 !== 0 }));
      expect(sheet?.textContent).toContain('Below reserve');
    } finally {
      await act(async () => root.unmount());
      host.remove();
      client.clear();
      vi.unstubAllGlobals();
    }
  });
});
