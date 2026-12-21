import {useState, type FormEvent} from 'react'
import {isFlagOn} from '../../flags'
import {WorkflowChoice} from './WorkflowChoice'
import {goalMeasures as measures, type GoalMeasureId, type RunSource} from '../../data/habits/registry'
import type {Binding, Condition, Rule} from '../../habits/rules'
import {bindRule, comparisons, editableRule, inputTarget, newGoalRule, parseTarget, sourceNames} from './model'
import type {GoalItem, GoalMeta} from './store'

const days = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat']
function leaf(binding: Binding): Condition {
  const unit = measures[binding.measure].unit
  return {op: unit === 'seconds' ? 'duration' : unit === 'count' ? 'count' : 'sum', alias: binding.alias,
    unit, compare: 'gte', target: unit === 'seconds' ? 60 : unit === 'minor_inr' ? 100 : 1}
}
function ConditionFields({node, bindings, change, replaceBinding, addBinding, depth = 0}: {
  node: Condition; bindings: readonly Binding[]; change(value: Condition): void;
  replaceBinding(alias: string, measure: GoalMeasureId, source?: RunSource): Binding; addBinding(): Binding; depth?: number;
}) {
  if ('children' in node) return <fieldset className="habit-group">
    <legend>Condition group</legend>
    <label>Match<select value={node.op} onChange={event => change({...node, op: event.target.value as 'all'|'any'})}>
      <option value="all">All conditions</option><option value="any">Any condition</option>
    </select></label>
    {node.children.map((child, index) => <div className="habit-condition" key={index}>
      <ConditionFields node={child} bindings={bindings} depth={depth + 1} replaceBinding={replaceBinding} addBinding={addBinding}
        change={value => change({...node, children: node.children.map((entry, at) => at === index ? value : entry)})}/>
      {node.children.length > 1 && <button type="button" onClick={() => change({...node, children: node.children.filter((_, at) => at !== index)})}>Remove condition {index + 1}</button>}
    </div>)}
    <div className="habit-actions">
      <button type="button" disabled={bindings.length >= 32} onClick={() => change({...node, children: [...node.children, leaf(addBinding())]})}>Add condition</button>
      {depth < 8 && <button type="button" disabled={bindings.length >= 32} onClick={() => change({...node,
        children: [...node.children, {op: 'any', children: [leaf(addBinding())]}]})}>Add group</button>}
    </div>
  </fieldset>
  if (node.op === 'custom') return <fieldset><legend>Custom calculation</legend>
    <p>Approved totals only: {node.aliases.join(', ')}. A failed or unavailable calculation remains Unknown.</p>
    <label>Calculation source<textarea value={node.source} onChange={event => change({...node, source: event.target.value})}/></label>
  </fieldset>
  if (node.op === 'ordered') return <fieldset><legend>Ordered events</legend>
    <p>{node.first} then {node.second}. This needs separately approved event access; a total cannot supply event timing.</p>
    <label>Within minutes<input type="number" min="1" value={node.withinMs / 60_000} onChange={event => change({...node, withinMs: Number(event.target.value) * 60_000})}/></label>
    <label>At least<input type="number" min="1" max="500" value={node.atLeast} onChange={event => change({...node, atLeast: Number(event.target.value)})}/></label>
  </fieldset>
  const binding = bindings.find(value => value.alias === node.alias)!
  return <div className="habit-fields">
    <label>Activity<select value={binding.measure} onChange={event => {
      const next = replaceBinding(binding.alias, event.target.value as GoalMeasureId)
      // The same-unit input keeps its edited value. Keep its target and comparison with it.
      if (measures[next.measure].unit !== node.unit) change(leaf(next))
    }}>
      {Object.entries(measures).filter(([id, value]) => value.unit !== 'boolean' &&
        (id !== 'run.summary' || binding.measure === id || isFlagOn('workflows'))).map(([id]) =>
        <option value={id} key={id}>{sourceNames[id as GoalMeasureId]}</option>)}
    </select></label>
    {binding.measure === 'run.summary' && <WorkflowChoice source={binding.source}
      choose={source => replaceBinding(binding.alias,'run.summary',source)}/>}
    <label>Target direction<select value={node.compare} onChange={event => change({...node, compare: event.target.value as typeof node.compare})}>
      {Object.entries(comparisons).map(([value, label]) => <option value={value} key={value}>{label}</option>)}
    </select></label>
    <label>Target {node.unit === 'seconds' ? '(minutes)' : node.unit === 'minor_inr' ? '(rupees)' : '(entries)'}
      <input key={`${node.alias}:${node.unit}`} inputMode="decimal" required defaultValue={inputTarget(node.target, node.unit)} onChange={event => {
        try { const target = parseTarget(event.target.value, node.unit); event.target.setCustomValidity(''); change({...node, target}) }
        catch (error) { event.target.setCustomValidity((error as Error).message) }
      }}/>
    </label>
    {measures[binding.measure].required_grant !== 'owner' && <p>Requires a positively available, separately approved device source. It remains Unknown here until that source is available.</p>}
  </div>
}

