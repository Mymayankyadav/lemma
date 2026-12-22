import {useMemo, useRef, useState} from 'react'
import type {PlanRevision} from '../../contracts'
import {workflowStore} from '../../data/workflows'
import {eligible, phonePlan, startByName, startOnPhone, type PhoneContext} from '../../data/workflows/routines'
import {isFlagOn} from '../../flags'
import {listWorkflowHosts, type HostStatus} from '../../workflows/hosts'
import type {Values} from '../../workflows/interpreter'
import {Act, time} from './Look'
import {title} from './outline'

export function RunByName({task, plan, busy}: {task: string; plan: PlanRevision; busy: boolean}) {
  const [open, show] = useState(false)
  const [inputs, enter] = useState<Values>({})
  const [hosts, list] = useState<HostStatus[]>([])
  const [phone, seat] = useState<PhoneContext | null>(null)
  const [binding, choose] = useState('')
  const [message, say] = useState('')
  const [working, wait] = useState(false)
  const submitting = useRef(false)
  const phoneSupported = useMemo(() => phonePlan(plan), [plan])
  const hostsEnabled = isFlagOn('workflowHosts')
  async function prepare() {
    if (working || busy) return
    show(true); wait(true); choose(''); enter({}); seat(null); list([]); say('Checking available destinations…')
    try {
      const [workspaces, mobile] = await Promise.allSettled([
        hostsEnabled ? listWorkflowHosts() : Promise.resolve([]),
        phoneSupported ? workflowStore(task).phoneContext() : Promise.resolve(null),
      ])
      const options = workspaces.status === 'fulfilled' ? workspaces.value.filter(h => eligible(h,task)) : []
      const offered = mobile.status === 'fulfilled' ? mobile.value : null
      seat(offered)
      list(options)
      choose(!offered && options.length === 1 ? options[0].binding_id : '')
      say(offered || options.length ? '' : 'No eligible destination. Open the selected task in Drive or verify a workspace.')
    } catch { say('Access is unavailable. Refresh tasks and check your connection.') }
    finally { wait(false) }
  }
  async function start() {
    if (!binding || submitting.current || busy) return
    submitting.current = true
    wait(true)
    enter({})
    try {
      const run = phone && binding === 'phone' ? await startOnPhone(task,phone,plan,inputs) :
        await startByName(task,binding,plan,inputs)
      show(false)
      say('Start registered · ' + run.slice(0, 8) + (binding === 'phone' ?
        '. Select this run on the connected phone to continue.' : '. Keep this device open until the runner collects the inputs.'))
    } catch {
      say('Start unconfirmed. Check active runs, the selected revision, grants and inputs before trying again.')
    } finally { submitting.current = false; wait(false); seat(null); list([]); choose(''); show(false) }
  }
  if (!isFlagOn('workflows')) return null
  if (!hostsEnabled && !phoneSupported) return <p className="wf-support wf-wide">This plan needs a verified workspace. Phone execution is unavailable.</p>
  const name = title(plan.plan_id) + ' v' + plan.revision
  const missing = plan.input_schema.some(p => !Object.hasOwn(inputs,p.name) || inputs[p.name] == null ||
    String(inputs[p.name]).trim() === '')
  return <>
    {!open && <Act look="soft" disabled={busy || working} onClick={prepare}>Run<span className="wf-hidden"> {name}</span></Act>}
    {message && <p role="status" className="wf-note wf-wide" data-tone="grey">{message}</p>}
    {open && <fieldset className="wf-form wf-wide" disabled={busy || working}>
      <legend>Run {name} once</legend>
      <label>Run on<select value={binding} onChange={e => { choose(e.target.value); enter({}) }}>
        <option value="">Select a destination</option>
        {phone && <option value="phone">Connected Drive phone · session {phone.browser_session_ref.slice(-6)}</option>}
        {hosts.map(h => <option key={h.binding_id} value={h.binding_id}>
          {title(h.provider)} · {h.workspace_ref}
        </option>)}
      </select></label>
      {binding === 'phone' && phone ? <>
        <p className="wf-support">Send these inputs to the selected Drive session. Choose this run on the phone within five minutes,
          before the run deadline or session expiry at {time(phone.expires_at)}.</p>
        {plan.permitted_operations.includes('write') && <p className="wf-support">Enter the offered version reference for the document.
          Drive checks the current destination version. Each write needs approval on the phone and separate
          admission by the workspace manager.</p>}
      </> :
        binding && <p className="wf-support">Inputs stay on this device for up to five minutes.</p>}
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
      <div className="wf-note" data-tone="soft"><p>Use approved references for documents and tables. Never enter passwords or keys.</p>
        <p>Effects · {plan.permitted_operations.join(', ') || 'None'}. Every destination needs a current grant.
        Each write needs a new decision on the staged version.</p></div>
      <div className="wf-actions">
        <Act look="plain" onClick={() => { show(false); enter({}); list([]); seat(null); choose(''); say('') }}>Cancel start</Act>
        <Act look="main" disabled={missing || !binding} onClick={start}>{binding === 'phone' ? 'Send to selected phone' : 'Start once'}</Act>
      </div>
    </fieldset>}
  </>
}
