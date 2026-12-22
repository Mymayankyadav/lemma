import {useEffect, useRef, useState, useSyncExternalStore} from 'react'
import {authGeneration, authOwner, onAccountChange} from '../../data/authBoundary'
import {subscribeDeviceSession} from '../../data/deviceSession'
import {taskFilesOn} from '../../data/workflows/fileInputs'
import {manualRun, noTask, changed, waiting, tabChanged, uncertain, priorRun,
  savedRoutines, routines, type RoutineAccess, type SavedRoutine, type Check} from '../../data/workflows/manualRun'
import {filePorts, chooseFile} from '../../data/workflows/reviewInputs'
import type {Values} from '../../workflows/interpreter'
import {Button} from '../../ui/v7/Controls'
import {title} from '../workflows/outline'
import {FileInputs} from '../workflows/FileInputs'
import {preview} from '../workflows/preview'
import type {NavigateLocal} from './ActionCard'

import {routinesOn} from '../../workflows/routineFlags'
import type {RoutineRequest} from './routineQuery'
type Props={request:RoutineRequest;navigate:NavigateLocal;access?:RoutineAccess;quiet?:boolean;found?:()=>void}
const library='/life?section=workflows'
const reasons=[noTask,changed,waiting,tabChanged,uncertain,chooseFile,'Connect a workspace',
  'Waiting for manager','Waiting for read access','Expired — choose again','Replaced — review again']
const reason=(e:unknown)=>e instanceof Error && reasons.includes(e.message)?e.message:'Check the connection and review again.'

export function ActionWorkflow({found,...props}:Props) {
  const generation=useSyncExternalStore(onAccountChange,authGeneration,authGeneration)
  const [shown,reveal]=useState(!props.quiet)
  if (!routinesOn()) return null
  return <section className="bar-action-card v7-card" aria-label="Workflow" hidden={!shown}>
    {props.request.kind==='cart'?<>
      <h2>Lemma can prepare a cart for you to review. What would you like?</h2>
      <p>Review the exact basket, total and recipient in Drive. Buying, paying and sending each need a separate decision.</p>
    </>:authOwner()?<Saved key={generation} {...props} name={props.request.name} found={()=>{reveal(true);found?.()}}/>:<p>Sign in to find saved routines.</p>}
    <Button onClick={()=>props.navigate(library,'Workflows')}>Review in Workflows</Button>
  </section>
}

function Saved({name,navigate,access=routines,found}:Props&{name:string}) {
  const [matches,show]=useState<SavedRoutine[]>()
  const [selected,pick]=useState<SavedRoutine>()
  const [issue,say]=useState('')
  const [refresh,reload]=useState(0)
  const receipt=priorRun(authOwner()!)
  useEffect(()=>{
    let live=true
    void savedRoutines(name,()=>live,access).then(rows=>{
      if (!live) return
      show(rows)
      if (rows.length) found?.()
    }).catch(error=>{
      if (!live) return
      say(reason(error))
      if (reason(error)!==noTask) found?.()
    })
    return ()=>{live=false}
  },[name,access,refresh])
  if (selected) return <Checklist selected={selected} access={access} navigate={navigate}
    cancel={()=>{pick(undefined);show(undefined);reload(n=>n+1)}}/>
  return <>
    {issue?<p role="status">{issue}</p>:!matches?<p role="status">Checking saved routines…</p>:
      matches.length===0?<p>No matching saved routine.</p>:<>
        {matches.length>1 && <h2>Which one?</h2>}
        {matches.map(choice=><div key={choice.task.task_ref+'-'+choice.plan.plan_id}>
          <Button onClick={()=>pick(choice)}>Use saved routine — {title(choice.plan.plan_id)} v{choice.plan.revision}</Button>
          <p>{choice.task.title}</p>
        </div>)}
      </>}
    {receipt && <Button onClick={()=>navigate(receipt,'Workflow run')}>Return to last run</Button>}
  </>
}