export function RuleBuilder({item, onSave, onDraft, onCancel}: {
  item?: GoalItem; onSave(rule: Rule, meta: GoalMeta, version: number): Promise<void>;
  onDraft(rule: Rule, meta: GoalMeta, version: number): void; onCancel(): void;
}) {
  const [rule, setRule] = useState<Rule>(() => item?.draft?.rule ?? editableRule(item?.revisions ?? []) ??
    newGoalRule(crypto.randomUUID(), Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'))
  const [details, setDetails] = useState<GoalMeta>(item?.draft?.meta ?? item?.meta ?? {name: '', today: false, archived: false})
  const [message, setMessage] = useState(''), [busy, setBusy] = useState(false)
  const version = item?.draft?.baseVersion ?? item?.revisions.at(-1)?.version ?? 0
  // Keep every update from a single click (binding then condition) in React's update queue.
  function replaceBinding(alias: string, measure: GoalMeasureId, source?: RunSource): Binding {
    const value: Binding = measure === 'run.summary' ?
      {alias, digest: '0'.repeat(64), measure, mode: 'total', source: source ?? {task:'',plan:'',revision:0}} :
      {alias, digest: '0'.repeat(64), measure, mode: 'total'}
    setRule(current => ({...current, bindings: current.bindings.map(entry => entry.alias === alias ? value : entry)}))
    return value
  }
  function addBinding(): Binding {
    const value: Binding = {alias: 'm' + crypto.randomUUID().replaceAll('-', ''), digest: '0'.repeat(64), measure: 'manual.checkins', mode: 'total'}
    setRule(current => ({...current, bindings: [...current.bindings, value]})); return value
  }
  async function submit(event: FormEvent) {
    event.preventDefault(); setBusy(true); setMessage('')
    try { await onSave(await bindRule(rule), details, version) }
    catch (error) { setMessage((error as Error).message) }
    finally { setBusy(false) }
  }
  return <form className="habit-builder" onSubmit={submit}>
    <h2>{item ? 'Edit goal' : 'New goal'}</h2>
    <label>Goal name<input value={details.name} maxLength={80} required onChange={event => setDetails({...details, name: event.target.value})}/></label>
    <div className="habit-fields">
      <label>Window<select value={rule.cycle.kind} onChange={event => setRule({...rule, cycle: event.target.value === 'week' ? {kind: 'week', startsOn: 1} : event.target.value === 'rolling' ? {kind: 'rolling', days: 7} : {kind: 'day'}})}>
        <option value="day">Daily</option><option value="week">Weekly</option><option value="rolling">Rolling days</option>
      </select></label>
      {rule.cycle.kind === 'week' && <label>Week begins<select value={rule.cycle.startsOn} onChange={event => setRule({...rule, cycle: {kind: 'week', startsOn: Number(event.target.value)}})}>
        {days.map((day, index) => <option key={day} value={index}>{day}</option>)}
      </select></label>}
      {rule.cycle.kind === 'rolling' && <label>Rolling days<input type="number" min="1" max="31" value={rule.cycle.days} onChange={event => setRule({...rule, cycle: {kind: 'rolling', days: Number(event.target.value)}})}/></label>}
      <label>Time zone<input value={rule.zone} required maxLength={64} onChange={event => setRule({...rule, zone: event.target.value})}/></label>
      <label>Day starts (hour)<input type="number" min="0" max="23" value={rule.rolloverHour} onChange={event => setRule({...rule, rolloverHour: Number(event.target.value)})}/></label>
    </div>
    <fieldset><legend>Eligible days</legend><div className="habit-actions">{days.map((day, index) => <label key={day}>
      <input type="checkbox" checked={rule.eligibleDays.includes(index)} onChange={event => setRule({...rule, eligibleDays: event.target.checked ? [...rule.eligibleDays, index].sort() : rule.eligibleDays.filter(value => value !== index)})}/>{day}
    </label>)}</div></fieldset>
    <ConditionFields node={rule.condition} bindings={rule.bindings} change={condition => setRule(current => ({...current, condition}))}
      replaceBinding={replaceBinding} addBinding={addBinding}/>
    <label><input type="checkbox" checked={details.today} onChange={event => setDetails({...details, today: event.target.checked})}/>Show an optional row in Today on this device</label>
    <p>Names, Today preferences and drafts stay on this device. Saved rules belong to your account. Changes to an existing rule take effect in its next eligible period; past results keep their rule version.</p>
    {message && <p role="alert">{message}</p>}
    <div className="habit-actions"><button type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save goal'}</button>
      <button type="button" disabled={busy} onClick={async event => {
        // The rule retains the last valid target while the owner edits the input.
        setMessage('')
        if (!event.currentTarget.form?.reportValidity()) return
        try { onDraft(await bindRule(rule), details, version); setMessage('Draft saved on this device. It has not changed your account goal.') }
        catch (error) { setMessage((error as Error).message) }
      }}>Save draft on device</button>
      <button type="button" disabled={busy} onClick={onCancel}>Back to goals</button></div>
  </form>
}
