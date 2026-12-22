import {useState} from 'react'
import {ChevronLeft, Play, Undo2} from 'lucide-react'
import type {PlanRevision} from '../../contracts'
import type {Values} from '../../workflows/interpreter'
import {Name, Select} from './Fields'
import {taskFilesOn, type InputContext} from '../../data/workflows/fileInputs'
import {FileInputs} from './FileInputs'
import {PlanFields} from './PlanFields'
import {Outline} from './StepList'
import {Act, span, stepTitle} from './Look'
import {problem, rows, title} from './outline'
import {preview, sampleValues, type Scenario} from './preview'

function Simulation({plan}: {plan: PlanRevision}) {
  const [scenario, setScenario] = useState<Scenario>('sample')
  const [samples, setSamples] = useState<Values>(() => sampleValues(plan.input_schema, scenario))
  const {trace, checkpoint, maximum} = preview(plan, scenario, samples)
  const steps = rows(plan.root)
  const name = (id: string) => { const node = steps.find(item => item.node_id === id); return node ? stepTitle(node) : title(id) }
  return <section aria-label="Simulation" className="wf-card">
    <div className="wf-head"><h3 className="wf-strong">Simulation</h3>
      <span className="wf-pill wf-cap" data-tone={checkpoint.status === 'done' ? 'good' : 'warn'}>{title(checkpoint.status)}</span></div>
    <p className="wf-support">Sample values only. No resources, agents, approvals or schedules are contacted.</p>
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
    <p role="status" className="wf-strong">{title(checkpoint.status)} · {title(checkpoint.reason)} · {checkpoint.spent.steps} steps</p>
    <ol className="wf-steps">{trace.map((step, i) => <li key={i} data-state="done"><span className="wf-dot" aria-hidden="true">{i + 1}</span>
      <span className="wf-copy"><strong className="wf-cap">{name(step.node_id)}</strong>
      <span>{span(step.at_ms)}{step.choice === undefined ? '' : step.choice ? ' · If true' : ' · Otherwise'}
      {step.requests.length > 0 && ' · Requested ' + step.requests.join(', ')}
      {step.path.length > 0 && ' · Pass ' + step.path.map(pass => pass + 1).join(' / ')}</span></span>
    </li>)}</ol>
    <h4 className="wf-eyebrow">Maximum cost</h4>
    <dl className="wf-facts">{Object.entries(maximum).map(([key, amount]) => <div key={key}><dt><span className="wf-cap">{title(key)}</span></dt><dd className="wf-value">{amount}</dd></div>)}</dl>
    {maximum.approvals > 0 && <p className="wf-support">Owner approval required before writing.</p>}
    {plan.resources.length > 0 && <p className="wf-support">Resource access requires a current grant at run time.</p>}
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
  const misnamed = !!issue?.row.endsWith('plan_id')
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
    <fieldset disabled={busy} className="wf-bare">
      <legend className="wf-hidden">Plan</legend>
      <div className="wf-top">
        <Act look="quiet" className="wf-back" icon={ChevronLeft} onClick={close}>Back to library</Act>
        <h2 className="wf-eyebrow">Draft · v{value.revision}</h2>
        <Act look="quiet" icon={Undo2} disabled={!undo.length} onClick={restore} aria-keyshortcuts="Control+Z Meta+Z">Undo</Act>
      </div>
      {busy && <p role="status" className="wf-note" data-tone="grey">Publishing this revision. Editing will resume after the task responds.</p>}
      {value.revision > 1 ? <strong className="wf-title wf-cap">{title(value.plan_id)}</strong> : <div className="wf-name" data-wrong={misnamed || undefined}>
        <Name label="Workflow name" value={value.plan_id} help="workflow-name-help" wrong={misnamed}
          set={plan_id => edit({...value, plan_id})}/>
        <p id="workflow-name-help" className="wf-support">Use letters, numbers, underscores, dots and hyphens. Start with a letter.</p></div>}
      <div className="wf-head">
        <h3 className="wf-title">Steps</h3>
        <Act look="quiet" className="wf-chip" icon={Play} disabled={!!issue} aria-describedby={issue && 'workflow-reason'}
          aria-expanded={simulate} onClick={() => show(!simulate)}>{simulate ? 'Close preview' : 'Preview'}</Act>
      </div>
      {simulate && !issue && <Simulation plan={value}/>}
      <div className="wf-card wf-plan">
        <Outline plan={value} block={value.root} change={edit} issue={issue}/>
      </div>
      <p className="wf-support">Open a row to edit it. Use Alt and an arrow key on a step heading to move it with its children.</p>
      <PlanFields plan={value} change={edit} inputs={files && taskFilesOn() &&
        <FileInputs key={files.task + ':' + files.draft} context={files} plan={value}
          preview={simulate} invalidate={() => show(false)}/>}/>
      <p className="wf-note" data-tone="soft">Declared effects · {value.permitted_operations.join(', ') || 'None'}</p>
      {reason && <p id="workflow-reason" role="status" className="wf-note" data-tone={issue ? 'warn' : 'grey'}>{reason}</p>}
      <div className="wf-actions" data-dock="">
        <Act look="main" disabled={!!reason} aria-describedby={reason ? 'workflow-reason' : undefined}
          onClick={publish}>Publish v{value.revision}</Act>
      </div>
    </fieldset>
  </section>
}
