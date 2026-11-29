import type { Holding, MoneySnapshot } from './contract';
import { emptyInvestmentReport, type InvestmentReport } from './investment-report';
import { civilDate, minor } from './value';

const SCALE = 10_000_000_000n;
export function investmentDecimal(value: unknown): bigint {
  const parts = /^(0|[1-9]\d{0,13})(?:\.(\d{1,10}))?$/.exec(String(value));
  if (!parts) throw new Error('Use a non-negative decimal with at most ten decimal places.');
  return BigInt(parts[1]) * SCALE + BigInt((parts[2] ?? '').padEnd(10, '0'));
}
export function decimalText(value: bigint): string {
  return `${value / SCALE}.${(value % SCALE).toString().padStart(10, '0')}`.replace(/\.?0+$/, '');
}
function rounded(numerator: bigint, denominator: bigint): number {
  if (denominator <= 0n || numerator < 0n) throw new Error('Invalid investment amount.');
  const whole = numerator / denominator, remainder = numerator % denominator;
  const result = whole + (remainder * 2n > denominator || (remainder * 2n === denominator && whole % 2n === 1n) ? 1n : 0n);
  return minor(Number(result));
}
export const investmentValue = (units: string, price: string) => rounded(investmentDecimal(units) * investmentDecimal(price) * 100n, SCALE * SCALE);

/** Dated synthetic evidence belongs only to the tab's demo persona. */
export function buildDemoInvestmentReport(snapshot: MoneySnapshot): InvestmentReport {
  const report = emptyInvestmentReport(snapshot.asOf);
  report.complete = snapshot.holdings.length > 0;
  report.coverage.includedHoldings = snapshot.holdings.map(holding => holding.id);
  for (const [index, holding] of snapshot.holdings.entries()) {
    const on = '2025-06-02';
    report.trades.push({ id: `demo-acquisition-${index}`, holdingId: holding.id, on, side: 'buy', units: holding.units,
      price: (holding.costMinor / 100).toFixed(2), grossMinor: holding.costMinor, feeMinor: 0, netMinor: holding.costMinor });
    report.lots.push({ id: `demo-lot-${index}`, holdingId: holding.id, acquiredOn: on, unitsRemaining: holding.units, costMinor: holding.costMinor });
    const start = Date.parse(on), end = Date.parse(holding.asOf.slice(0, 10));
    const points: { on: string; level: number }[] = [];
    for (let step = 0; step <= 36; step++) {
      const date = new Date(start + Math.round((end - start) * step / 36)).toISOString().slice(0, 10);
      const valueMinor = step === 36 ? holding.valueMinor : Math.round(holding.costMinor + (holding.valueMinor - holding.costMinor) * step / 36);
      report.prices.push({ instrumentId: holding.instrumentId, on: date, price: (valueMinor / 100).toFixed(2), source: 'statement' });
      points.push({ on: date, level: 100 * (1 + .09 * (end - start) / (365 * 86_400_000) * step / 36) });
    }
    if (holding.assetClass === 'equity') report.benchmarks.push({ instrumentId: holding.instrumentId, label: 'Synthetic demo index', points });
    if (holding.kind === 'mutual_fund') report.exposures.push({ instrumentId: holding.instrumentId, on: '2026-10-31', stocks: [
      { stockId: 'demo-bank', label: 'Example bank', weight: .3, sector: 'Financials', size: 'Large' },
      { stockId: 'demo-technology', label: 'Example technology company', weight: .25, sector: 'Technology', size: 'Large' },
      { stockId: `demo-other-${index}`, label: 'Other example holdings', weight: .45, sector: 'Other', size: 'Mixed' },
    ] });
  }
  report.coverage.disclosureMonth = report.exposures.length ? '2026-10-31' : null;
  // Explicitly synthetic monthly scenarios make the demo controls useful without fabricating a live history.
  report.history = { assetClasses: ['equity', 'debt', 'gold', 'cash'], rows: Array.from({ length: 72 }, (_, index) => ({
    on: new Date(Date.UTC(2020, index, 1)).toISOString().slice(0, 10),
    returns: [.006 + .035 * Math.sin(index * 2.17), .0045 + .001 * Math.cos(index), .004 + .025 * Math.sin(index * 1.71), .003],
    cpi: .003 + .001 * Math.cos(index * .23),
  })) };
  return report;
}

