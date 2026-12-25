import {useState} from 'react'
import type {PlanRevision} from '../../contracts'
import type {Action} from '../../workflows/routines/trace'
import {Name, Port} from './Fields'
import {Act, span} from './Look'
import {problem, stepNames} from './outline'
import {preview} from './preview'
import {initialFields, propose} from './proposal'

export function ReviewHistory({trace, discard, convert}: {
  trace: readonly Action[]; discard: () => void; convert: (plan: PlanRevision) => void
}) {
  const [include, select] = useState(() => trace.map(() => true))
  const [fields, edit] = useState(() => initialFields(trace))
  const [name, rename] = useState('New_routine')
  const [requested, request] = useState(false)
  const [tested, test] = useState(false)
  const suggestion = requested && include.some(Boolean) ? propose(trace, include, fields, name) : null
  const issue = suggestion && problem(suggestion.plan)
  const simulation = suggestion && !issue && tested ? preview(suggestion.plan, 'sample') : null
  return <section aria-label="Review selected history" className="wf-group">
    <h3 className="wf-title">Trim actions</h3>
    <p className="wf-lead">Only checked actions enter the local proposal. Inputs and decisions start empty.</p>
    {!trace.length && <p className="wf-support">No eligible actions were recorded in this window.</p>}
    {trace.length > 0 && <ol className="wf-rows">{trace.map((action, i) => <li key={i}>
      <label className="wf-row wf-check"><input type="checkbox" checked={include[i]} onChange={() => {
        select(include.map((flag, j) => j === i ? !flag : flag)); request(false); test(false)
      }}/><span className="wf-copy"><strong>{stepNames[action.kind]}{action.delay > 0 && ' · ' + span(action.delay)}</strong>
        {action.uncertain && <span>Uncertain. Check the evidence and both paths.</span>}
        {action.kind === 'write' && <span>New approval required for each write</span>}
        {['observe','consult','notify'].includes(action.kind) && <span>Review access</span>}</span>
      </label>
    </li>)}</ol>}
    <div className="wf-actions">
      <Act look="plain" onClick={discard}>Discard history</Act>
      <Act look={suggestion ? 'soft' : 'main'} disabled={!include.some(Boolean)} onClick={() => request(true)}>Propose routine</Act>
    </div>
    {suggestion && <>
      <h3 className="wf-title">Proposed routine</h3>
      <p className="wf-lead">Source actions {suggestion.from}–{suggestion.to} · {include.filter(Boolean).length} selected · {suggestion.confidence} confidence</p>
      <div className="wf-card">
        <Name label="Routine name" value={name} set={value => { rename(value); test(false) }}/>
        {suggestion.parts.filter(p => p.count > 1).map(p =>
          <p key={p.index} className="wf-note" data-tone="grey"><strong>Inferred loop</strong> · Actions {p.index + 1}–{p.index + p.width} repeat {p.count} times.
            Check the shared inputs before saving.</p>)}
      </div>
      <div className="wf-card">
        <h4 className="wf-strong">Ask at each start</h4>
        {!suggestion.substitutions.length && <p className="wf-support">No values to replace.</p>}
        {suggestion.substitutions.map(i => <Port key={i} label={'Replace value at action ' + (i + 1)}
          value={fields[i]} set={next => { edit(fields.map((v, j) => j === i ? next : v)); test(false) }}/>)}
      </div>
      <div className="wf-note" data-tone="soft">
        {suggestion.plan.resources.map(r => <p key={r.alias}>{r.alias} · {r.kind} v{r.version} · Bind a fresh grant in the editor.</p>)}
        <p>Effects to review · {suggestion.plan.permitted_operations.join(', ') || 'None'}</p>
      </div>
      {issue && <p role="alert" className="wf-note" data-tone="warn">{issue.message}. Adjust inputs or trim the selection.</p>}
      {simulation && <p role="status" className="wf-note" data-tone="good">Simulation · {simulation.checkpoint.status} · {simulation.checkpoint.spent.steps} steps.
        No live actions or approvals. Inspect each path before publishing.</p>}
      <div className="wf-actions">
        <Act look="plain" disabled={!!issue} onClick={() => test(true)}>Test with samples</Act>
        <Act look="main" disabled={!simulation} onClick={() => convert(suggestion.plan)}>Edit proposed draft</Act>
      </div>
    </>}
  </section>
}
