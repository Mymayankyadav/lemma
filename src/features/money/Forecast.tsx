import { CalendarDays, Plus } from 'lucide-react';
import { useEffect, useId, useState, type FormEvent } from 'react';
import { Link, useLocation } from 'react-router';
import { cashConfidenceLevels, purchaseWhatIf, type CashConfidence } from '../../../supabase/functions/_shared/money/forecast';
import type { MoneySnapshot } from '../../data/money/contract';
import { makeMoneyCommand } from '../../data/money/value';
import { Button, Field, Sheet } from '../../ui/v7/components';
import { useMoneyAction } from './actions';
import { Amount, MoneyEmpty, MoneyFigure, MoneyLink, MoneyRow, MoneySection, PrivateText, useMoneyPrivacy } from './components';
import { CashEventTotal, FanChart } from './FanChart';
import { ForecastBreakdown } from './ForecastBreakdown';
import { chartFromSnapshot, currentForecast } from './forecastPresentation';
import { moneyDate, parseRupees } from './format';

const labels = { 90: 'Relaxed', 95: 'Careful', 99: 'Strict' } as const;

export function Forecast({ snapshot }: { snapshot: MoneySnapshot }) {
  const [preview, setPreview] = useState<CashConfidence | null>(null);
  const certainty = preview ?? snapshot.settings.certainty;
  const [purchase, setPurchase] = useState(false);
  const [amount, setAmount] = useState('');
  const [checked, setChecked] = useState<number | null>(null);
  const [scenario, setScenario] = useState<string | null>(null);
  const [eventOn, setEventOn] = useState<string | null>(null);
  const { hash } = useLocation();
  const { hidden } = useMoneyPrivacy();
  const confidenceName = useId();
  const action = useMoneyAction();
  const forecast = currentForecast(snapshot);
  const chart = chartFromSnapshot(snapshot, certainty);
  const chartReady = chart !== null;
  useEffect(() => {
    if (hash === '#forecast-confidence' && chartReady) document.getElementById('forecast-confidence')?.scrollIntoView();
  }, [hash, chartReady]);

  if (!forecast || !chart) return <MoneyEmpty title="No current cash forecast" action={<MoneyLink to="/money/accounts">Check accounts</MoneyLink>}>
    Confirm balances and upcoming commitments to update the forecast. <Link to="/money/settings">Money settings</Link>
  </MoneyEmpty>;

  const allowanceAvailable = snapshot.safeToSpend?.value != null;
  const selected = allowanceAvailable ? forecast.safeToSpend.find(bound => bound.certainty === certainty) : undefined;
  const scenarioResult = forecast.scenarios?.find(result => result.key === scenario);
  const events = chart.events.filter(event => event.date === eventOn);
  const dates = [...new Set(chart.events.map(event => event.date))];
  const amountMinor = parseRupees(amount);
  const whatIf = checked !== null && selected ? purchaseWhatIf({ safeToSpendMinor: selected.amountMinor, amountMinor: checked }) : null;
  const hasConfidence = forecast.engine === 'advanced';
  const hasRanges = chart.points.some(point => point.range || point.delayedRange);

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

  return <div className="money-stack money-forecast-detail">
    <p className="money-meta">Cash until {moneyDate(forecast.horizonOn)}{hasConfidence ? ` · ${certainty}% confidence target` : ' · Conservative estimate'}</p>
    <FanChart chart={chart} onEvent={setEventOn}/>
    {hasConfidence && !hasRanges && !forecast.points[0]?.explanation && <p className="money-meta">
      The saved forecast shows the daily estimate. The next forecast will include a range for the selected confidence level.
    </p>}
    <fieldset className="money-forecast-confidence">
      <legend id="forecast-confidence">How careful should Lemma be?</legend>
      <div className="money-forecast-levels">
        {cashConfidenceLevels.map(level => {
          const bound = forecast.safeToSpend.find(item => item.certainty === level);
          const valueId = `${confidenceName}-${level}`;
          return <label key={level} className="money-forecast-level">
            <input type="radio" name={confidenceName} aria-label={`${labels[level]} ${level}%`} aria-describedby={valueId}
              checked={level === certainty} onChange={() => setPreview(level)} disabled={!bound}/>
            <span className="money-forecast-level-copy">
              <span>{labels[level]}</span>
              <strong id={valueId}><Amount minor={allowanceAvailable ? bound?.amountMinor : null}/></strong>
              <span>{level}%</span>
            </span>
          </label>;
        })}
      </div>
      <p className="money-meta">{hasConfidence ? <>Higher confidence protects your <Amount minor={chart.reserveMinor}/> reserve against a wider range of outcomes and can leave less to spend now.</> :
        'The current forecast uses one conservative estimate at all three levels.'}</p>
      {!allowanceAvailable && <p className="money-meta">Confirm your balances and add spending history to calculate a spending limit.</p>}
      {hasConfidence && <p className="money-meta">The chart shows daily cash. The spending limit uses each path’s lowest cash through its forecast horizon, including dips during the day.
        {chart.decision?.simpleLimit && ' The conservative cash estimate sets this limit.'}</p>}
      {!hidden && selected?.amountMinor === 0 && <p className="money-forecast-result">
        {chart.decision?.reason === 'timing' ? `With ${chart.expectedIncome?.label ?? 'income'} delayed, cash reaches or falls below the reserve on ${moneyDate(chart.decision.date)}.` :
          chart.decision ? `The cash low reaches or falls below your reserve on ${moneyDate(chart.decision.date)}.` :
            'This cash estimate leaves no spending allowance above the reserve.'}
      </p>}
      {certainty !== snapshot.settings.certainty && <Button small onClick={() => void saveDefault()} loading={action.busy}>Use {labels[certainty]} by default</Button>}
      {action.error && <p role="alert" className="money-error">{action.error}</p>}
    </fieldset>
    {selected && <ForecastBreakdown snapshot={snapshot} amountMinor={selected.amountMinor} certainty={certainty}/>}
    {!!dates.length && <MoneySection title="Cash events">
      <div className="v7-card money-list">{dates.map(date => {
        const items = chart.events.filter(event => event.date === date);
        const first = items[0];
        return <MoneyRow key={date} leading={<CalendarDays/>} title={<PrivateText>{items.length === 1 ? first.label : `${items.length} scheduled items`}</PrivateText>}
          meta={moneyDate(date)} trailing={items.length === 1 ? <CashEventTotal event={first}/> : undefined} onClick={() => setEventOn(date)}/>;
      })}</div>
    </MoneySection>}
    <div className="money-two-columns">
      <MoneySection title="What if…"><div className="v7-card money-list">
        {forecast.scenarios?.map(result => <MoneyRow key={result.key} title={<PrivateText>{result.label}</PrivateText>}
          trailing={<Amount minor={result.amountMinor}/>} onClick={() => setScenario(result.key)}/>)}
        <MoneyRow title="Add a purchase" leading={<Plus/>} onClick={() => setPurchase(true)}/>
      </div></MoneySection>
      <MoneySection title="Forecast assumptions"><div className="v7-card money-stack">
        {!!forecast.assumptions.length && <ul className="money-evidence-list">{forecast.assumptions.map(assumption => <li key={assumption}><PrivateText>{assumption}</PrivateText></li>)}</ul>}
        <p className="money-meta"><PrivateText>{forecast.calibration.note}</PrivateText></p>
        <Link className="money-action" to="/money/settings">Money settings</Link>
      </div></MoneySection>
    </div>
    {eventOn && <Sheet open title={`Cash events on ${moneyDate(eventOn)}`} onClose={() => setEventOn(null)} className="money-sheet">
      <div className="money-stack">
        {events.map(event => <MoneyRow key={event.id} title={<PrivateText>{event.label}</PrivateText>}
          meta={event.cardDue ? 'Already included in available cash' : event.dueOn ? `Originally due ${moneyDate(event.dueOn)}` : undefined}
          trailing={<CashEventTotal event={event}/>}/>)}
        <MoneyLink to="/money/bills">Open bills &amp; dues</MoneyLink>
      </div>
    </Sheet>}
    {scenarioResult && <Sheet open title={<PrivateText>{scenarioResult.label}</PrivateText>} onClose={() => setScenario(null)} className="money-sheet">
      <MoneyFigure label="Scenario safe to spend" fact={{ value: scenarioResult.amountMinor, unit: 'INR_minor', grade: forecast.grade,
        asOf: forecast.asOf, basis: [`${forecast.engine} forecast`, 'Same starting balances and forecast horizon'], note: 'This scenario leaves your ledger and default forecast intact.' }}/>
    </Sheet>}
    {purchase && <Sheet open title="Add a purchase" onClose={closePurchase} className="money-sheet">
      <form className="money-form" onSubmit={check}>
        <Field autoFocus inputMode="decimal" label="Amount (₹)" value={amount} onChange={event => { setAmount(event.target.value); setChecked(null); }} required/>
        {whatIf && <p>Safe to spend after this purchase <strong><Amount minor={whatIf.afterMinor}/></strong>{hasConfidence && ` at ${certainty}% confidence`}.</p>}
        <Button type="submit" variant="primary" disabled={amountMinor == null || amountMinor <= 0 || !selected}>Check purchase</Button>
      </form>
    </Sheet>}
  </div>;
}