type ReviewProps={selected:SavedRoutine;access:RoutineAccess;navigate:NavigateLocal;cancel:()=>void}
function Checklist({selected,access,navigate,cancel}:ReviewProps) {
  const {plan,task}=selected
  const active=useRef(false)
  const sending=useRef(false)
  const [invocation]=useState(()=>manualRun(selected,()=>active.current,access))
  const [review,ready]=useState<Check>()
  const [issue,say]=useState('')
  const [values,enter]=useState<Values>({})
  const [binding,choose]=useState('')
  const [refresh,reload]=useState(0)
  const [busy,pending]=useState(false)
  const [result,receipt]=useState<Awaited<ReturnType<typeof invocation.start>>>()
  const [spent,used]=useState(false)
  const files=filePorts(plan)
  const scalar=plan.input_schema.filter(p=>!files.includes(p))
  const missing=scalar.filter(p=>values[p.name]==null || String(values[p.name]).trim()==='' ||
    p.value_type==='number' && !Number.isFinite(values[p.name]))
  function reset() {
    ready(undefined);say('');choose('');reload(n=>n+1)
  }
  useEffect(()=>{
    active.current=true
    let live=true
    const invalidate=()=>{
      active.current=false
      ready(undefined);enter({});say(tabChanged)
    }
    const session=subscribeDeviceSession(invalidate)
    document.addEventListener('visibilitychange',invalidate)
    window.addEventListener('pagehide',invalidate)
    window.addEventListener('offline',invalidate)
    async function prepare() {
      try {
        preview(plan,'sample')
        const checked=await invocation.preflight()
        if (!live || !active.current) return
        ready(checked)
        if (checked.hosts.length===1) choose(checked.hosts[0].binding_id)
      } catch(error) {if(live && active.current)say(reason(error))}
    }
    void prepare()
    return ()=>{
      live=false
      active.current=false
      session()
      document.removeEventListener('visibilitychange',invalidate)
      window.removeEventListener('pagehide',invalidate)
      window.removeEventListener('offline',invalidate)
    }
  },[invocation,plan,refresh])
  const blocked=!!issue || !review || (!review.phone && !binding) || missing.length>0 || busy || spent
  async function start() {
    if (!review || blocked || !active.current || sending.current) return
    sending.current=true
    pending(true);used(true);enter({})
    try {
      const registered=await invocation.start(review,binding,values)
      if (active.current) {
        receipt(registered)
        if (!registered.issue) navigate(registered.to,'Workflow run')
      }
    } catch (error) {if(active.current)say(reason(error))}
    finally {pending(false)}
  }
  if (result) return <>
    <p role="status">{result.issue??'Start registered.'}</p>
    <Button onClick={()=>navigate(result.to,'Workflow run')}>Open run</Button>
  </>
  return <>
    <h2>{title(plan.plan_id)} v{plan.revision}</h2>
    <p>{task.title} · 1 run · up to {Math.ceil(plan.budgets.deadline_ms/60000)} min</p>
    <p>Effects · {plan.permitted_operations.join(', ')||'None'}. Every write needs a new decision in Drive.</p>
    <fieldset disabled={busy||spent}>
      <legend>Inputs</legend>
      {files.map(p=><p key={p.name}>{title(p.name)} · {p.value_type}</p>)}
      {!!files.length && taskFilesOn() && <FileInputs context={invocation.context} plan={plan}
        preview={false} invalidate={reset}/>}
      {scalar.map(p=>{
        const update=(v:Values[string])=>enter({...values,[p.name]:v})
        return <label key={p.name}>{title(p.name)} · {p.value_type}
          {p.value_type==='boolean'?<select value={String(values[p.name]??'')}
            onChange={e=>update(e.target.value?e.target.value==='true':null)}>
            <option value="">Choose</option><option value="true">Yes</option><option value="false">No</option>
          </select>:<input autoComplete="off" maxLength={512} type={p.value_type==='number'?'number':'text'}
            value={String(values[p.name]??'')} onChange={e=>update(p.value_type==='number'?
              e.target.value===''?null:e.target.valueAsNumber:e.target.value)}/>}
        </label>
      })}
      {review?.phone && <p>Send these inputs to the selected Drive phone. Open Drive to continue.</p>}
      {!!review?.hosts.length && <label>Verified workspace<select value={binding} onChange={e=>choose(e.target.value)}>
        <option value="">Choose a workspace</option>
        {review.hosts.map(h=><option key={h.binding_id} value={h.binding_id}>{h.workspace_ref}</option>)}
      </select></label>}
    </fieldset>
    <p role="status">{issue || (!review?'Checking inputs…':missing.length?'Missing '+missing.map(p=>title(p.name)).join(', '):
      !review.phone && !binding?'Choose a workspace':'Inputs checked')}</p>
    {issue===waiting && <p>Phone needed for step 1</p>}
    {issue && !spent && <Button onClick={reset}>Check inputs</Button>}
    <Button variant="primary" disabled={blocked} loading={busy} onKeyDown={e=>{if(e.key==='Enter')e.preventDefault()}}
      onClick={()=>void start()}>Start one run</Button>
    <Button disabled={busy} onClick={cancel}>{spent?'Back to saved routines':'Cancel'}</Button>
  </>
}
