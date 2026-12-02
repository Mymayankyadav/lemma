import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, useNavigate } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { buildMoneyPersona } from '../../../src/data/money/persona';
import { emptyInvestmentReport } from '../../../src/data/money/investment-report';
import { makeMoneyCommand, moneyFact, todayCardFromSnapshot } from '../../../src/data/money/value';
import { canQueueMoneyCommand } from '../../../src/data/money/outbox';
import MoneyPage from '../../../src/features/money/Page';
import { FanChart } from '../../../src/features/money/FanChart';
import { MoneyTodayCard } from '../../../src/features/money/MoneyTodayCard';
import { chartFromSnapshot } from '../../../src/features/money/Overview';
import { MoneyFigure, MoneyPrivacyProvider, factText } from '../../../src/features/money/components';
import { hiddenAmount, maskMoney, moneyText } from '../../../src/features/money/format';
import { capitalGainsCsv, holdingPerformance, taxEstimate } from '../../../src/features/money/investmentReport';

describe('Money figure presentation', () => {
  it('formats exact paise and international digit groups for Indian rupees', () => {
    expect(moneyText(-2_148_000, { detail: true })).toBe('−₹21,480.00');
    expect(moneyText(99_938_000)).toBe('₹9,99,380');
    expect(moneyText(101_658_000, { compact: true })).toBe('₹10.17 L');
    expect(moneyText(6_200_000, { signed: true })).toBe('+₹62,000');
    expect(moneyText(Number.MAX_SAFE_INTEGER, { detail: true })).toBe('₹9,00,71,99,25,47,409.91');
    expect(maskMoney('Rs.450, ₹1,100–1,600, or +₹6.78 L')).toBe(`${hiddenAmount}, ${hiddenAmount}, or ${hiddenAmount}`);
    expect(factText(moneyFact(0, '2026-11-28', 'missing'), false)).toBe('—');
  });

  it('keeps financial amounts and chart coordinates out of the masked DOM', () => {
    const snapshot = buildMoneyPersona();
    const chart = chartFromSnapshot(snapshot)!;
    const markup = renderToStaticMarkup(<MemoryRouter><MoneyPrivacyProvider>
      <MoneyFigure hero label="Safe to spend ₹3,340" fact={snapshot.safeToSpend!}/>
      <FanChart chart={chart}/>
    </MoneyPrivacyProvider><MoneyTodayCard card={todayCardFromSnapshot(snapshot)}/></MemoryRouter>);
    expect(markup).toContain('Amount hidden. Double-tap to show');
    expect(markup).toContain('Estimate');
    expect(markup).not.toMatch(/3,340|17,200|1,240|62,000|334000|money-cash-(?:svg|band|line)/);
  });
});

it('derives returns only when priced holdings reconcile to a complete dated cash-flow history', () => {
  const holding = { ...buildMoneyPersona().holdings[0], units: '10', valueMinor: 1_200_000, costMinor: 1_000_000, asOf: '2026-11-28T00:00:00Z' };
  const report = emptyInvestmentReport(holding.asOf);
  report.trades = [{ id: 'starting-trade', holdingId: holding.id, on: '2025-11-28', side: 'buy', units: '10', price: '1000',
    grossMinor: 1_000_000, feeMinor: 0, netMinor: 1_000_000 }];
  expect(holdingPerformance(report, holding)).toBeNull();
  report.complete = true;
  expect(holdingPerformance(report, { ...holding, units: '11' })).toBeNull();
  expect(holdingPerformance(report, holding)?.value).toBeCloseTo(.20);
});

it('uses recorded FIFO basis for the tax-year exemption and escapes formulas in CSV labels', () => {
  const holding = { ...buildMoneyPersona().holdings[0], label: '=1+1' };
  const report = emptyInvestmentReport('2026-11-28');
  report.complete = true;
  report.disposals = [{ id: 'sale', holdingId: holding.id, on: '2026-10-01', acquiredOn: '2024-10-01', units: '1',
    costMinor: 100_000, proceedsMinor: 4_400_000, gainMinor: 4_300_000, taxClass: 'equity_stt' }];
  expect(taxEstimate(report, {}, {})?.remainingEquityExemptionMinor).toBe(8_200_000);
  expect(capitalGainsCsv(report.disposals, [holding])).toContain('"\'=1+1"');
});

it('remasks amounts when returning to the same Money history entry', async () => {
  const previous = window.location.href;
  const previousDemo = sessionStorage.getItem('lemma.demo');
  window.history.replaceState(null, '', '/?demo=1&flags=money,moneySupplies,moneyInvest');
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const query = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  query.setQueryData(['money', 'demo:default', 'snapshot'], buildMoneyPersona());
  function Shell() {
    const navigate = useNavigate();
    return <><button type="button" id="test-back" onClick={() => void navigate(-1)}>Back</button><MoneyPage/></>;
  }
  try {
    await act(async () => root.render(<QueryClientProvider client={query}><MemoryRouter initialEntries={['/money']}><Shell/></MemoryRouter></QueryClientProvider>));
    expect(Array.from(host.querySelectorAll('nav[aria-label="Money"] a'), link => link.textContent)).toEqual(['Overview', 'Spend', 'Invest', 'Decisions']);
    expect(host.textContent).not.toMatch(/₹3,340|₹3,300/);
    await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Show amounts"]')!.click());
    expect(host.querySelector('.money-overview-amount')?.textContent).toContain('₹3,300');
    const bridge = host.querySelector<HTMLDetailsElement>('.money-forecast-breakdown')!;
    expect(bridge.open).toBe(false);
    await act(async () => bridge.querySelector('summary')!.click());
    expect(bridge.querySelector('.money-forecast-breakdown-total')?.textContent).toContain('₹3,340');
    await act(async () => host.querySelector<HTMLAnchorElement>('.money-overview-metric[href="/money/accounts"]')!.click());
    expect(host.querySelector('[data-view="accounts"]')).not.toBeNull();
    await act(async () => host.querySelector<HTMLButtonElement>('#test-back')!.click());
    expect(host.querySelector('[data-view="overview"]')).not.toBeNull();
    expect(host.textContent).not.toMatch(/₹3,340|₹3,300/);
  } finally {
    await act(async () => root.unmount());
    host.remove();
    query.clear();
    window.history.replaceState(null, '', previous);
    if (previousDemo === null) sessionStorage.removeItem('lemma.demo');
    else sessionStorage.setItem('lemma.demo', previousDemo);
    vi.unstubAllGlobals();
  }
});

it('enqueues only an exact, explicit manual ledger observation', () => {
  const accountId = 'e0300000-0000-0000-0000-000000000001';
  const operation = makeMoneyCommand('money_entries', 'create_manual', { accountId, valueOn: '2026-11-28', amountMinor: -101, currency: 'INR' });
  expect(canQueueMoneyCommand(operation)).toBe(true);
  expect(canQueueMoneyCommand({ ...operation, operation: 'create_transfer' })).toBe(false);
  expect(canQueueMoneyCommand({ ...operation, resource: 'money_executions' })).toBe(false);
  expect(canQueueMoneyCommand({ ...operation, expectedVersion: 5 })).toBe(false);
  expect(canQueueMoneyCommand({ ...operation, patch: { ...operation.patch, grade: 'confirmed' } })).toBe(false);
  expect(canQueueMoneyCommand({ ...operation, patch: { ...operation.patch, amountMinor: 1.005 } })).toBe(false);
});
