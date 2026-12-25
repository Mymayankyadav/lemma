import {authGeneration, authOwner} from '../authBoundary'
import {isFlagOn} from '../../flags'
import {routinesOn} from '../../workflows/routineFlags'
import {listWorkflowHosts, listWorkflowTasks, type HostStatus, type WorkflowTaskContext} from '../../workflows/hosts'
import {validId, validRef} from '../../workflows/hosts/adapters'
import {validatePlan, type PlanRevision} from '../../workflows/plan'
import type {Values} from '../../workflows/interpreter'
import type {InputBinding} from '../../workflows/fileInput'
import {fileInputStore, type InputContext} from './fileInputs'
import {checkedFiles, chooseFile, sameFiles, type FileReview} from './reviewInputs'
import {workflowStore, type SavedWorkflow, type WorkflowOccurrence} from './index'
import {receiptKey} from './driveRun'
export {priorRun, receiptKey} from './driveRun'
import {runPath, unresolved} from './runModel'
import {eligible, phonePlan, startByName, startOnPhone, type PhoneContext} from './routines'

export type SavedRoutine = {task:WorkflowTaskContext; plan:PlanRevision}
type Backend = Pick<ReturnType<typeof workflowStore>, 'list'|'read'|'phoneContext'|'start'|'runs'|'stop'>
export type RoutineAccess = {
  tasks:typeof listWorkflowTasks; hosts:typeof listWorkflowHosts
  store:(task:string)=>Backend; files:(task:string)=>FileReview
}
export const routines:RoutineAccess = {
  tasks:listWorkflowTasks, hosts:listWorkflowHosts, store:workflowStore, files:fileInputStore,
}
export const changed = 'Plan changed since you reviewed it'
export const noTask = 'No task chosen'
export const waiting = 'Waiting for your phone'
export const uncertain = 'Checking what happened…'
export const tabChanged = 'The tab changed — review again'
const normalized = (name:string) => name.normalize('NFC').replace(/[\s_]+/g,' ').trim().toLowerCase()
const usable = (task:WorkflowTaskContext) => validRef(task.participant_ref) && Date.parse(task.retention_until)>Date.now()
function latest(saved:SavedWorkflow[]) {
  const rows=new Map<string,PlanRevision>()
  for (const row of saved) {
    let plan:PlanRevision
    try {plan=validatePlan(row.plan).plan}
    catch {throw Error(changed)}
    const previous=rows.get(plan.plan_id)
    if (!previous || previous.revision<plan.revision) rows.set(plan.plan_id,plan)
    else if (previous.revision===plan.revision && JSON.stringify(previous)!==JSON.stringify(plan)) throw Error(changed)
  }
  return rows
}

/** Listing reads only the owner's task contexts and saved revisions. The
 * requested name is compared locally and never becomes an RPC argument. */
export async function savedRoutines(name:string, active:()=>boolean, access=routines) {
  const owner=authOwner(), generation=authGeneration()
  const check=()=>{
    if (!owner || owner!==authOwner() || generation!==authGeneration() || !active() || !routinesOn()) throw Error(noTask)
  }
  check()
  const tasks=(await access.tasks()).filter(usable)
  check()
  if (!tasks.length) throw Error(noTask)
  const matches:SavedRoutine[]=[]
  for (const task of tasks) {
    const rows=latest(await access.store(task.task_ref).list())
    check()
    for (const plan of rows.values()) {
      if (normalized(plan.plan_id)===normalized(name)) matches.push({task,plan})
    }
  }
  return matches
}

type Destination = {phone:PhoneContext|null; hosts:HostStatus[]}
export type Check = Destination & {files:InputBinding[]}
type Receipt = {task:string;run:string;to:string;issue?:string}
/** One reviewed invocation has one occurrence slot and one receipt promise.
 * No rejection retries a start. Recovery goes through the existing run page. */
