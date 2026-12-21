import { ActionPickup } from './ActionPickup'
import { validId } from '../../workflows/hosts/adapters'
import { agentGate } from '../../data/workflows/consultation'
import { useCallback, useEffect, useState, useSyncExternalStore, type FormEvent } from 'react'
import { authGeneration, onAccountChange } from '../../data/authBoundary'
import { getMode } from '../../data/mode'
import { isFlagOn } from '../../flags'
import { confirmHost, listWorkflowHosts, listWorkflowTasks, revokeHost, testHost,
  type HostSetup, type HostStatus, type WorkflowTaskContext } from '../../workflows/hosts'
import { SettingSelect, SettingsGroup } from './v8/SettingControls'

const time = (value: string | null) => value ? new Date(value).toLocaleString() : 'Never'
const provider = { codex: 'Codex', claude_code: 'Claude Code' }
const mode = { manual: 'Manual pickup', pull: 'Scheduled pull' }
const states = { testing: 'Waiting for test', confirm: 'Confirm the test', verified: 'Verified',
  expired: 'Expired', revoked: 'Revoked', unavailable: 'Unavailable' }

export default function WorkflowHosts() {
  const generation = useSyncExternalStore(onAccountChange, authGeneration, authGeneration)
  if (getMode() !== 'live') return null
  return <OwnerHosts key={generation} enabled={isFlagOn('life') && isFlagOn('workflows') && isFlagOn('workflowHosts')} />
}

function OwnerHosts({ enabled }: { enabled: boolean }) {
  const [tasks,setTasks] = useState<WorkflowTaskContext[]>([])
  const [hosts,setHosts] = useState<HostStatus[]>([])
  const [busy,setBusy] = useState(false)
  const [message,setMessage] = useState('')
  const [setup,setSetup] = useState<HostSetup>({ task_ref: '', provider: 'codex', mode: 'pull',
    installation_ref: '', workspace_ref: '', host_task_ref: '' })
  const refresh = useCallback(async (action?: () => Promise<unknown>) => {
    setBusy(true)
    setMessage('')
    try {
      if (action) await action()
      setHosts(await listWorkflowHosts())
      if (enabled) setTasks((await listWorkflowTasks()).filter(t => t.participant_ref))
    } catch {
      setMessage('Could not verify workspace access. Check your connection and task permissions.')
    } finally { setBusy(false) }
  }, [enabled])
  useEffect(() => { void refresh() }, [refresh])
  if (!enabled && !hosts.length) return null

  function test(event: FormEvent) {
    event.preventDefault()
    if (busy) return
    void refresh(() => testHost(setup))
  }
  return <SettingsGroup title="Workflow workspaces">
    {enabled && <>
      <p className="v8-settings-note">Use an existing task with workflow.claim and workflow.report. Enter references only.
        Keep credentials in the workspace. Event wake is unsupported. Test each pickup mode separately.</p>
      {tasks.length ? <form onSubmit={test}>
        <fieldset disabled={busy} style={{ border: 0, padding: 0, minWidth: 0, display: 'grid', gap: '.75rem' }}>
          <legend>Test an existing workspace</legend>
          <SettingSelect label="Drive task" value={setup.task_ref} onChange={task_ref => setSetup({...setup,task_ref})}
            options={[{value:'',label:'Select a task'},...tasks.map(t=>({value:t.task_ref,label:t.title}))]} />
          <SettingSelect<HostSetup['provider']> label="Provider" value={setup.provider}
            onChange={provider => setSetup({...setup,provider})}
            options={[{value:'codex',label:provider.codex},{value:'claude_code',label:provider.claude_code}]} />
          <SettingSelect<HostSetup['mode']> label="Pickup" value={setup.mode} onChange={mode => setSetup({...setup,mode})}
            options={[{value:'pull',label:mode.pull},{value:'manual',label:mode.manual}]} />
          {(['installation_ref','workspace_ref','host_task_ref'] as const).map((key,i)=>
            <label key={key} className="v8-setting-field">
              {['Installation reference','Workspace reference','Scheduled task reference'][i]}
              <input required autoComplete="off" minLength={8} maxLength={96} pattern="[A-Za-z0-9_\-]{8,96}"
                className="v8-control v8-setting-input" value={setup[key]}
                onChange={event=>setSetup({...setup,[key]:event.currentTarget.value})}/>
            </label>)}
          <button className="v8-control" type="submit" disabled={!tasks.some(t=>t.task_ref===setup.task_ref)}>Test connection</button>
        </fieldset>
      </form> : !busy && <p>Choose a Drive task with an active Main participant before attaching a workspace.</p>}
    </>}
    <button className="v8-control" disabled={busy} onClick={()=>void refresh()}>Refresh connections</button>
    <div role="status">{busy ? 'Checking workspaces…' : message}</div>
    {hosts.map(host=>{
      const {binding_id,installation_ref,workspace_ref,host_task_ref} = host
      const pickup = enabled && agentGate()
      const identity = {binding_id,provider:host.provider,mode:host.mode,installation_ref,workspace_ref,host_task_ref}
      return <article key={binding_id} style={{overflowWrap:'anywhere',minWidth:0}}>
        <h3>{provider[host.provider]} · {workspace_ref}</h3>
        <p>{!pickup && mode[host.mode]+' · '}{states[host.state]} · Expires {time(host.expires_at)}</p>
        <p>Last pickup · {time(host.last_pickup)}<br/>Last success · {time(host.last_success)}</p>
        {host.retry_at && <p>Quota backoff until {time(host.retry_at)}</p>}
        <p>{host.pending} pending · {host.phone_pending} waiting for phone
          {host.deadline && <> · Next deadline {time(host.deadline)}</>}</p>
        {enabled && (host.state==='testing' || host.state==='verified') &&
          <details><summary>{host.mode==='manual' ? 'Pick up manually' : 'Show task instructions'}</summary>
            <p>Run one pickup in the attached task. Call workflow.claim with these fields.</p>
            <code>{JSON.stringify(identity)}</code>
            <p>For a probe, echo its input_ref as result_ref in workflow.report. Refresh here and confirm the receipt.
              For a real request, use only the approved snapshot and return a result reference before the lease expires.</p>
          </details>}
        {enabled && host.state==='confirm' && <form onSubmit={event=>{
          event.preventDefault()
          const receipt = new FormData(event.currentTarget).get('receipt')
          if (!busy && typeof receipt==='string') void refresh(()=>confirmHost(binding_id,receipt.trim()))
        }}>
          <label className="v8-setting-field">Test receipt from {host_task_ref}
            <input name="receipt" className="v8-control v8-setting-input" autoComplete="off" required maxLength={36} />
          </label>
          <button className="v8-control" type="submit" disabled={busy}>Confirm pickup</button>
        </form>}
        {validId(binding_id) && host.state==='verified' && <ActionPickup host={host} enabled={pickup}/>}
        {host.state!=='revoked' && <button className="v8-control" disabled={busy}
          onClick={()=>void refresh(()=>revokeHost(binding_id))}>Revoke {host_task_ref}</button>}
      </article>
    })}
  </SettingsGroup>
}
