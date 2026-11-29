import { Plus } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { purchaseWhatIf } from '../../../supabase/functions/_shared/money/forecast';
import type { MoneySnapshot } from '../../data/money/contract';
import { Button, Field, Segmented, Sheet } from '../../ui/v7/components';
import { Amount, Grade, MoneyEmpty, MoneyFigure, MoneyLink, MoneyRow, MoneySection, PrivateText } from './components';
import { FanChart } from './FanChart';
import { moneyDate, parseRupees } from './format';
import { chartFromSnapshot } from './Overview';

const levels = { 90: 'Comfortable 90%', 95: 'Careful 95%', 99: 'Very careful 99%' } as const;

export function Forecast({ snapshot }: { snapshot: MoneySnapshot }) {
  const [certaintyLabel, setCertainty] = useState<string>(levels[snapshot.settings.certainty]);
  const [purchase, setPurchase] = useState(false);
  const [amount, setAmount] = useState('');
  const [checked, setChecked] = useState<number | null>(null);
  const [scenario, setScenario] = useState<string | null>(null);
  const forecast = snapshot.forecast;
  const chart = chartFromSnapshot(snapshot);
  if (!forecast || !chart) return <MoneyEmpty title="No cash forecast yet" action={<MoneyLink to="/money/accounts">Check accounts</MoneyLink>}>
    Confirm your liquid balances and upcoming commitments to see how much you can spend.
  </MoneyEmpty>;

  const selected = forecast.safeToSpend.find(bound => levels[bound.certainty] === certaintyLabel);
  const scenarioResult = forecast.scenarios?.find(result => result.key === scenario);
  const amountMinor = parseRupees(amount);
  const whatIf = checked !== null && selected ? purchaseWhatIf({ safeToSpendMinor: selected.amountMinor, amountMinor: checked }) : null;
  function check(event: FormEvent) {
    event.preventDefault();
    if (amountMinor !== null && amountMinor > 0) setChecked(amountMinor);
  }
  function closePurchase() { setPurchase(false); setAmount(''); setChecked(null); }

  return <div className="money-stack">
    <p className="money-meta">Cash until {moneyDate(forecast.horizonOn)} · {chart.points.every(point => point.q25 != null && point.q75 != null) ? '50% and 90% ranges' : '90% range'}</p>
    <FanChart chart={chart} large/>
    <MoneySection title="How sure should Lemma be?">
      <Segmented label="Certainty" options={Object.values(levels)} value={certaintyLabel} onChange={setCertainty}/>
      <div className="money-figures money-certainty-figures">
        {forecast.safeToSpend.map(bound => <div key={bound.certainty} className="money-certainty-tile" data-selected={levels[bound.certainty] === certaintyLabel || undefined}>
          <MoneyFigure label={`${bound.certainty}% safe to spend`} fact={{ value: bound.amountMinor, unit: 'INR_minor', grade: forecast.grade,
            asOf: forecast.asOf, basis: [`${forecast.engine === 'advanced' ? 'Advanced' : 'Simple'} cash forecast`], note: 'After protecting your reserve.' }}/>
        </div>)}
      </div>
    </MoneySection>
    <div className="money-two-columns">
      <MoneySection title="What if…"><div className="v7-card money-list">
        {forecast.scenarios?.map(result => <MoneyRow key={result.key} title={<PrivateText>{result.label}</PrivateText>}
          trailing={<Amount minor={result.amountMinor}/>} onClick={() => setScenario(result.key)}/>)}
        <MoneyRow title="Add a purchase" leading={<Plus/>} onClick={() => setPurchase(true)}/>
      </div></MoneySection>
      <MoneySection title="Why the range"><div className="v7-card money-stack">
        {forecast.assumptions.length ? <ul className="money-evidence-list">{forecast.assumptions.map(assumption => <li key={assumption}><PrivateText>{assumption}</PrivateText></li>)}</ul>
          : <p>Cash can change when the amount or timing of income and spending differs from this projection.</p>}
        <Link className="money-action" to="/money/settings">{forecast.engine === 'advanced' ? 'Advanced' : 'Simple'} engine settings</Link>
        <div className="money-wrap"><Grade grade={forecast.calibration.status === 'degraded' ? 'stale' : 'estimated'} learning={forecast.calibration.status === 'learning'}/>
          <p className="money-meta"><PrivateText>{forecast.calibration.note}</PrivateText></p></div>
      </div></MoneySection>
    </div>
    {scenarioResult && <Sheet open title={<PrivateText>{scenarioResult.label}</PrivateText>} onClose={() => setScenario(null)} className="money-sheet">
      <MoneyFigure label="Scenario safe to spend" fact={{ value: scenarioResult.amountMinor, unit: 'INR_minor', grade: forecast.grade,
        asOf: forecast.asOf, basis: [`${forecast.engine} forecast`, 'Same starting balances and forecast horizon'], note: 'This scenario leaves your ledger and default forecast intact.' }}/>
    </Sheet>}
    {purchase && <Sheet open title="Add a purchase" onClose={closePurchase} className="money-sheet">
      <form className="money-form" onSubmit={check}>
        <Field autoFocus inputMode="decimal" label="Amount (₹)" value={amount} onChange={event => { setAmount(event.target.value); setChecked(null); }} required/>
        {whatIf && <p>Safe to spend after this purchase <strong><Amount minor={whatIf.afterMinor}/></strong> at {selected?.certainty}% certainty.</p>}
        <Button type="submit" variant="primary" disabled={amountMinor == null || amountMinor <= 0 || !selected}>Check purchase</Button>
      </form>
    </Sheet>}
  </div>;
}
