import { displayInvestmentReturn, indexEquivalent, timeWeightedReturn, type PortfolioPoint } from '../../../supabase/functions/_shared/money/performance';
import { drawdown, ewmaVolatility, expectedShortfall, lookThrough, riskContributions, shrinkageCovariance, stressReplay } from '../../../supabase/functions/_shared/money/risk';
import { disposeFifo, estimateCapitalTax } from '../../../supabase/functions/_shared/money/rebalance';
import { goalAllocationPolicy, projectGoal } from '../../../supabase/functions/_shared/money/goals';
import type { Holding, InvestmentGoal, MoneySnapshot } from '../../data/money/contract';
import type { InvestmentCashFlow, InvestmentDisposal, InvestmentPrice, InvestmentReport, TaxClass } from '../../data/money/investment-report';

const sources: Record<InvestmentPrice['source'], number> = { amfi: 4, exchange: 4, index: 4, broker: 3, statement: 2 };
const safeSum = (values: readonly number[]): number | null => {
  if (values.some(value => !Number.isSafeInteger(value))) return null;
  const result = values.reduce((sum, value) => sum + BigInt(value), 0n);
  return Number.isSafeInteger(Number(result)) ? Number(result) : null;
};
const markedDate = (holding: Holding) => holding.asOf.slice(0, 10);
const validDate = (date: string) => /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(Date.parse(date)) && new Date(date).toISOString().slice(0, 10) === date;
const days = (from: string, to: string) => (Date.parse(to) - Date.parse(from)) / 86_400_000;

function scaledUnits(value: string): bigint | null {
  const parts = /^(\d{1,28})(?:\.(\d{1,10}))?$/.exec(value);
  return parts ? BigInt(parts[1]) * 10_000_000_000n + BigInt((parts[2] ?? '').padEnd(10, '0')) : null;
}

export function pricesFor(report: InvestmentReport, holding: Holding) {
  const best = new Map<string, InvestmentPrice>();
  for (const price of report.prices.filter(row => row.instrumentId === holding.instrumentId && row.on <= report.toOn && validDate(row.on) && Number(row.price) > 0 && Number.isFinite(Number(row.price)))) {
    const current = best.get(price.on);
    if (!current || sources[price.source] > sources[current.source]) best.set(price.on, price);
  }
  return [...best.values()].sort((first, second) => first.on.localeCompare(second.on));
}

type DatedFlow = { on: string; amountMinor: number; unitsDelta: bigint };
function resolveCashFlow(flow: InvestmentCashFlow, value: number | null): DatedFlow | null {
  const delta = scaledUnits(flow.unitsDelta.startsWith('-') ? flow.unitsDelta.slice(1) : flow.unitsDelta);
  return delta === null || value === null || !Number.isSafeInteger(value) ? null :
    { on: flow.on, amountMinor: value, unitsDelta: flow.unitsDelta.startsWith('-') ? -delta : delta };
}

function flowsFor(report: InvestmentReport, holding: Holding) {
  if (!report.complete || report.coverage.truncated || (report.coverage.includedHoldings.length && !report.coverage.includedHoldings.includes(holding.id))) return null;
  const end = markedDate(holding);
  if (!validDate(end) || !validDate(report.toOn) || end > report.toOn) return null;
  const supplied = report.cashFlows?.filter(flow => flow.holdingId === holding.id);
  const input = supplied?.length ? supplied.map(flow => resolveCashFlow(flow, flow.holdingFlowMinor)) :
    report.trades.filter(trade => trade.holdingId === holding.id).map(trade => {
      const amount = scaledUnits(trade.units);
      if (amount === null || amount <= 0n || !Number.isSafeInteger(trade.netMinor) || trade.netMinor <= 0) return null;
      return { on: trade.on, amountMinor: trade.side === 'buy' ? trade.netMinor : -trade.netMinor, unitsDelta: trade.side === 'buy' ? amount : -amount };
    });
  if (!input.length || !input.every((flow): flow is DatedFlow => !!flow && flow.on <= end && validDate(flow.on))) return null;
  const events = input.sort((a, b) => a.on.localeCompare(b.on));
  const expected = scaledUnits(holding.units);
  if (expected === null) return null;
  let units = 0n;
  for (const [index, flow] of events.entries()) {
    units += flow.unitsDelta;
    if (events[index + 1]?.on !== flow.on && units < 0n) return null;
  }
  if (units !== expected || !events.some(flow => flow.amountMinor > 0)) return null;
  return { events, sourced: !!supplied?.length };
}

