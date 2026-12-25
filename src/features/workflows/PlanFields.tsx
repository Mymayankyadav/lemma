import type {ReactNode} from 'react'
import {CalendarClock, Hand, Plus, ShieldCheck, SlidersHorizontal} from 'lucide-react'
import type {PlanResource, PlanRevision, PlanTrigger} from '../../contracts'
import {GoalChoice} from './GoalChoice'
import {Count, Name, Ports, Select} from './Fields'
import {Act, Fold, span, startName} from './Look'
import {resource, title, type Change} from './outline'

type Props = {plan: PlanRevision; change: Change; inputs?: ReactNode}
const weekdays = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
const policies = ['skip', 'keep_one'] as const

function time(minutes: number) {
  return String(Math.floor(minutes / 60)).padStart(2, '0') + ':' + String(minutes % 60).padStart(2, '0')
}

function Trigger({plan, change}: Props) {
  const t = plan.trigger
  const set = (trigger: PlanTrigger) => change({...plan, trigger})
  function select(kind: PlanTrigger['kind']) {
    const rules = {active: 'skip', missed: 'skip'} as const
    if (kind === 'manual') return set({kind})
    if (kind === 'calendar') return set({kind, ...rules, zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      weekdays: [1,2,3,4,5], minute_of_day: 540, latest_minute: 555})
    const existing = plan.resources.find(r => r.kind === kind)
    const item = existing ?? resource(kind + '_source', kind)
    const alias = item.alias
    change({...plan, resources: existing ? plan.resources : [...plan.resources, item], trigger:
      kind === 'goal' ? {kind, alias, transition: 'met', ...rules} : {kind, alias, ...rules}})
  }
  return <fieldset className="wf-form"><legend className="wf-hidden">Trigger</legend>
    <Select label="Start" options={['manual', 'calendar', 'goal', 'approved_event'] as const} value={t.kind} set={select}/>
    {t.kind === 'calendar' && <>
      <label>Time zone<input value={t.zone} maxLength={64} onChange={e => set({...t, zone: e.target.value})}/></label>
      <div className="workflow-fields">{weekdays.map((day, i) =>
        <label key={day}><input type="checkbox" checked={t.weekdays.includes(i + 1)} onChange={e => set({...t, weekdays:
          e.target.checked ? [...t.weekdays, i + 1] : t.weekdays.filter(d => d !== i + 1)})}/>{day}</label>)}</div>
      {(['minute_of_day', 'latest_minute'] as const).map(field =>
        <label key={field}>{field === 'minute_of_day' ? 'Start time' : 'Latest start'}
          <input type="time" value={time(t[field])} onChange={e => {
            if (e.target.value) set({...t, [field]: e.target.valueAsNumber / 60_000})
          }}/>
        </label>)}
    </>}
    {(t.kind === 'goal' || t.kind === 'approved_event') &&
      <Select label="Trigger resource" options={plan.resources.filter(r => r.kind === t.kind).map(r => r.alias)}
        value={t.alias} set={alias => set({...t, alias})}/>}
    {t.kind === 'goal' && <GoalChoice plan={plan} change={change}/>}
    {t.kind === 'goal' && <Select label="Transition" value={t.transition} options={['met','missed'] as const}
      set={transition => set({...t, transition})}/>}
    {t.kind !== 'manual' && <>
      <Select label="Already active" options={policies} value={t.active} set={active => set({...t, active})}/>
      <Select label="Missed start" options={policies} value={t.missed} set={missed => set({...t, missed})}/>
      <p className="wf-support">Publishing leaves this trigger paused. Enable it separately in Saved.</p>
    </>}
  </fieldset>
}

export function PlanFields({plan, change, inputs}: Props) {
  const parts = plan.input_schema.length + plan.output_schema.length + plan.resources.length
  return <div className="wf-rows">
    <Fold icon={plan.trigger.kind === 'manual' ? Hand : CalendarClock} name="Trigger" detail={startName(plan)} value="Edit">
      <Trigger plan={plan} change={change}/></Fold>
    <Fold icon={ShieldCheck} name="Inputs, results and resources" value={parts || 'None'}>
      <p className="wf-support">Use short names starting with a letter. Enter references only. A reference cannot authorize access.</p>
      <fieldset className="wf-form"><legend>Inputs</legend>
        <Ports label="Input" value={plan.input_schema} set={input_schema => change({...plan, input_schema})}/>
        {inputs}
      </fieldset>
      <fieldset className="wf-form"><legend>Results</legend>
        <Ports label="Result" value={plan.output_schema} set={output_schema => change({...plan, output_schema})}/>
        <p className="wf-support">Bind every result by name and type at the end of each path.</p>
      </fieldset>
      {plan.resources.map((r, i) => {
        const set = (next: PlanResource) => change({...plan, resources: plan.resources.map((item, j) => j === i ? next : item)})
        return <fieldset key={i} className="wf-form"><legend>Resource {i + 1}</legend>
          <Name label="Alias" value={r.alias} set={alias => set({...r, alias})}/>
          <Select label="Kind" options={['tab','file','workspace','signal','agent','approved_event','goal'] as const}
            value={r.kind} set={kind => set({...r, kind})}/>
          <Name label="Grant reference" value={r.grant_ref} set={grant_ref => set({...r, grant_ref})}/>
          <Count label="Version" value={r.version} set={version => set({...r, version})}/>
          <Ports label="Port" value={r.ports} set={ports => set({...r, ports})}/>
          <Act look="quiet" onClick={() => change({...plan, resources: plan.resources.filter(v => v !== r)})}>
            Remove resource {i + 1}
          </Act>
        </fieldset>
      })}
      {plan.resources.length < 32 && <Act icon={Plus} onClick={() => change({...plan,
        resources: [...plan.resources, resource('resource' + (plan.resources.length + 1), 'tab')]})}>Add resource</Act>}
    </Fold>
    <Fold icon={SlidersHorizontal} name="Limits and failure policies"
      detail={'Up to ' + plan.budgets.steps + ' steps · ' + span(plan.budgets.deadline_ms)} value="Edit">
      <div className="workflow-fields">
        {Object.entries(plan.budgets).map(([key, amount]) =>
          <Count key={key} label={title(key)} value={amount} set={next => change({...plan, budgets: {...plan.budgets, [key]: next}})}/>)}
      </div>
      <Select label="Missing input" value={plan.on_missing} options={['pause','fail'] as const}
        set={on_missing => change({...plan, on_missing})}/>
      <Select label="Operation failed" value={plan.on_failure} options={['pause','fail'] as const}
        set={on_failure => change({...plan, on_failure})}/>
    </Fold>
  </div>
}
