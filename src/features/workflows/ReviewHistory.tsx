import {useState} from 'react'
import type {PlanRevision} from '../../contracts'
import type {Action} from '../../workflows/routines/trace'
import {Name, Port} from './Fields'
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
  return <section aria-label="Review selected history">
    <h3>Trim actions</h3>
    <p>Only checked actions enter the local proposal. Inputs and decisions start empty.</p>
    {!trace.length && <p>No eligible actions were recorded in this window.</p>}
    <ol>{trace.map((action, i) => <li key={i}>
      <label><input type="checkbox" checked={include[i]} onChange={() => {
        select(include.map((flag, j) => j === i ? !flag : flag)); request(false); test(false)
      }}/>{stepNames[action.kind]}
        {action.delay > 0 && ' · ' + action.delay + ' ms'}
        {action.uncertain && <strong> · Uncertain. Check the evidence and both paths.</strong>}
        {action.kind === 'write' && <strong> · New approval required for each write</strong>}
        {['observe','consult','notify'].includes(action.kind) && <strong> · Review access</strong>}
      </label>
    </li>)}</ol>
    <button type="button" disabled={!include.some(Boolean)} onClick={() => request(true)}>Propose routine</button>
    <button type="button" onClick={discard}>Discard history</button>
    {suggestion && <>
      <h3>Proposed routine</h3>
      <p>Source actions {suggestion.from}–{suggestion.to} · {include.filter(Boolean).length} selected · {suggestion.confidence} confidence</p>
      {suggestion.parts.filter(p => p.count > 1).map(p =>
        <p key={p.index}><strong>Inferred loop</strong> · Actions {p.index + 1}–{p.index + p.width} repeat {p.count} times.
          Check the shared inputs before saving.</p>)}
      <Name label="Routine name" value={name} set={value => { rename(value); test(false) }}/>
      <h4>Ask at each start</h4>
      {!suggestion.substitutions.length && <p>No values to replace.</p>}
      {suggestion.substitutions.map(i => <Port key={i} label={'Replace value at action ' + (i + 1)}
        value={fields[i]} set={next => { edit(fields.map((v, j) => j === i ? next : v)); test(false) }}/>)}
      {suggestion.plan.resources.map(r => <p key={r.alias}>{r.alias} · {r.kind} v{r.version} · Bind a fresh grant in the editor.</p>)}
      <p>Effects to review · {suggestion.plan.permitted_operations.join(', ') || 'None'}</p>
      {issue && <p role="alert">{issue.message}. Adjust inputs or trim the selection.</p>}
      <button type="button" disabled={!!issue} onClick={() => test(true)}>Test with samples</button>
      {simulation && <p role="status">Simulation · {simulation.checkpoint.status} · {simulation.checkpoint.spent.steps} steps.
        No live actions or approvals. Inspect each path before publishing.</p>}
      <button type="button" disabled={!simulation} onClick={() => convert(suggestion.plan)}>Edit proposed draft</button>
    </>}
  </section>
}