function getMarks(prices: InvestmentPrice[], flows: DatedFlow[]): PortfolioPoint[] | undefined {
  const quotes = new Set(prices.map(price => price.on));
  if (prices.length < 2 || flows.some(flow => !quotes.has(flow.on))) return undefined;
  let units = 0n, position = 0;
  const marks: PortfolioPoint[] = [];
  for (const quote of prices.filter(price => price.on >= flows[0].on)) {
    let contributionMinor = 0;
    while (position < flows.length && flows[position].on <= quote.on) {
      const flow = flows[position++];
      units += flow.unitsDelta; contributionMinor += flow.amountMinor;
    }
    const valueMinor = Math.round(Math.max(0, Number(units) / 1e10) * Number(quote.price) * 100);
    if (!Number.isSafeInteger(valueMinor) || !Number.isSafeInteger(contributionMinor)) return undefined;
    marks.push({ on: quote.on, valueMinor, contributionMinor });
  }
  return marks.length >= 2 ? marks : undefined;
}

export function holdingPerformance(report: InvestmentReport, holding: Holding) {
  const data = flowsFor(report, holding);
  const endOn = markedDate(holding);
  if (!data) return null;
  const { events: flows, sourced } = data, startOn = flows[0].on;
  if (days(startOn, endOn) <= 0 || holding.grade === 'missing' || (!sourced && holding.costKnown === false) || safeSum([holding.valueMinor, ...flows.map(row => Math.abs(row.amountMinor))]) === null) return null;
  const prices = pricesFor(report, holding).filter(quote => quote.on <= endOn);
  const marks = prices.at(-1)?.on === endOn ? getMarks(prices, flows) : undefined;
  const returns = displayInvestmentReturn({ flows, startOn, endOn, startMinor: 0, endMinor: holding.valueMinor, marks });
  const benchmark = report.benchmarks.find(row => row.instrumentId === holding.instrumentId);
  const comparison = benchmark && returns.annualised ? indexEquivalent(flows.map(row => ({ on: row.on, amountMinor: -row.amountMinor })),
    { on: endOn, amountMinor: holding.valueMinor }, benchmark.points) : null;
  const timeWeighted = marks ? timeWeightedReturn(marks) : null;
  return { ...returns, startOn, endOn, years: days(startOn, endOn) / 365, timeWeighted, benchmark: benchmark?.label, comparison };
}

export function portfolioPerformance(report: InvestmentReport, holdings: Holding[]) {
  const active = holdings.filter(item => item.valueMinor > 0 || report.trades.some(trade => trade.holdingId === item.id) || report.cashFlows?.some(flow => flow.holdingId === item.id));
  if (!active.length || active.some(holding => holding.grade === 'missing')) return null;
  const groups = active.map(holding => flowsFor(report, holding));
  if (groups.some(group => group == null)) return null;
  const endOn = markedDate(active[0]);
  if (active.some(holding => markedDate(holding) !== endOn)) return null;
  let flows: DatedFlow[];
  if (report.cashFlows?.length) {
    if (!report.coverage.portfolioCashflowsComplete || report.cashFlows.some(flow => !active.some(holding => holding.id === flow.holdingId))) return null;
    const events = report.cashFlows.map(flow => resolveCashFlow(flow, flow.portfolioFlowMinor));
    if (!events.every((flow): flow is DatedFlow => !!flow && validDate(flow.on) && flow.on <= endOn)) return null;
    flows = events;
  } else flows = groups.flatMap(group => group?.events ?? []);
  flows.sort((a, b) => a.on.localeCompare(b.on));
  const endMinor = safeSum(active.map(row => row.valueMinor)), contributions = safeSum(flows.map(row => Math.abs(row.amountMinor)));
  if (!flows.length || endMinor == null || contributions == null || !Number.isSafeInteger(endMinor + contributions) || days(flows[0].on, endOn) <= 0) return null;
  return { ...displayInvestmentReturn({ flows, startOn: flows[0].on, endOn, startMinor: 0, endMinor }), startOn: flows[0].on, endOn };
}

export function representedExposure(report: InvestmentReport, holdings: Holding[]) {
  const total = safeSum(holdings.map(row => row.valueMinor));
  if (!total || total < 0) return null;
  const stockLabels = new Map<string, string>();
  const input = holdings.flatMap(holding => {
    const exposure = report.exposures.filter(row => row.instrumentId === holding.instrumentId).sort((a, b) => b.on.localeCompare(a.on))[0];
    if (!exposure && holding.kind !== 'stock') return [];
    const parts = exposure?.stocks ?? [{ stockId: holding.instrumentId, label: holding.label, weight: 1 }];
    parts.forEach(part => { if (part.label) stockLabels.set(part.stockId, part.label); });
    return [{ instrument: holding.instrumentId, portfolioWeight: holding.valueMinor / total, disclosureOn: exposure?.on, exposures: parts }];
  });
  return input.length ? { ...lookThrough(input), stockLabels } : null;
}

