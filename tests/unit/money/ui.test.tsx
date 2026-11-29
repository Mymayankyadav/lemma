import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { describe, expect, it } from 'vitest';
import { buildMoneyPersona } from '../../../src/data/money/persona';
import { emptyInvestmentReport } from '../../../src/data/money/investment-report';
import { moneyFact, todayCardFromSnapshot } from '../../../src/data/money/value';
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
    expect(markup).toContain('Estimated');
    expect(markup).not.toMatch(/3,340|17,200|1,240|62,000|334000|money-fan-(?:inner|outer|median)/);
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
