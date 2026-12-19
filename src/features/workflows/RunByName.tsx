import {useRef, useState} from 'react'
import type {PlanRevision} from '../../contracts'
import {eligible, startByName} from '../../data/workflows/routines'
import {isFlagOn} from '../../flags'
import {listWorkflowHosts, type HostStatus} from '../../workflows/hosts'
import type {Values} from '../../workflows/interpreter'
import {title} from './outline'

export function RunByName({task, plan, busy}: {task: string; plan: PlanRevision; busy: boolean}) {
  const [open, show] = useState(false)
  const [inputs, enter] = useState<Values>({})
  const [hosts, list] = useState<HostStatus[]>([])
  const [binding, choose] = useState('')
  const [message, say] = useState('')
  const [working, wait] = useState(false)
  const submitting = useRef(false)
  async function prepare() {
    if (working) return
    show(true); wait(true); say('Checking current workspaces…')
    try {
      const options = (await listWorkflowHosts()).filter(h => eligible(h, task))
      list(options)
      choose(options.length === 1 ? options[0].binding_id : '')
      say(options.length ? '' : 'Verify a workspace for this task before starting.')
    } catch { say('Workspace access is unavailable. Refresh tasks and check your connection.') }
    finally { wait(false) }
  }
  async function start() {
    if (!binding || submitting.current || busy) return
    submitting.current = true
    wait(true)
    enter({})
    try {
      const run = await startByName(task, binding, plan, inputs)
      show(false)
      say('Start registered · ' + run.slice(0, 8) + '. Keep this device open until the runner collects the inputs.')
    } catch {
      say('Start unconfirmed. Check active runs, the selected revision, grants and inputs before trying again.')
    } finally { submitting.current = false; wait(false) }
  }
  if (!isFlagOn('workflowHosts')) return <p>Enable workflow hosts and verify a workspace to start this routine.</p>
  const name = title(plan.plan_id) + ' v' + plan.revision
  const missing = plan.input_schema.some(p => !Object.hasOwn(inputs,p.name) || inputs[p.name] == null ||
    String(inputs[p.name]).trim() === '')
  return <>
    {!open && <button type="button" disabled={busy || working} onClick={prepare}>Run {name}</button>}
    {message && <p role="status">{message}</p>}
    {open && <fieldset disabled={busy || working}>
      <legend>Run {name} once</legend>
      <p>Fresh inputs remain here for up to five minutes. Use approved references for documents and tables.
        Never enter passwords or keys.</p>
      <label>Verified workspace<select value={binding} onChange={e => choose(e.target.value)}>
        <option value="">Select a workspace</option>
        {hosts.map(h => <option key={h.binding_id} value={h.binding_id}>
          {title(h.provider)} · {h.workspace_ref}
        </option>)}
      </select></label>
      {plan.input_schema.map(p => {
        const value = inputs[p.name]
        const update = (v: Values[string]) => enter({...inputs,[p.name]: v})
        return <label key={p.name}>{title(p.name)} · {p.value_type}{p.unit !== 'none' && ' · ' + p.unit}
          {p.value_type === 'boolean' ? <select value={value == null ? '' : String(value)}
            onChange={e => update(e.target.value ? e.target.value === 'true' : null)}>
            <option value="">Choose</option><option value="true">Yes</option><option value="false">No</option>
          </select> : <input type={p.value_type === 'number' ? 'number' : 'text'} autoComplete="off"
            value={String(value ?? '')} maxLength={512} onChange={e => update(p.value_type === 'number' ?
              e.target.value === '' ? null : e.target.valueAsNumber : e.target.value)}/>}
        </label>
      })}
      <p>Effects · {plan.permitted_operations.join(', ') || 'None'}. Every destination needs a current grant.
        Each write needs a new decision on the staged version.</p>
      <button type="button" disabled={missing || !binding} onClick={start}>Start once</button>
      <button type="button" onClick={() => { show(false); enter({}); list([]); choose(''); say('') }}>Cancel start</button>
    </fieldset>}
  </>
}