export function portfolioRisk(report: InvestmentReport, holdings: Holding[]) {
  const listed = holdings.filter(row => (row.kind === 'stock' || row.kind === 'etf' || row.kind === 'mutual_fund') && row.valueMinor > 0);
  const total = safeSum(listed.map(holding => holding.valueMinor));
  if (!listed.length || !total) return null;
  const dated = listed.map(holding => {
    const quotes = pricesFor(report, holding).filter(row => row.source !== 'statement');
    return new Map(quotes.map(row => [row.on, Number(row.price)]));
  });
  const matched = [...dated[0].keys()].filter(date => dated.every(series => series.has(date))).sort();
  if (matched.length < 16 || matched.some((on, index) => index > 0 && days(matched[index - 1], on) > 7)) return null;
  const weights = listed.map(holding => holding.valueMinor / total);
  const returns = matched.slice(1).map((on, index) => dated.map(series => series.get(on)! / series.get(matched[index])! - 1));
  const joint = returns.map((values, index) => ({ on: matched[index + 1], value: values.reduce((sum, value, col) => sum + value * weights[col], 0) }));
  const covariance = shrinkageCovariance(returns);
  return { volatility: ewmaVolatility(joint.map(row => row.value)), drawdown: drawdown(joint), on: matched.at(-1)!,
    contributions: covariance ? riskContributions(weights, covariance.covariance) : null };
}

export function portfolioTailRisk(report: InvestmentReport, holdings: Holding[]) {
  const history = report.history;
  const marked = holdings.filter(row => row.valueMinor > 0 && row.grade !== 'missing' && row.grade !== 'stale');
  const total = safeSum(marked.map(row => row.valueMinor));
  if (!history || history.rows.length < 60 || !total || total < 0 || marked.length !== holdings.filter(row => row.valueMinor > 0).length) return null;
  if (new Set(history.assetClasses).size !== history.assetClasses.length || marked.some(row => !history.assetClasses.includes(row.assetClass))) return null;
  const period = (date: string) => Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7));
  const rows = [...history.rows].filter(row => row.on <= report.toOn).sort((a, b) => a.on.localeCompare(b.on)).slice(-120);
  if (rows.length < 60 || rows.some((row, index) => !validDate(row.on) || row.returns.length !== history.assetClasses.length ||
    row.returns.some(value => !Number.isFinite(value) || value <= -1) || index > 0 && period(row.on) !== period(rows[index - 1].on) + 1)) return null;
  const weights = history.assetClasses.map(kind => marked.filter(row => row.assetClass === kind).reduce((sum, row) => sum + row.valueMinor, 0) / total);
  const inputs = rows.map(row => row.returns);
  const shortfall = expectedShortfall(inputs, weights, { valueMinor: total, seed: `portfolio:${report.asOf}`, tail: .025, paths: 5000, periods: 1 });
  const covariance = shrinkageCovariance(inputs);
  const contributions = covariance && riskContributions(weights, covariance.covariance);
  const shock = rows.filter(row => row.on.slice(0, 7) >= '2020-02' && row.on.slice(0, 7) <= '2020-04');
  return { shortfall, contributions: contributions?.fractions, classes: history.assetClasses,
    through: rows.at(-1)!.on, stress: shock.length === 3 ? stressReplay(shock.map(row => row.returns), weights, total) : null };
}

export function goalProjection(report: InvestmentReport, snapshot: MoneySnapshot, goal: InvestmentGoal) {
  const history = report.history;
  const targets = snapshot.investTargets?.targets;
  if (!history || history.rows.length < 24 || !targets) return null;
  const months = Math.round(days(snapshot.asOf.slice(0, 10), goal.targetOn) / 30.4375);
  if (months <= 0 || months > 600 || history.rows.some((row, index) => !validDate(row.on) || (index > 0 && (days(history.rows[index - 1].on, row.on) > 33 || days(history.rows[index - 1].on, row.on) < 25)))) return null;
  return projectGoal({ initialMinor: goal.allocatedMinor, targetMinor: goal.targetMinor, months, contributionsMinor: goal.monthlyMinor,
    weights: history.assetClasses.map(kind => targets[kind] ?? 0), history: history.rows, paths: 350,
    seed: `goal:${goal.id}:${goal.version}:${report.asOf}`, dateFlexMonths: Math.min(12, 600 - months), probabilityTarget: .8 });
}

