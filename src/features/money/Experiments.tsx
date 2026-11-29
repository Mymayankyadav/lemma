import { Plus, Scale } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import type { MoneyExperiment, MoneySnapshot } from '../../data/money/contract';
import { makeMoneyCommand } from '../../data/money/value';
import { Button, Sheet } from '../../ui/v7/components';
import { Amount, Grade, MoneyEmpty, MoneyError, MoneyLink, MoneyRow, MoneySection, PrivateText, ShowAmounts } from './components';
import { useMoneyAction } from './actions';
import { formText, SelectField } from './forms';
import { moneyDate } from './format';

type Design = Pick<MoneyExperiment, 'policyId' | 'design' | 'metric'>;
const designs = { before_after: 'Before and after', abab: 'Alternating weeks' };
const metrics = { category_spend: 'Category spending', purchase_count: 'Number of purchases' };

export function Experiments({ snapshot }: { snapshot: MoneySnapshot }) {
  const [editing, setEditing] = useState(false), [confirming, setConfirming] = useState<Design | null>(null);
  const [stop, setStop] = useState<MoneyExperiment | null>(null);
  const action = useMoneyAction();
  const experiments = snapshot.experiments ?? [];
  const available = snapshot.policies.filter(policy => policy.enabled && policy.effect === 'warn' && !experiments.some(row => row.policyId === policy.id && row.status === 'running'));
  const policy = (id: string) => snapshot.policies.find(row => row.id === id)?.label ?? 'Money rule';

  function propose(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); const form = new FormData(event.currentTarget);
    const policyId = formText(form, 'policyId'), design = formText(form, 'design'), metric = formText(form, 'metric');
    if (!available.some(row => row.id === policyId) || !Object.hasOwn(designs, design) || !Object.hasOwn(metrics, metric)) {
      action.setError('Choose an eligible rule, design and measure.'); return;
    }
    action.setError(null); setEditing(false); setConfirming({ policyId, design: design as Design['design'], metric: metric as Design['metric'] });
  }
  async function start() {
    if (!confirming) return;
    const result = await action.doCommand(makeMoneyCommand('money_experiments', 'start', confirming), { label: 'Experiment started' });
    if (result) setConfirming(null);
  }
  async function finish() {
    if (!stop) return;
    const result = await action.doCommand(makeMoneyCommand('money_experiments', 'stop', {}, stop.id, stop.version), { label: 'Experiment stopped' });
    if (result) setStop(null);
  }

  return <div className="money-stack"><div className="money-between"><ShowAmounts/><Button disabled={!available.length} onClick={() => { action.setError(null); setEditing(true); }}><Plus size={17} aria-hidden="true"/> Start experiment</Button></div>
    {!available.length && !experiments.length && <p className="money-meta">Set up an advisory rule before starting an experiment. Protected limits stay in place.</p>}
    {experiments.length ? experiments.map(experiment => <MoneySection title={<PrivateText>{policy(experiment.policyId)}</PrivateText>} key={experiment.id}><div className="v7-card money-list">
      <MoneyRow leading={<Scale/>} title={designs[experiment.design]} meta={`${metrics[experiment.metric]} · ${experiment.status}`}/>
      <MoneyRow title="Observation period" meta={`${moneyDate(experiment.startedOn)}${experiment.stoppedOn ? ` to ${moneyDate(experiment.stoppedOn)}` : ' onwards'}`}/>
      {experiment.result && experiment.metric === 'category_spend' ? <MoneyRow title="Estimated change" meta={<><Amount minor={experiment.result.lowMinor} signed/> to <Amount minor={experiment.result.highMinor} signed/> · <Grade grade="estimated"/></>}
        trailing={<Amount minor={experiment.result.estimateMinor} signed/>}/>
        : <MoneyRow title="Effect pending" meta="The estimate needs enough completed observations."/>}
      {experiment.status === 'running' && <Button variant="ghost" onClick={() => { action.setError(null); setStop(experiment); }}>Stop experiment</Button>}
    </div></MoneySection>) : <MoneyEmpty title="No experiments yet" action={<MoneyLink to="/money/rules">See rules</MoneyLink>}>Measure how an advisory rule affects spending in your own ledger.</MoneyEmpty>}
    {editing && <Sheet open title="New experiment" onClose={() => setEditing(false)} className="money-sheet">
      <form className="money-form" onSubmit={propose}>
        <SelectField name="policyId" label="Advisory rule" required><option value="">Choose rule</option>{available.map(row => <option key={row.id} value={row.id}>{row.label}</option>)}</SelectField>
        <SelectField name="design" label="Design" defaultValue="before_after"><option value="before_after">Before and after</option><option value="abab">Alternating weeks</option></SelectField>
        <SelectField name="metric" label="Measure" defaultValue="category_spend"><option value="category_spend">Category spending</option><option value="purchase_count">Number of purchases</option></SelectField>
        {action.error && <MoneyError>{action.error}</MoneyError>}<Button variant="primary" type="submit">Review experiment</Button>
      </form>
    </Sheet>}
    {confirming && <Sheet open title="Start this experiment?" onClose={() => { if (!action.busy) setConfirming(null); }} className="money-sheet" surfaceRole="S5">
      <div className="money-stack"><p><PrivateText>{policy(confirming.policyId)}</PrivateText> · {designs[confirming.design]} · {metrics[confirming.metric]}</p>
        <p>You can stop at any time. Protected limits still apply.</p>{action.error && <MoneyError>{action.error}</MoneyError>}
        <Button variant="primary" loading={action.busy} onClick={() => void start()}>Start experiment</Button></div>
    </Sheet>}
    {stop && <Sheet open title="Stop this experiment?" onClose={() => { if (!action.busy) setStop(null); }} className="money-sheet" surfaceRole="S5">
      <div className="money-stack"><p>Observations recorded so far will remain in the history.</p>{action.error && <MoneyError>{action.error}</MoneyError>}
        <Button variant="primary" loading={action.busy} onClick={() => void finish()}>Stop experiment</Button></div>
    </Sheet>}
  </div>;
}
