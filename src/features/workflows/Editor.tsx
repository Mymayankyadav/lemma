import {useState} from 'react'
import type {PlanRevision} from '../../contracts'
import type {Values} from '../../workflows/interpreter'
import {Name, Select} from './Fields'
import {taskFilesOn, type InputContext} from '../../data/workflows/fileInputs'
import {FileInputs} from './FileInputs'
import {PlanFields} from './PlanFields'
import {Outline} from './StepList'
import {problem, title} from './outline'
import {preview, sampleValues, type Scenario} from './preview'

function Simulation({plan}: {plan: PlanRevision}) {
  const [scenario, setScenario] = useState<Scenario>('sample')
  const [samples, setSamples] = useState<Values>(() => sampleValues(plan.input_schema, scenario))
  const {trace, checkpoint, maximum} = preview(plan, scenario, samples)
  return <section aria-label="Simulation">
    <h3>Simulation</h3>
    <p>Sample values only. No resources, agents, approvals or schedules are contacted.</p>
    <Select label="Example" options={['sample','alternate','empty','unavailable'] as const}
      value={scenario} set={next => { setScenario(next); setSamples(sampleValues(plan.input_schema, next)) }}/>
    <div className="workflow-fields">
      {plan.input_schema.map(p => {
        const value = samples[p.name]
        const label = 'Sample ' + title(p.name)
        if (p.value_type === 'boolean') return <Select key={p.name} label={label}
          options={['yes', 'no', 'unknown'] as const} value={value === null ? 'unknown' : value ? 'yes' : 'no'}
          set={next => setSamples({...samples, [p.name]: next === 'unknown' ? null : next === 'yes'})}/>
        if (p.value_type !== 'number' && p.value_type !== 'text') return <p key={p.name}>{label} · {p.value_type}</p>
        return <label key={p.name}>{label} · {p.unit}
          <input value={String(value ?? '')} type={p.value_type === 'number' ? 'number' : 'text'} maxLength={120}
            onChange={e => setSamples({...samples, [p.name]: p.value_type === 'text' ? e.target.value :
              e.target.value ? Number(e.target.value) : null})}/>
        </label>
      })}
    </div>
    <p role="status">{title(checkpoint.status)} · {title(checkpoint.reason)} · {checkpoint.spent.steps} steps</p>
    <ol>{trace.map((step, i) => <li key={i}>
      {step.node_id}{step.choice === undefined ? '' : step.choice ? ' · If true' : ' · Otherwise'}
      {step.requests.length > 0 && ' · Requested ' + step.requests.join(', ')}
      {step.path.length > 0 && ' · Pass ' + step.path.map(pass => pass + 1).join(' / ')}
      {' · ' + step.at_ms + ' ms'}
    </li>)}</ol>
    <h4>Maximum cost</h4>
    <ul>{Object.entries(maximum).map(([key, amount]) => <li key={key}>{title(key)} · {amount}</li>)}</ul>
    {maximum.approvals > 0 && <p>Owner approval required before writing.</p>}
    {plan.resources.length > 0 && <p>Resource access requires a current grant at run time.</p>}
  </section>
}

type Props = {
  files?: InputContext
  value: PlanRevision
  change: (plan: PlanRevision) => void
  publish: () => void
  unavailable: string
  busy: boolean
  close: () => void
}

export function Editor({files, value, change, publish, unavailable, busy, close}: Props) {
  const [undo, history] = useState<PlanRevision[]>([])
  const [simulate, show] = useState(false)
  const issue = problem(value)
  const reason = issue?.message || unavailable
  function edit(next: PlanRevision) {
    history([...undo.slice(-49), value])
    show(false)
    change(next)
  }
  function restore() {
    const last = undo.at(-1)
    if (!last || busy) return
    history(undo.slice(0, -1))
    show(false)
    change(last)
  }

  return <section aria-label="Workflow editor" onKeyDown={event => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z' &&
        !(event.target instanceof HTMLInputElement)) { event.preventDefault(); restore() }
  }}>
    <h2>Draft · v{value.revision}</h2>
    {busy && <p role="status">Publishing this revision. Editing will resume after the task responds.</p>}
    <fieldset disabled={busy}>
      <legend>Plan</legend>
      <button type="button" onClick={close}>Back to library</button>
      {value.revision > 1 ? <strong>{title(value.plan_id)}</strong> :
        <Name label="Workflow name" value={value.plan_id} set={plan_id => edit({...value, plan_id})}/>}
      <p>Use letters, numbers, underscores, dots and hyphens. Start with a letter.</p>
      <PlanFields plan={value} change={edit} inputs={files && taskFilesOn() &&
        <FileInputs key={files.task + ':' + files.draft} context={files} plan={value}
          preview={simulate} invalidate={() => show(false)}/>}/>
      <h3>Outline</h3>
      <p>Open a row to edit it. Use Alt and an arrow key on a step heading to move it with its children.</p>
      {undo.length ? <button type="button" onClick={restore} aria-keyshortcuts="Control+Z Meta+Z">Undo</button> : <p>No edits to undo yet.</p>}
      <Outline plan={value} block={value.root} change={edit} issue={issue}/>
      <p>Declared effects · {value.permitted_operations.join(', ') || 'None'}</p>
      {reason && <p id="workflow-reason" role="status">{reason}</p>}
      <div className="workflow-fields">
        <button type="button" disabled={!!issue} aria-describedby={issue && 'workflow-reason'}
          onClick={() => show(!simulate)}>{simulate ? 'Close preview' : 'Preview'}</button>
        <button type="button" disabled={!!reason} aria-describedby={reason ? 'workflow-reason' : undefined}
          onClick={publish}>Publish v{value.revision}</button>
      </div>
      {simulate && !issue && <Simulation plan={value}/>}
    </fieldset>
  </section>
}