export function manualRun(selected:SavedRoutine, active:()=>boolean, access=routines) {
  const owner=authOwner(), generation=authGeneration(), task=selected.task.task_ref
  const {plan}=validatePlan(selected.plan)
  const participant=selected.task.participant_ref
  const id=crypto.randomUUID()
  const context:InputContext={task,plan:plan.plan_id,revision:plan.revision,draft:id,title:selected.task.title}
  const store=access.store(task)
  const check=()=>{
    if (!owner || authOwner()!==owner || generation!==authGeneration() || !active() || !routinesOn() ||
        document.hidden || !navigator.onLine) throw Error(tabChanged)
  }
  async function preflight():Promise<Check> {
    check()
    const [contexts,saved,runs]=await Promise.all([access.tasks(),store.list(),store.runs()])
    check()
    const current=contexts.find(t=>t.task_ref===task)
    if (!current || !usable(current) || current.participant_ref!==participant) throw Error(noTask)
    if (JSON.stringify(latest(saved).get(plan.plan_id))!==JSON.stringify(plan)) throw Error(changed)
    if (runs.some(r=>r.plan_id===plan.plan_id && unresolved(r))) throw Error(uncertain)
    const files=await checkedFiles(context,plan,access.files(task))
    check()
    const mobile=phonePlan(plan)
    const phone=mobile ? await store.phoneContext().catch(()=>null) : null
    const hosts=!mobile && isFlagOn('workflowHosts') ? (await access.hosts()).filter(h=>eligible(h,task)) : []
    check()
    if (mobile && (!phone || phone.participant_ref!==participant || !(Date.parse(phone.expires_at)>Date.now()))) throw Error(waiting)
    if (!mobile && !hosts.length) throw Error('Connect a workspace')
    return {phone,hosts,files}
  }

  let started:Promise<Receipt>|undefined
  async function launch(review:Check, binding:string, values:Values):Promise<Receipt> {
    const now=await preflight()
    const phone=review.phone
    if (!!phone!==!!now.phone || phone && (phone.browser_session_ref!==now.phone?.browser_session_ref ||
        phone.generation!==now.phone?.generation || phone.participant_ref!==now.phone?.participant_ref)) throw Error(tabChanged)
    if (!phone && (!review.hosts.some(h=>h.binding_id===binding) || !now.hosts.some(h=>h.binding_id===binding))) throw Error(tabChanged)
    if (!sameFiles(review.files,now.files)) throw Error(chooseFile)
    const inputs={...values,...Object.fromEntries(now.files.map(row=>[row.port,row.version]))}
    // OS-L74 rechecks the immutable selector and current Drive generation.
    // Fence the last await and bind only this review's occurrence slot.
    const guarded={...store,start:async(data:WorkflowOccurrence)=>{
      check()
      if (data.participant!==participant || data.plan_id!==plan.plan_id || data.revision!==plan.revision) throw Error(changed)
      const files=await checkedFiles(context,plan,access.files(task))
      check()
      if (!sameFiles(review.files,files)) throw Error(chooseFile)
      let run:string
      try {run=await store.start({...data,slot:'manual:'+id})}
      catch {throw Error(uncertain)}
      if (!validId(run)) throw Error(uncertain)
      if (owner && authOwner()===owner && generation===authGeneration()) {
        try {localStorage.setItem(receiptKey(owner),JSON.stringify({task,run}))} catch { /* Use Runs. */ }
      }
      return run
    }}
    const run=phone ? await startOnPhone(task,phone,plan,inputs,guarded) :
      await startByName(task,binding,plan,inputs,{store:()=>guarded,hosts:access.hosts,tasks:access.tasks})
    const receipt={task,run,to:runPath(task,run)}
    // OS-L96 binds only after an authoritative occurrence exists. A late
    // refusal fences the run and leaves its receipt and Stop reachable.
    if (now.files.length) {
      try {
        for (const row of now.files) {
          check()
          if (await access.files(task).check(row,'launch',run)!=='Ready') throw Error(chooseFile)
        }
      } catch {
        try {await store.stop(run)} catch {return {...receipt,issue:'Stop pending. Check the run.'}}
        return {...receipt,issue:chooseFile}
      }
    }
    check()
    return receipt
  }
  return {context,preflight,start:(review:Check,binding:string,inputs:Values) =>
    started??=launch(review,binding,structuredClone(inputs))}
}
