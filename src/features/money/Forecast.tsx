import { CalendarDays, Plus } from 'lucide-react';
import { useEffect, useId, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router';
import { cashConfidenceLevels, purchaseWhatIf, type CashConfidence } from '../../../supabase/functions/_shared/money/forecast';
import type { MoneySnapshot } from '../../data/money/contract';
import { makeMoneyCommand } from '../../data/money/value';
import { Button, Field, Sheet } from '../../ui/v7/components';
import { ListRow, Sheet as V8Sheet } from '../../ui/v8';
import { v12On } from '../../ui/v12/flag';
import { useMoneyAction } from './actions';
import { Amount, MoneyEmpty, MoneyFigure, MoneyLink, MoneyRow, MoneySection, PrivateText, useMoneyPrivacy } from './components';
import { CashEventTotal, CashForecastSummary, cashBelowReserve, FanChart } from './FanChart';
import { ForecastBreakdown } from './ForecastBreakdown';
import { ForecastCeiling } from './ForecastCeiling';
import { chartFromSnapshot, currentForecast, forecastReserveRisks, reserveDecision, type ReserveDecision } from './forecastPresentation';
import { moneyDate, parseRupees, spendingCeilingText } from './format';

const labels = { 90: 'Relaxed', 95: 'Careful', 99: 'Strict' } as const;

function NoSpendingRoom({ decision, income }: { decision?: ReserveDecision; income?: string }) {
  if (decision?.reason === 'timing') return <>With <PrivateText>{income ?? 'income'}</PrivateText> delayed, cash reaches or falls below the reserve on {moneyDate(decision.date)}.</>;
  if (decision) return <>The cash low reaches or falls below your reserve on {moneyDate(decision.date)}.</>;
  return <>This cash estimate leaves no spending allowance above the reserve.</>;
}

function ForecastSheet({ v8, ...props }: { v8: boolean; open: boolean; title: ReactNode; onClose: () => void; children: ReactNode }) {
  return v8 ? <V8Sheet {...props} cancelLabel="Close"/> : <Sheet {...props} className="money-sheet"/>;
}

export function Forecast({ snapshot, afterChart }: { snapshot: MoneySnapshot; afterChart?: ReactNode }) {
  const overview = afterChart !== undefined || v12On();
  const [preview, setPreview] = useState<CashConfidence | null>(null);
  const certainty = preview ?? snapshot.settings.certainty;
  const [purchase, setPurchase] = useState(false);
  const [amount, setAmount] = useState('');
  const [checked, setChecked] = useState<number | null>(null);
  const [scenario, setScenario] = useState<string | null>(null);
  const [eventOn, setEventOn] = useState<string | null>(null);
  const { hash, key } = useLocation();
  const { hidden } = useMoneyPrivacy();
  const confidenceName = useId();
  const action = useMoneyAction();
  const forecast = currentForecast(snapshot);
  const chart = chartFromSnapshot(snapshot, certainty);
  const chartReady = chart !== null;
  useEffect(() => {
    if (hash !== '#forecast-confidence' || !chartReady) return;
    const heading = document.getElementById('forecast-confidence');
    heading?.scrollIntoView({ block: 'start' });
    heading?.focus({ preventScroll: true });
  }, [hash, key, chartReady]);

  if (!forecast || !chart) {
    if (overview) {
      const hasAccounts = snapshot.accounts.some(account => !account.archived);
      return <>
        <section className="money-answer-chart">
          <h2>Cash forecast</h2>
          {v12On() ? <p className="money-meta">{hasAccounts ? <Link to="/money/accounts">Confirm balances to see a forecast</Link> : <Link to="/money/accounts/new">Add an account to see a forecast</Link>}</p> : hasAccounts ? <MoneyEmpty title="No current cash forecast" action={<MoneyLink to="/money/accounts">Check accounts</MoneyLink>}>
            Confirm balances and upcoming commitments to update the forecast.
          </MoneyEmpty> : <MoneyEmpty title="Add your first account" action={<MoneyLink to="/money/accounts/new" primary>Add account</MoneyLink>}>
            Start with cash, a bank account or a card. You can also <Link to="/money/import">import a statement</Link>.
          </MoneyEmpty>}
          {snapshot.safeToSpend?.value != null && <ForecastBreakdown snapshot={snapshot} amountMinor={snapshot.safeToSpend.value}
            certainty={snapshot.settings.certainty} chart={null}/>}
        </section>
        {afterChart}
      </>;
    }
    return <MoneyEmpty title="No current cash forecast" action={<MoneyLink to="/money/accounts">Check accounts</MoneyLink>}>
      Confirm balances and upcoming commitments to update the forecast. <Link to="/money/settings">Money settings</Link>
    </MoneyEmpty>;
  }

  const allowanceAvailable = snapshot.safeToSpend?.grade !== 'missing' && snapshot.safeToSpend?.value != null;
  const selected = allowanceAvailable ? forecast.safeToSpend.find(bound => bound.certainty === certainty) : undefined;
  const strict = allowanceAvailable ? forecast.safeToSpend.find(bound => bound.certainty === 99) : undefined;
  const strictDecision = strict?.amountMinor === 0 ? reserveDecision(snapshot, 99, strict.amountMinor)?.decision : undefined;
  const scenarioResult = forecast.scenarios?.find(result => result.key === scenario);
  const events = chart.events.filter(event => event.date === eventOn);
  const day = overview && !hidden ? chart.points.find(point => point.date === eventOn) : undefined;
  const dates = [...new Set(chart.events.map(event => event.date))];
  const amountMinor = parseRupees(amount);
  const whatIf = checked !== null && selected ? purchaseWhatIf({ safeToSpendMinor: selected.amountMinor, amountMinor: checked }) : null;
  const hasConfidence = forecast.engine === 'advanced';
  const hasRanges = chart.points.some(point => point.range || point.delayedRange);
  const delayedRisk = hasConfidence && forecastReserveRisks(chart).some(risk => risk.path === 'delayed');
  const explainStrict = !hidden && hasConfidence && strict?.amountMinor === 0;
  const explainSelected = !hidden && selected?.amountMinor === 0 && (!explainStrict || certainty !== 99 &&
    (chart.decision?.date !== strictDecision?.date || chart.decision?.reason !== strictDecision?.reason));

  function check(event: FormEvent) {
    event.preventDefault();
    if (amountMinor !== null && amountMinor > 0) setChecked(amountMinor);
  }
  function closePurchase() { setPurchase(false); setAmount(''); setChecked(null); }
  async function saveDefault() {
    const result = await action.doCommand(makeMoneyCommand('money_settings', 'update', { certainty }, undefined, snapshot.settings.version),
      { label: `${labels[certainty]} saved as your default` });
    if (result) setPreview(null);
  }

  const details = <>
    <CashForecastSummary chart={chart} hasConfidence={hasConfidence} onDay={overview ? setEventOn : undefined}/>
    <section className="money-section">
      <h2 className="v7-subhead v7-editorial-subhead" id="forecast-confidence" tabIndex={-1}>How careful should Lemma be?</h2>
      <fieldset className="v7-card money-forecast-confidence" aria-labelledby="forecast-confidence">
        <div className="money-forecast-levels">
          {cashConfidenceLevels.map(level => {
            const bound = forecast.safeToSpend.find(item => item.certainty === level);
            const valueId = `${confidenceName}-${level}`;
            return <label key={level} className="money-forecast-level">
              <input type="radio" name={confidenceName} aria-label={`${labels[level]} ${level}%`} aria-describedby={valueId}
                checked={level === certainty} onChange={() => setPreview(level)} disabled={!bound}/>
              <span className="money-forecast-level-copy">
                <span>{labels[level]}</span>
                <strong id={valueId}><ForecastCeiling minor={allowanceAvailable ? bound?.amountMinor : null}/></strong>
                <span>{level}%</span>
              </span>
            </label>;
          })}
        </div>
        {explainStrict && <p className="money-forecast-result">
          <strong>Why Strict leaves nothing to spend</strong>
          <NoSpendingRoom decision={strictDecision} income={chart.expectedIncome?.label}/>
        </p>}
        {explainSelected && <p className="money-meta"><NoSpendingRoom decision={chart.decision} income={chart.expectedIncome?.label}/></p>}
        {hidden && delayedRisk && <p className="money-meta">Strict accounts for what could happen if income arrives late.</p>}
        <p className="money-meta">{hasConfidence ? <>Higher confidence protects your <Amount minor={chart.reserveMinor}/> reserve against a wider range of outcomes and can leave less to spend now.</> :
          'The current forecast uses one conservative estimate at all three levels.'}</p>
        {!allowanceAvailable && <p className="money-meta">Confirm your balances and add spending history to calculate a spending limit.</p>}
        {hasConfidence && <p className="money-meta">The chart shows daily cash. The spending limit uses each path’s lowest cash through the forecast horizon, including dips during the day.
          {chart.decision?.simpleLimit && ' The conservative cash estimate sets this limit.'}</p>}
        {certainty !== snapshot.settings.certainty && <Button small onClick={() => void saveDefault()} loading={action.busy}>Use {labels[certainty]} by default</Button>}
        {action.error && <p role="alert" className="money-error">{action.error}</p>}
        {selected && <ForecastBreakdown snapshot={snapshot} amountMinor={selected.amountMinor} certainty={certainty} chart={chart}/>}
      </fieldset>
    </section>
    {!overview && !!dates.length && <MoneySection title="Cash events">
      <div className="v7-card money-list">{dates.map(date => {
        const items = chart.events.filter(event => event.date === date);
        const first = items[0];
        return <MoneyRow key={date} leading={<CalendarDays/>} title={<PrivateText>{items.length === 1 ? first.label : `${items.length} scheduled items`}</PrivateText>}
          meta={moneyDate(date)} trailing={items.length === 1 ? <CashEventTotal event={first}/> : undefined} onClick={() => setEventOn(date)}/>;
      })}</div>
    </MoneySection>}
    <div className="money-two-columns">
      <MoneySection title="What if…"><div className="v7-card money-list">
        {forecast.scenarios?.map(result => overview
          ? <ListRow key={result.key} title={<PrivateText>{result.label}</PrivateText>}
            value={<ForecastCeiling minor={result.amountMinor}/>} onOpen={() => setScenario(result.key)}/>
          : <MoneyRow key={result.key} title={<PrivateText>{result.label}</PrivateText>}
            trailing={<ForecastCeiling minor={result.amountMinor}/>} onClick={() => setScenario(result.key)}/>)}
        {overview ? <ListRow title="Add a purchase" leading={<Plus/>} onOpen={() => setPurchase(true)}/> :
          <MoneyRow title="Add a purchase" leading={<Plus/>} onClick={() => setPurchase(true)}/>}
      </div></MoneySection>
      <MoneySection title="Forecast assumptions"><div className="v7-card money-stack">
        {overview && snapshot.mode === 'demo' ? <p>Spending is simulated, and income may arrive after the forecast ends.</p> : <>
          {!!forecast.assumptions.length && <ul className="money-evidence-list">{forecast.assumptions.map(assumption => <li key={assumption}><PrivateText>{assumption}</PrivateText></li>)}</ul>}
          <p className="money-meta"><PrivateText>{forecast.calibration.note}</PrivateText></p>
        </>}
        <Link className="money-action" to="/money/settings">Money settings</Link>
      </div></MoneySection>
    </div>
  </>;
  return <div className="money-stack money-forecast-detail">
    <section className={overview ? 'money-answer-chart' : 'v7-card money-outlook money-forecast-chart-card'}>
      <header className="money-between">
        <h2>{overview ? 'Cash forecast' : `Cash until ${moneyDate(forecast.horizonOn)}`}</h2>
        <span className="money-chip" data-tone="accent">{hasConfidence ? `${certainty}% · ${labels[certainty]}` : 'Conservative estimate'}</span>
      </header>
      <FanChart chart={chart} onEvent={overview ? undefined : setEventOn} onDay={overview ? setEventOn : undefined}/>
      {hasConfidence && !hasRanges && !forecast.points[0]?.explanation && <p className="money-meta">
        The saved forecast shows the daily estimate. The next forecast will include a range for the selected confidence level.
      </p>}
      {overview && selected && certainty === snapshot.settings.certainty &&
        <ForecastBreakdown snapshot={snapshot} amountMinor={selected.amountMinor} certainty={certainty} chart={chart}/>}
    </section>
    {overview ? <>
      {afterChart}
      <details className="money-answer-forecast-details" open={hash === '#forecast-confidence' || undefined}>
        <summary>Forecast details</summary>
        <div className="money-stack">{details}</div>
      </details>
    </> : details}
    {eventOn && <ForecastSheet v8={overview} open title={overview ? `Cash on ${moneyDate(eventOn)}` : `Cash events on ${moneyDate(eventOn)}`} onClose={() => setEventOn(null)}>
      <div className="money-stack">
        {day && <dl className="money-answer-day">
          {day.expected !== undefined && <div><dt>{day.delayed === undefined ? 'Projected cash' : 'Income on time'}</dt><dd><Amount minor={day.expected} detail={day.expected % 100 !== 0}/></dd></div>}
          {day.delayed !== undefined && <div><dt>Income delayed</dt><dd><Amount minor={day.delayed} detail={day.delayed % 100 !== 0}/></dd></div>}
          {day.range && <div><dt>{certainty}% range{day.delayed === undefined ? '' : ', on time'}</dt>
            <dd><Amount minor={day.range.lowMinor}/> to <Amount minor={day.range.highMinor}/></dd></div>}
          {day.delayedRange && <div><dt>{certainty}% range, delayed</dt>
            <dd><Amount minor={day.delayedRange.lowMinor}/> to <Amount minor={day.delayedRange.highMinor}/></dd></div>}
          <div><dt>Reserve</dt><dd><Amount minor={chart.reserveMinor} detail={chart.reserveMinor % 100 !== 0}/></dd></div>
          {cashBelowReserve(day, chart.reserveMinor) && <div><dt>Reserve status</dt><dd>Below reserve</dd></div>}
        </dl>}
        {overview && !day && <p>Amounts hidden</p>}
        {overview && !events.length && <p className="money-meta">No scheduled cash events.</p>}
        {events.map(event => {
          const title = <PrivateText>{event.label}</PrivateText>;
          const detail = event.cardDue ? 'Already included in available cash' : event.dueOn ? `Originally due ${moneyDate(event.dueOn)}` : undefined;
          const value = <CashEventTotal event={event}/>;
          return overview ? <ListRow key={event.id} title={title} subtitle={detail} value={value}/> :
            <MoneyRow key={event.id} title={title} meta={detail} trailing={value}/>;
        })}
        <MoneyLink to="/money/bills">Open bills &amp; dues</MoneyLink>
      </div>
    </ForecastSheet>}
    {scenarioResult && <ForecastSheet v8={overview} open title={<PrivateText>{scenarioResult.label}</PrivateText>} onClose={() => setScenario(null)}>
      <MoneyFigure label="Scenario safe to spend" fact={{ value: spendingCeilingText(scenarioResult.amountMinor), unit: 'INR_minor', grade: forecast.grade,
        asOf: forecast.asOf, basis: [`${forecast.engine} forecast`, 'Same starting balances and forecast horizon'], note: 'This scenario leaves your ledger and default forecast intact.' }}/>
    </ForecastSheet>}
    {purchase && <ForecastSheet v8={overview} open title="Add a purchase" onClose={closePurchase}>
      <form className="money-form" onSubmit={check}>
        <Field autoFocus inputMode="decimal" label="Amount (₹)" value={amount} onChange={event => { setAmount(event.target.value); setChecked(null); }} required/>
        {whatIf && <p>Safe to spend after this purchase <strong><ForecastCeiling minor={whatIf.afterMinor}/></strong>{hasConfidence && ` at ${certainty}% confidence`}.</p>}
        <Button type="submit" variant="primary" disabled={amountMinor == null || amountMinor <= 0 || !selected}>Check purchase</Button>
      </form>
    </ForecastSheet>}
  </div>;
}