export function recordDemoInvestmentTrade(report: InvestmentReport, holding: Holding, request: Record<string, unknown>, id: string, now: string) {
  const units = investmentDecimal(request.units), price = investmentDecimal(request.price);
  if (units <= 0n || price <= 0n) throw new Error('Units and price must be positive.');
  const on = civilDate(String(request.tradeOn)), side = request.side;
  if (side !== 'buy' && side !== 'sell') throw new Error('Choose buy or sell.');
  const grossMinor = investmentValue(String(request.units), String(request.price)), feeMinor = minor(request.feeMinor ?? 0);
  if (feeMinor < 0 || grossMinor <= 0) throw new Error('Enter valid trade charges and value.');
  const netMinor = minor(grossMinor + (side === 'buy' ? feeMinor : -feeMinor));
  if (netMinor <= 0) throw new Error('Charges must be lower than sale proceeds.');
  // Existing dates may be imported, but a manual correction cannot silently rewrite later FIFO allocations.
  if (report.trades.some(trade => trade.holdingId === holding.id && trade.on > on)) throw new Error('Import historical trades in date order before recording later trades.');
  let nextUnits = investmentDecimal(holding.units);
  if (side === 'buy') {
    nextUnits += units;
    report.lots.push({ id: crypto.randomUUID(), holdingId: holding.id, acquiredOn: on, unitsRemaining: decimalText(units), costMinor: netMinor });
  } else {
    if (nextUnits < units) throw new Error('The sale exceeds the units held.');
    const allKnownUnits = report.lots.filter(lot => lot.holdingId === holding.id).reduce((total, lot) => total + investmentDecimal(lot.unitsRemaining), 0n);
    if (allKnownUnits !== nextUnits) throw new Error('Reconcile all purchase lots before recording a FIFO sale.');
    const lots = report.lots.filter(lot => lot.holdingId === holding.id && investmentDecimal(lot.unitsRemaining) > 0n && lot.acquiredOn <= on)
      .sort((first, second) => first.acquiredOn.localeCompare(second.acquiredOn) || first.id.localeCompare(second.id));
    if (lots.reduce((total, lot) => total + investmentDecimal(lot.unitsRemaining), 0n) < units) throw new Error('Dated purchase lots are needed before recording this sale.');
    let left = units, allocated = 0n, allocatedProceeds = 0;
    for (const lot of lots) {
      if (!left) break;
      const available = investmentDecimal(lot.unitsRemaining), taken = left < available ? left : available;
      const costMinor = taken === available ? lot.costMinor : rounded(BigInt(lot.costMinor) * taken, available);
      allocated += taken;
      const cumulativeProceeds = allocated === units ? netMinor : rounded(BigInt(netMinor) * allocated, units);
      const proceedsMinor = minor(cumulativeProceeds - allocatedProceeds);
      report.disposals.push({ id: crypto.randomUUID(), holdingId: holding.id, on, acquiredOn: lot.acquiredOn, units: decimalText(taken),
        costMinor, proceedsMinor, gainMinor: minor(proceedsMinor - costMinor) });
      lot.unitsRemaining = decimalText(available - taken); lot.costMinor = minor(lot.costMinor - costMinor);
      allocatedProceeds = cumulativeProceeds; left -= taken;
    }
    nextUnits -= units;
  }
  report.trades.push({ id, holdingId: holding.id, on, side, units: decimalText(units), price: decimalText(price), grossMinor, feeMinor, netMinor });
  holding.units = decimalText(nextUnits);
  holding.costMinor = side === 'buy' ? minor(holding.costMinor + netMinor)
    : minor(report.lots.filter(lot => lot.holdingId === holding.id).reduce((total, lot) => minor(total + lot.costMinor), 0));
  if (on >= holding.asOf.slice(0, 10)) { holding.price = decimalText(price); holding.asOf = `${on}T12:00:00.000Z`; }
  holding.valueMinor = investmentValue(holding.units, holding.price);
  holding.grade = 'reported'; holding.version++;
  report.asOf = now; report.toOn = now.slice(0, 10);
  return { on, netMinor, amountMinor: side === 'buy' ? -netMinor : netMinor };
}

export function readDemoInvestmentReport(report: InvestmentReport, holdings: Holding[], holdingId?: string, fromOn?: string, toOn?: string): InvestmentReport {
  const to = toOn ? civilDate(toOn) : report.toOn, from = fromOn ? civilDate(fromOn) : null;
  if (from && from > to) throw new Error('Investment dates are reversed.');
  const selected = holdings.filter(holding => !holdingId || holding.id === holdingId);
  if (holdingId && !selected.length) throw new Error('Holding not found.');
  const ids = new Set(selected.map(holding => holding.id)), instruments = new Set(selected.map(holding => holding.instrumentId));
  const inRange = (on: string) => (!from || on >= from) && on <= to;
  const trades = report.trades.filter(trade => ids.has(trade.holdingId) && inRange(trade.on));
  const reported = (report.cashFlows ?? []).filter(flow => ids.has(flow.holdingId) && inRange(flow.on));
  const reportedIds = new Set(reported.map(flow => flow.id));
  const cashFlows = [...reported, ...trades.filter(trade => !reportedIds.has(trade.id)).map(trade => ({
    id: trade.id, holdingId: trade.holdingId, on: trade.on, kind: trade.side,
    unitsDelta: `${trade.side === 'sell' ? '-' : ''}${trade.units}`,
    holdingFlowMinor: trade.side === 'buy' ? trade.netMinor : -trade.netMinor,
    portfolioFlowMinor: trade.side === 'buy' ? trade.netMinor : -trade.netMinor, source: 'ledger' as const,
  }))].sort((a, b) => a.on.localeCompare(b.on));
  const complete = !report.coverage.truncated && selected.length > 0 && cashFlows.every(flow => flow.holdingFlowMinor !== null) &&
    selected.every(holding => cashFlows.filter(flow => flow.holdingId === holding.id).reduce((units, flow) =>
      units + (flow.unitsDelta.startsWith('-') ? -investmentDecimal(flow.unitsDelta.slice(1)) : investmentDecimal(flow.unitsDelta)), 0n) === investmentDecimal(holding.units));
  return structuredClone({ ...report, fromOn: from, toOn: to, complete, trades, cashFlows,
    lots: report.lots.filter(lot => ids.has(lot.holdingId) && lot.acquiredOn <= to && investmentDecimal(lot.unitsRemaining) > 0n),
    disposals: report.disposals.filter(disposal => ids.has(disposal.holdingId) && inRange(disposal.on)),
    prices: report.prices.filter(price => instruments.has(price.instrumentId) && inRange(price.on)),
    exposures: report.exposures.filter(exposure => instruments.has(exposure.instrumentId) && exposure.on <= to),
    benchmarks: report.benchmarks.filter(benchmark => instruments.has(benchmark.instrumentId)),
    coverage: { ...report.coverage, includedHoldings: selected.map(holding => holding.id),
      portfolioCashflowsComplete: complete && cashFlows.every(flow => flow.portfolioFlowMinor !== null) },
  });
}