export function goalAllocation(report: InvestmentReport, snapshot: MoneySnapshot, monthlyMinor: number) {
  const history = report.history, targets = snapshot.investTargets?.targets;
  if (!history || history.rows.length < 24 || !targets || !Number.isSafeInteger(monthlyMinor) || monthlyMinor < 0 || !history.assetClasses.includes('cash')) return null;
  const weights = history.assetClasses.map(asset => targets[asset] ?? 0);
  if (Math.abs(weights.reduce((sum, weight) => sum + weight, 0) - 1) > 1e-8) return null;
  const cashIndex = history.assetClasses.indexOf('cash');
  const from = snapshot.asOf.slice(0, 10);
  const goals = snapshot.goals.slice(0, 8).map(goal => ({ id: goal.id, month: Math.max(1, Math.ceil(days(from, goal.targetOn) / 30.4375)),
    targetMinor: goal.targetMinor, utility: Math.max(1, 11 - goal.priority) }));
  if (!goals.length || goals.some(goal => !Number.isFinite(goal.month) || goal.month > 240)) return null;
  const horizon = Math.max(...goals.map(goal => goal.month));
  const initial = safeSum(snapshot.goals.slice(0, 8).map(goal => goal.allocatedMinor));
  const needs = safeSum(goals.map(goal => goal.targetMinor));
  if (initial == null || needs == null || !Number.isSafeInteger(monthlyMinor * horizon + initial)) return null;
  const ceiling = Math.max(needs, initial + monthlyMinor * horizon) * 2;
  if (!Number.isSafeInteger(ceiling) || ceiling <= 0) return null;
  function factor(weights: readonly number[]) {
    const values = history!.rows.map(row => {
      if (row.returns.length !== weights.length || !Number.isFinite(row.cpi) || row.cpi <= -1 || row.returns.some(value => !Number.isFinite(value) || value <= -1)) return NaN;
      return (1 + row.returns.reduce((sum, value, index) => sum + value * weights[index], 0)) / (1 + row.cpi);
    }).sort((a, b) => a - b);
    if (values.some(value => !Number.isFinite(value) || value < 0)) return [];
    const width = Math.ceil(values.length / 12);
    return Array.from({ length: Math.ceil(values.length / width) }, (_, bin) => {
      const sample = values.slice(bin * width, (bin + 1) * width);
      return { factor: sample.reduce((sum, value) => sum + value, 0) / sample.length, probability: sample.length / values.length };
    });
  }
  const gridStep = Math.max(1, Math.ceil(ceiling / 72));
  return goalAllocationPolicy({ wealthGridMinor: Array.from({ length: Math.floor(ceiling / gridStep) + 1 }, (_, index) => index * gridStep), initialMinor: initial,
    contributionsMinor: Array.from({ length: horizon }, () => monthlyMinor), goals,
    portfolios: [{ id: 'Current targets', growth: factor(weights) }, { id: 'Cash', growth: factor(weights.map((_, index) => Number(index === cashIndex))) }] });
}

export function taxEstimate(report: InvestmentReport, classifications: Record<string, TaxClass>, context: { marginalRate?: number }) {
  if (!report.complete || report.coverage.truncated || !report.disposals.length || safeSum(report.disposals.map(row => Math.abs(row.gainMinor))) === null) return null;
  const sales = report.disposals.map(item => {
    const taxClass = item.taxClass ?? classifications[item.holdingId];
    if (!taxClass || item.proceedsMinor <= 0 || !validDate(item.on) || !validDate(item.acquiredOn) || item.acquiredOn > item.on) return null;
    // The ledger has already allocated cost and net proceeds to this single FIFO lot.
    // A one-unit representation delegates dated tax rule selection without re-rounding these amounts.
    return disposeFifo([{ id: item.id, account: item.holdingId, instrument: item.holdingId, acquiredOn: item.acquiredOn, units: 1,
      costMinor: item.costMinor, taxClass }], { account: item.holdingId, instrument: item.holdingId, units: 1, priceMinorPerUnit: item.proceedsMinor, saleOn: item.on });
  });
  if (!sales.every((sale): sale is NonNullable<typeof sale> => sale != null)) return null;
  return estimateCapitalTax(sales, context);
}

export function capitalGainsCsv(disposals: InvestmentDisposal[], holdings: Holding[]) {
  function cell(text: string | number) {
    // Spreadsheet viewers treat formula-prefixed strings as commands.
    const value = typeof text === 'string' && /^[=+\-@\t\r]/.test(text) ? `'${text}` : String(text);
    return `"${value.replaceAll('"', '""')}"`;
  }
  return ['Holding,Purchase date,Sale date,Units,Cost in paise,Net proceeds in paise,Gain in paise',
    ...disposals.map(row => [holdings.find(holding => holding.id === row.holdingId)?.label ?? 'Holding',
      row.acquiredOn, row.on, row.units, row.costMinor, row.proceedsMinor, row.gainMinor].map(cell).join(','))].join('\n');
}
