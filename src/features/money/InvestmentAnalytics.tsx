import { ChartPie, Download, FileText, Info, TriangleAlert } from 'lucide-react';
import { useMemo, useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { authGeneration, authOwner } from '../../data/authBoundary';
import type { Holding, InvestmentGoal, MoneySnapshot } from '../../data/money/contract';
import type { InvestmentReport, TaxClass } from '../../data/money/investment-report';
import { getMoneyApi } from '../../data/money';
import { isFlagOn } from '../../flags';
import { Button, Sheet } from '../../ui/v7/components';
import { MoneyField as Field } from './MoneyField';
import { Chart } from '../../ui/v7/Chart';
import { InfoTip } from '../../ui/v7/InfoTip';
import { Amount, Grade, MoneyEmpty, MoneyError, MoneyLink, MoneyLoading, MoneyRow, MoneySection, PrivateText, ShowAmounts, useMoneyPrivacy } from './components';
import { TaxHarvest } from './Harvest';
import { MoneyDateChoices, formText, SelectField } from './forms';
import { moneyViewDate, moneyDate, parseRupees } from './format';
import { fundFactorAlpha } from '../../../supabase/functions/_shared/money/risk';
import { feeCompounding } from '../../../supabase/functions/_shared/money/performance';
import { capitalGainsCsv, goalAllocation, goalProjection, holdingPerformance, portfolioPerformance, portfolioRisk, portfolioTailRisk, pricesFor, representedExposure, taxEstimate } from './investmentReport';

const percentage = new Intl.NumberFormat('en-IN', { style: 'percent', maximumFractionDigits: 2 });
const percent = (value: number | null | undefined) => value != null && Number.isFinite(value) ? percentage.format(value) : '—';
const gainClasses: Record<TaxClass, string> = { equity_stt: 'Equity with applicable STT', specified_debt: 'Specified debt fund', listed_other: 'Other listed asset', unlisted_other: 'Other unlisted asset', slab: 'Slab-taxed asset' };
const reportDate = (value: string) => moneyDate(value);

function useInvestReport(snapshot: MoneySnapshot, holdingId?: string, from?: string, to?: string, enabled = true) {
  return useQuery({ queryKey: ['money', snapshot.mode === 'live' ? authOwner() : 'demo', 'invest-report', holdingId, from, to],
    queryFn: () => getMoneyApi().investReport(holdingId, from, to), enabled, retry: false });
}

function ReportStatus({ query, children }: { query: ReturnType<typeof useInvestReport>; children: (report: InvestmentReport) => React.ReactNode }) {
  if (query.isPending) return <MoneyLoading/>;
  if (query.error || !query.data) return <MoneyError retry={() => void query.refetch()}>Investment evidence could not be loaded.</MoneyError>;
  return <>{children(query.data)}</>;
}

export function PortfolioReturns({ snapshot }: { snapshot: MoneySnapshot }) {
  const query = useInvestReport(snapshot);
  const { hidden } = useMoneyPrivacy();
  return <MoneySection title="Performance"><ReportStatus query={query}>{report => {
    const metrics = portfolioPerformance(report, snapshot.holdings);
    const tradeFees = report.trades.reduce((sum, row) => sum + row.feeMinor, 0);
    return <div className="v7-card money-list"><MoneyRow title={metrics?.annualised ? <span className="money-wrap">XIRR <InfoTip label="XIRR">Annualised return weighted by the dates of your additions and withdrawals.</InfoTip></span> : 'Absolute return'}
      meta={metrics ? <>{reportDate(metrics.startOn)} to {reportDate(metrics.endOn)} · <Grade grade={metrics.basis === 'modified_dietz' ? 'estimated' : 'derived'}/></> : 'Complete dated cash flows and valuations on one date are needed.'}
      trailing={hidden && metrics?.value != null ? '•••' : percent(metrics?.value)}/>
      {report.trades.length > 0 && <MoneyRow title="Recorded trade charges" trailing={<Amount minor={tradeFees}/>} meta={<Grade grade="reported" asOf={report.asOf}/>}/>}
      <MoneyRow title="Risk and concentration" to="/money/invest/look"/>
    </div>;
  }}</ReportStatus></MoneySection>;
}

export function HoldingAnalytics({ snapshot, holding }: { snapshot: MoneySnapshot; holding: Holding }) {
  const query = useInvestReport(snapshot, holding.id);
  return <ReportStatus query={query}>{report => <HoldingReport report={report} holding={holding}/>}</ReportStatus>;
}

function FundStyle({ report, holding }: { report: InvestmentReport; holding: Holding }) {
  const { hidden } = useMoneyPrivacy();
  const result = useMemo(() => {
    const history = report.factors;
    if (!history?.totalReturnInstrumentIds?.includes(holding.instrumentId)) return null;
    const byMonth = new Map<string, { on: string; price: number }>();
    for (const quote of pricesFor(report, holding).filter(row => row.source === 'amfi')) {
      const year = Number(quote.on.slice(0, 4)), month = Number(quote.on.slice(5, 7)), day = Number(quote.on.slice(8, 10));
      const monthClose = new Date(Date.UTC(year, month, 0)).getUTCDate();
      if (monthClose - day <= 3 && quote.on <= holding.asOf.slice(0, 10)) byMonth.set(quote.on.slice(0, 7), { on: quote.on, price: Number(quote.price) });
    }
    const levels = [...byMonth.values()];
    const period = (on: string) => Number(on.slice(0, 4)) * 12 + Number(on.slice(5, 7));
    const returns = levels.slice(1).flatMap((point, index) => period(point.on) === period(levels[index].on) + 1
      ? [{ on: point.on, return: point.price / levels[index].price - 1 }] : []);
    return fundFactorAlpha(returns, history);
  }, [report, holding]);
  if (holding.kind !== 'mutual_fund') return null;
  return <MoneySection title="Fund return style"><div className="v7-card money-list">
    {result ? <><MoneyRow title="Estimated annual factor-adjusted return" trailing={hidden ? '•••' : percent(result.alpha)}
      meta={`${result.observations} consecutive months · ${moneyDate(result.from)} to ${moneyDate(result.through)}`}/>
      <MoneyRow title="Probability estimated alpha is positive" trailing={hidden ? '•••' : percent(result.probabilityPositive)} meta={<Grade grade="estimated"/>}/>
      <MoneyRow title="Market, size, value and momentum" meta={<a href={result.source} target="_blank" rel="noreferrer">IIM Ahmedabad factor library · {result.release}</a>}/></>
      : <MoneyRow title="Factor estimate unavailable" meta="An official growth NAV series and 36 consecutive matching months of Indian factor history are needed." trailing={<Grade grade="missing"/>}/>}
  </div></MoneySection>;
}

function HoldingReport({ report, holding }: { report: InvestmentReport; holding: Holding }) {
  const { hidden } = useMoneyPrivacy();
  const metrics = useMemo(() => holdingPerformance(report, holding), [report, holding]);
  const quotes = pricesFor(report, holding);
  const series = quotes.filter((_, index) => index % Math.max(1, Math.ceil(quotes.length / 54)) === 0 || index === quotes.length - 1);
  const lots = report.lots.filter(row => row.holdingId === holding.id && Number(row.unitsRemaining) > 0);
  const trades = report.trades.filter(row => row.holdingId === holding.id);
  const benchmark = report.benchmarks.find(row => row.instrumentId === holding.instrumentId);
  const priceStart = series[0] ? Number(series[0].price) : 0;
  const benchmarkMap = new Map(benchmark?.points.map(point => [point.on, point.level]));
  const benchmarkStart = series.length >= 2 ? benchmarkMap.get(series[0].on) : undefined;
  const chart = priceStart > 0 && series.length >= 2 ? series.map(quote => ({ label: reportDate(quote.on),
    values: [Number(quote.price) / priceStart * 100] })) : [];
  const compareChart = benchmarkStart !== undefined && series.every(quote => benchmarkMap.has(quote.on)) && chart.length > 0;
  if (compareChart) chart.forEach((row, index) => row.values.push(benchmarkMap.get(series[index].on)! / benchmarkStart * 100));
  return <div className="money-stack">
    {chart.length > 0 && <MoneySection title="Price history">
      {hidden ? <div className="v7-card money-chart-empty"><ShowAmounts>Show price history</ShowAmounts></div> : <Chart title="Price history" kind="line" data={chart}
        format={value => Number.isFinite(value) ? value.toFixed(1) : '—'} summary={`Prices rebased to 100 on ${reportDate(series[0].on)}. Last quote ${reportDate(series.at(-1)!.on)}.`}
        series={[{ label: holding.label, color: 'var(--v7-role-text-primary)' }, ...(compareChart ? [{ label: benchmark!.label, color: 'var(--v7-role-viz-neutral)' }] : [])]}/>}</MoneySection>}
    <MoneySection title="Performance"><div className="v7-card money-list">
      <MoneyRow title={metrics?.annualised ? <span className="money-wrap">XIRR <InfoTip label="XIRR">An annual return that accounts for when you bought or sold.</InfoTip></span> : 'Absolute return'}
        trailing={hidden && metrics?.value != null ? '•••' : percent(metrics?.value)}
        meta={metrics?.value != null ? <>{metrics.basis === 'modified_dietz' ? 'Modified Dietz' : metrics.basis === 'twr' ? 'Time-weighted return' : 'Money-weighted return'} · {reportDate(metrics.endOn)} · <Grade grade={metrics.basis === 'modified_dietz' ? 'estimated' : 'derived'}/></> : 'Available once dated trades reconcile to the current units and holdings value.'}/>
      {metrics?.timeWeighted && <MoneyRow title="Time-weighted return" meta="Price and trade-date marks" trailing={hidden ? '•••' : percent(metrics.timeWeighted.return)}/>}
      {metrics?.comparison && <><MoneyRow title="Index-equivalent XIRR" meta={`${metrics.benchmark} · same dates and cash flows`}
        trailing={hidden ? '•••' : percent(metrics.comparison.benchmark)}/>
      <MoneyRow title="Annual excess return" meta={metrics.years < 3 ? 'Early estimate · under three years' : 'Replay of your cash flows'} trailing={hidden ? '•••' : percent(metrics.comparison.excess)}/>
      {metrics.comparison.kaplanSchoar != null && <MoneyRow title={<span className="money-wrap">PME <InfoTip label="PME">Portfolio distributions and ending value relative to contributions replayed in the benchmark.</InfoTip></span>}
        trailing={hidden ? '•••' : metrics.comparison.kaplanSchoar.toFixed(2)}/>}</>}
    </div></MoneySection>
    <FundStyle report={report} holding={holding}/>
    {lots.length > 0 && <MoneySection title="Open lots (FIFO)"><div className="v7-card money-list">{lots.slice(0, 30).map(lot => <MoneyRow key={lot.id} title={reportDate(lot.acquiredOn)}
      meta={hidden ? 'Units hidden' : `${lot.unitsRemaining} units`} trailing={<Amount minor={lot.costMinor} detail/>}/>)}</div></MoneySection>}
    {trades.length > 0 && <MoneySection title="Trade history"><div className="v7-card money-list">{[...trades].reverse().slice(0, 20).map(trade => <MoneyRow key={trade.id}
      title={<>{trade.side === 'buy' ? 'Bought' : 'Sold'}{!hidden && ` ${trade.units} units`}</>} meta={<>{reportDate(trade.on)} · Charges <Amount minor={trade.feeMinor} detail/></>} trailing={<Amount minor={trade.netMinor * (trade.side === 'buy' ? -1 : 1)} signed detail/>}/>)}</div></MoneySection>}
  </div>;
}

function demoExposureLabel(stockId: string): string | undefined {
  if (stockId === 'demo-bank') return 'Bank holdings';
  if (stockId === 'demo-technology') return 'Technology holdings';
  if (/^demo-other-\d+$/.test(stockId)) return 'Other holdings';
}

export function InvestmentLookThrough({ snapshot }: { snapshot: MoneySnapshot }) {
  const query = useInvestReport(snapshot);
  const { hidden } = useMoneyPrivacy();
  const useDemoLabels = snapshot.mode === 'demo' && isFlagOn('v8Look');
  const tail = useMemo(() => query.data ? portfolioTailRisk(query.data, snapshot.holdings) : null, [query.data, snapshot.holdings]);
  return <div className="money-stack"><ShowAmounts/><ReportStatus query={query}>{report => {
    const exposure = representedExposure(report, snapshot.holdings), risk = portfolioRisk(report, snapshot.holdings);
    const label = (id: string) => snapshot.holdings.find(row => row.instrumentId === id)?.label ?? 'Fund';
    return <>
      {exposure ? <MoneySection title="Underlying holdings"><div className="v7-card money-list">
        <MoneyRow title="Exposure coverage" meta={report.coverage.disclosureMonth ? `Disclosures as of ${reportDate(report.coverage.disclosureMonth)}` : 'Recorded shares and dated fund disclosures'} trailing={hidden ? '•••' : percent(exposure.coveredWeight)}/>
        {exposure.effectiveHoldings !== null && <MoneyRow title="Effective holdings" meta="Equally weighted holdings with the same concentration in the covered portion" trailing={hidden ? '•••' : exposure.effectiveHoldings.toFixed(1)}/>}
        {exposure.stocks.slice(0, 10).map(stock => <MoneyRow key={stock.stockId} title={<PrivateText>{
          (useDemoLabels ? demoExposureLabel(stock.stockId) : undefined) ?? exposure.stockLabels.get(stock.stockId) ?? stock.stockId
        }</PrivateText>}
          meta={[stock.sector, stock.size].filter(Boolean).join(' · ')} trailing={hidden ? '•••' : percent(stock.weight)}/>)}
      </div></MoneySection> : <MoneyEmpty title="No exposure evidence yet">Tracked shares appear here. Fund overlap uses dated disclosures for the funds in your portfolio.</MoneyEmpty>}
      {exposure && (exposure.sectors.length > 0 || exposure.sizes.length > 0) && <div className="money-two-columns">
        {!!exposure.sectors.length && <MoneySection title="Sector exposure"><div className="v7-card money-list">{exposure.sectors.slice(0, 10).map(row => <MoneyRow key={row.name} title={row.name} trailing={hidden ? '•••' : percent(row.weight)}/>)}</div></MoneySection>}
        {!!exposure.sizes.length && <MoneySection title="Market-cap exposure"><div className="v7-card money-list">{exposure.sizes.map(row => <MoneyRow key={row.name} title={row.name} trailing={hidden ? '•••' : percent(row.weight)}/>)}</div></MoneySection>}
      </div>}
      {exposure && exposure.overlap.length > 0 && <MoneySection title="Overlap"><div className="money-scroll-table v7-card" role="region" aria-label="Fund overlap" tabIndex={0}><table>
        <caption>Share of underlying holdings common to each pair</caption><thead><tr><th scope="col">Holding</th><th scope="col">With</th><th scope="col">Overlap</th></tr></thead>
        <tbody>{exposure.overlap.slice(0, 30).map(row => <tr key={`${row.a}/${row.b}`}><th scope="row"><PrivateText>{label(row.a)}</PrivateText></th><td><PrivateText>{label(row.b)}</PrivateText></td>
          <td>{hidden ? '•••' : `${percent(row.weight)}${row.flagged ? ' · above 50%' : ''}`}</td></tr>)}</tbody>
      </table></div></MoneySection>}
      <MoneySection title="Risk"><div className="v7-card money-list">
        {risk ? <><MoneyRow title="Monthly volatility" meta={`Market-linked holdings · quotes through ${reportDate(risk.on)}`} trailing={hidden ? '•••' : percent(risk.volatility?.monthly)}/>
          <MoneyRow title="Largest drawdown" meta={risk.drawdown?.bottomOn ? `Low on ${reportDate(risk.drawdown.bottomOn)}` : 'Matched daily prices'} trailing={hidden ? '•••' : percent(risk.drawdown?.worst)}/></>
          : <MoneyRow leading={<Info/>} title="Risk history unavailable" meta="Risk estimates need matched dated returns for the market-linked holdings."/>}
        {tail?.shortfall ? <MoneyRow title={<span className="money-wrap">Average change in the worst 1 in 40 months <InfoTip label="Expected shortfall">
          Average return among the lowest 2.5% of simulated months, using today’s asset weights and historical monthly returns for each asset class.
        </InfoTip></span>} meta={<>{tail.shortfall.observations} monthly asset-class returns through {reportDate(tail.through)} · <Grade grade="estimated"/></>}
          trailing={<><Amount minor={tail.shortfall.expectedMinor} signed/><span>{hidden ? '•••' : percent(tail.shortfall.expected)}</span></>}/>
          : <MoneyRow title="Bad-month loss estimate unavailable" meta="Needs at least 60 consecutive months of proxy returns covering the portfolio’s asset classes." trailing={<Grade grade="missing"/>}/>}
        {tail?.stress && <MoneyRow title="February–April 2020 stress replay" meta="Lowest simulated point at today’s asset weights" trailing={<Amount minor={tail.stress.minimumChangeMinor} signed/>}/>}
      </div></MoneySection>
      {tail?.contributions && <MoneySection title="Sources of estimated risk"><div className="v7-card money-list">
        {tail.contributions.map((fraction, index) => <MoneyRow key={tail.classes[index]} title={tail.classes[index][0].toUpperCase() + tail.classes[index].slice(1)}
          meta={<Grade grade="estimated"/>} trailing={hidden ? '•••' : percent(fraction)}/>)}
      </div></MoneySection>}
    </>;
  }}</ReportStatus></div>;
}

export function GoalAnalysis({ goal, snapshot }: { goal: InvestmentGoal; snapshot: MoneySnapshot }) {
  const query = useInvestReport(snapshot);
  const { hidden } = useMoneyPrivacy();
  const [comparing, setComparing] = useState(false), [error, setError] = useState('');
  const [scenario, setScenario] = useState<{ monthlyMinor: number; targetOn: string } | null>(null);
  const projection = useMemo(() => query.data && goalProjection(query.data, snapshot, goal), [query.data, snapshot, goal]);
  const alternate = useMemo(() => query.data && scenario && goalProjection(query.data, snapshot, { ...goal, ...scenario }), [query.data, scenario, snapshot, goal]);
  const [year, month] = goal.targetOn.split('-').map(Number), [currentYear, currentMonth] = snapshot.asOf.slice(0, 10).split('-').map(Number);
  const months = Math.max(0, (year - currentYear) * 12 + month - currentMonth);
  const contribution = months > 0 ? Math.ceil(Math.max(0, goal.targetMinor - goal.allocatedMinor) / months) : null;
  const probability = projection?.probability ?? goal.probability;
  function compare(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const values = new FormData(event.currentTarget);
    const monthlyMinor = parseRupees(formText(values, 'monthly')), targetOn = formText(values, 'targetOn');
    if (monthlyMinor == null || monthlyMinor < 0 || targetOn <= snapshot.asOf.slice(0, 10)) { setError('Enter a contribution of zero or more and a future date.'); return; }
    setScenario({ monthlyMinor, targetOn }); setComparing(false);
  }
  return <MoneySection title="Goal outlook"><div className="v7-card money-stack">
    {probability != null ? <><p>Estimated probability <strong>{hidden ? '•••' : percent(probability)}</strong>{projection && !hidden && ` · range ${projection.probabilityRange.map(percent).join('–')}`}</p>
      {!hidden && <div className="money-goal-progress" role="img" aria-label={`Estimated probability ${percent(probability)}`}><span style={{ width: `${probability * 100}%` }}/></div>}
      {projection && <><p className="money-meta">Based on {projection.assumptions.historyMonths} months of historical returns and inflation.</p>
        {projection.requiredMonthlyMinor != null && <p>For 80% probability <Amount minor={projection.requiredMonthlyMinor}/> per month.</p>}
        <p>Shortfall in the worst 10% of paths <Amount minor={projection.expectedShortfall10Minor}/>.</p></>}</>
      : <p className="money-meta">A probability requires a return and inflation history for your target allocation.</p>}
    {contribution !== null && <p className="money-meta">With no investment growth, set aside <Amount minor={contribution}/> each month for {months} months.</p>}
    {projection && <Button onClick={() => { setError(''); setComparing(true); }}>Compare contribution or date</Button>}
    {alternate && <div className="money-list"><MoneyRow title="With the new assumptions" meta={<><Amount minor={scenario?.monthlyMinor}/> per month · {moneyDate(scenario?.targetOn)}</>}
      trailing={hidden ? '•••' : percent(alternate.probability)}/></div>}
    {hidden && probability != null && <ShowAmounts/>}
  </div>{comparing && <Sheet open title="Compare goal assumptions" onClose={() => setComparing(false)} className="money-sheet">
    <form className="money-form" onSubmit={compare}><Field name="monthly" label="Monthly contribution (₹)" inputMode="decimal" defaultValue={!hidden && goal.monthlyMinor ? String(goal.monthlyMinor / 100) : ''} required/>
      <MoneyDateChoices today={moneyViewDate(snapshot)} name="targetOn" label="Target date" defaultValue={scenario?.targetOn ?? goal.targetOn} required/>
      {error && <MoneyError>{error}</MoneyError>}<Button variant="primary" type="submit">Compare outlook</Button></form>
  </Sheet>}</MoneySection>;
}

export function GoalsAllocation({ snapshot }: { snapshot: MoneySnapshot }) {
  const query = useInvestReport(snapshot), { hidden } = useMoneyPrivacy();
  const [monthly, setMonthly] = useState<number | null>(null), [error, setError] = useState('');
  const result = useMemo(() => query.data && monthly !== null && goalAllocation(query.data, snapshot, monthly), [query.data, monthly, snapshot]);
  if (snapshot.goals.length < 2) return null;
  const enabled = query.data?.history && query.data.history.rows.length >= 24 && query.data.history.assetClasses.includes('cash') && snapshot.investTargets;
  function compare(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const input = parseRupees(formText(new FormData(event.currentTarget), 'monthly'));
    if (input == null || input < 0) { setError('Enter a monthly amount of zero or more.'); return; }
    setMonthly(input); setError('');
  }
  return <MoneySection title="Allocation across goals"><ReportStatus query={query}>{() => enabled ? <form className="v7-card money-form" onSubmit={compare}>
    <p>Compare your target mix with cash when goals draw from the same pool.</p>
    <Field name="monthly" label="Shared monthly contribution (₹)" inputMode="decimal" required/>
    {error && <MoneyError>{error}</MoneyError>}<Button type="submit">Compare allocation</Button>
    {monthly !== null && (result ? <><p>First-month allocation <strong>{result.initialPortfolio}</strong></p><div className="money-list">{snapshot.goals.filter(goal => Object.hasOwn(result.probabilities, goal.id)).map(goal => <MoneyRow key={goal.id}
      title={<PrivateText>{goal.label}</PrivateText>} meta="Estimated probability" trailing={hidden ? '•••' : percent(result.probabilities[goal.id])}/>)}</div></>
      : <p className="money-meta">Check goal dates, contribution and target allocations. The comparison covers goals within 20 years.</p>)}
  </form> : <div className="v7-card money-stack"><p>Compare allocations once there is a dated return and inflation history for your targets and cash.</p><MoneyLink to="/money/invest/rebalance">See allocation targets</MoneyLink></div>}</ReportStatus></MoneySection>;
}

export function FeeComparison({ holding }: { holding: Holding }) {
  const { hidden } = useMoneyPrivacy();
  const [compare, setCompare] = useState(false), [error, setError] = useState('');
  const [cost, setCost] = useState<{ difference: number; years: number; source: string } | null>(null);
  function compute(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const fields = new FormData(event.currentTarget);
    const [gross, direct, regular, years] = ['gross', 'direct', 'regular', 'years'].map(name => Number(formText(fields, name)));
    const source = formText(fields, 'source');
    if (!source || !Number.isInteger(years) || years < 1 || years > 40 || [gross, direct, regular].some(value => !Number.isFinite(value) || value < 0 || value > 50)) {
      setError('Enter the disclosed rates, their source and a period of 1–40 years.'); return;
    }
    try {
      const difference = feeCompounding(holding.valueMinor, gross / 100, direct / 100, regular / 100, years);
      if (!Number.isSafeInteger(difference) || difference < 0) throw new RangeError('Fee amount too large');
      setCost({ difference, years, source }); setCompare(false);
    } catch { setError('Check the expense ratios and the assumed gross return.'); }
  }
  return <MoneySection title="Fund costs"><div className="v7-card money-stack">
    {cost ? <MoneyRow title="Estimated cost difference" meta={<>{cost.years} years · <PrivateText>{cost.source}</PrivateText> · <Grade grade="estimated"/></>}
      trailing={<Amount minor={cost.difference}/>}/> : <p className="money-meta">Compare annual expense ratios for direct and regular plans.</p>}
    <Button onClick={() => { setError(''); setCompare(true); }}>Compare fund fees</Button>{hidden && cost && <ShowAmounts/>}
  </div>{compare && <Sheet open title="Compare fund fees" onClose={() => setCompare(false)} className="money-sheet">
    <form className="money-form" onSubmit={compute}><p className="money-meta">Use disclosed expense ratios. Compare the same starting value and gross return for both plans.</p>
      <div className="money-form-columns"><Field name="direct" label="Direct annual expense (%)" type="number" min={0} max={50} step="0.01" required/>
        <Field name="regular" label="Regular annual expense (%)" type="number" min={0} max={50} step="0.01" required/></div>
      <div className="money-form-columns"><Field name="gross" label="Assumed annual gross return (%)" type="number" min={0} max={50} step="0.01" required/>
        <Field name="years" label="Years" type="number" min={1} max={40} required/></div>
      <Field name="source" label="Disclosure source and date" maxLength={120} required/>
      {error && <MoneyError>{error}</MoneyError>}<Button variant="primary" type="submit">Calculate fee difference</Button></form>
  </Sheet>}</MoneySection>;
}

export function CapitalGains({ snapshot }: { snapshot: MoneySnapshot }) {
  const current = Number(snapshot.asOf.slice(0, 4)) - (Number(snapshot.asOf.slice(5, 7)) < 4 ? 1 : 0);
  const [year, setYear] = useState(current);
  const query = useInvestReport(snapshot, undefined, `${year}-04-01`, `${year + 1}-03-31`);
  const { hidden } = useMoneyPrivacy();
  const [classifying, setClassifying] = useState(false);
  const [classification, setClassification] = useState<Record<string, TaxClass>>({});
  const [rate, setRate] = useState<number | undefined>();
  const [error, setError] = useState('');
  const report = query.data;
  const estimates = useMemo(() => report ? taxEstimate(report, classification, { marginalRate: rate }) : null, [report, classification, rate]);
  const unclassified = Array.from(new Set(report?.disposals.filter(row => !row.taxClass).map(row => row.holdingId) ?? []));
  function saveAssumptions(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const fields = new FormData(event.currentTarget);
    const next = Object.fromEntries(unclassified.flatMap(id => {
      const value = formText(fields, id);
      return Object.hasOwn(gainClasses, value) ? [[id, value as TaxClass]] : [];
    }));
    const input = formText(fields, 'rate'), number = input ? Number(input) : undefined;
    if (number !== undefined && (!Number.isFinite(number) || number < 0 || number > 100)) { setError('Enter a rate from 0% to 100%.'); return; }
    setClassification(next); setRate(number === undefined ? undefined : number / 100); setClassifying(false);
  }
  function download() {
    if (!report || hidden || !report.complete || report.coverage.truncated) return;
    const owner = authGeneration(), csv = capitalGainsCsv(report.disposals, snapshot.holdings);
    if (owner !== authGeneration()) return;
    const href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    try { const link = document.createElement('a'); link.href = href; link.download = `lemma-capital-gains-${year}-${year + 1}.csv`; link.click(); }
    finally { window.setTimeout(() => URL.revokeObjectURL(href), 1_000); }
  }
  return <div className="money-stack"><div className="money-between"><div className="money-form"><SelectField label="Tax year" value={year} onChange={event => { setYear(Number(event.target.value)); setClassification({}); }}>
    {[current, current - 1, current - 2, current - 3].map(value => <option key={value} value={value}>{value}–{String(value + 1).slice(-2)}</option>)}</SelectField></div><ShowAmounts/></div>
    <ReportStatus query={query}>{data => data.disposals.length ? <>
      <MoneySection title="Recorded FIFO disposals"><div className="v7-card money-list">{data.disposals.slice(0, 25).map(row => <MoneyRow key={row.id} leading={<FileText/>}
        title={<PrivateText>{snapshot.holdings.find(holding => holding.id === row.holdingId)?.label ?? 'Holding'}</PrivateText>}
        meta={<>{reportDate(row.on)} · {!hidden && `${row.units} units · `}Cost <Amount minor={row.costMinor} detail/></>} trailing={<Amount minor={row.gainMinor} detail signed/>}/>)}</div></MoneySection>
      {!data.complete && <MoneyError>Results cover part of the trade history. Load the complete period before exporting or estimating tax.</MoneyError>}
      {data.complete && <MoneySection title="Capital gains estimate">
        <Button onClick={() => { setError(''); setClassifying(true); }}>Set tax assumptions</Button>
        {estimates ? <div className="v7-card money-list">
          {estimates.rows.map(row => <MoneyRow key={`${row.taxClass}-${row.term}-${row.source}`} title={`${gainClasses[row.taxClass]} · ${row.term === 'long' ? 'Long-term' : 'Short-term'}`}
            meta={<>Taxable <Amount minor={row.taxableMinor}/> · <a href={row.source} target="_blank" rel="noreferrer">Rule source</a></>} trailing={<Amount minor={row.gainMinor} signed/>}/>)}
          {estimates.rows.some(row => row.taxClass === 'equity_stt' && row.term === 'long') && <MoneyRow title="Remaining equity exemption" trailing={<Amount minor={estimates.remainingEquityExemptionMinor}/>}/>}
          <MoneyRow title="Estimated tax" meta={<Grade grade="estimated"/>} trailing={<Amount minor={estimates.totalMinor}/>}/>
        </div> : <div className="v7-card money-list"><MoneyRow leading={<TriangleAlert/>} title="Tax classification needed" meta="Choose the rule class for each disposal or record any missing cost evidence."/></div>}
      </MoneySection>}
      <Button disabled={hidden || !data.complete} onClick={download}><Download size={17} aria-hidden="true"/> Export capital-gains CSV</Button>
    </> : <MoneyEmpty title="No realised gains recorded" action={<MoneyLink to="/money/invest"><ChartPie aria-hidden="true"/>Open portfolio</MoneyLink>}>Record trades and their FIFO costs to calculate realised gains.</MoneyEmpty>}</ReportStatus>
    {report && year === current && <TaxHarvest snapshot={snapshot} report={report}
      roomMinor={estimates?.rows.some(row => row.taxClass === 'equity_stt' && row.term === 'long') ? estimates.remainingEquityExemptionMinor : null}/>}
    {classifying && <Sheet open title="Tax assumptions" onClose={() => setClassifying(false)} className="money-sheet"><form className="money-form" onSubmit={saveAssumptions}>
      {unclassified.map(id => <SelectField key={id} name={id} label={hidden ? 'Holding' : snapshot.holdings.find(holding => holding.id === id)?.label ?? 'Holding'} defaultValue={classification[id] ?? ''} required>
        <option value="">Choose class</option>{Object.entries(gainClasses).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </SelectField>)}
      <Field label="Marginal rate (%)" name="rate" type="number" min={0} max={100} step="0.01" defaultValue={rate === undefined ? '' : rate * 100} optional/>
      {error && <MoneyError>{error}</MoneyError>}<Button type="submit" variant="primary">Estimate tax</Button>
    </form></Sheet>}
  </div>;
}
