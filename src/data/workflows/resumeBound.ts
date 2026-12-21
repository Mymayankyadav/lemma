import type {PlanRevision} from '../../contracts'
import {fileAliases,type InputBinding} from '../../workflows/fileInput'
import {authGeneration,authOwner} from '../authBoundary'
import type {WorkflowRunView, WorkflowControlReceipt} from './controls'
import {fileInputStore,taskFilesOn} from './fileInputs'
import {filePort,sameFiles} from './reviewInputs'
import {resolveRun,sameRun,stale,unresolved,type RunProjection,type RunStore} from './runModel'

type Key=Pick<WorkflowRunView,'run_id'|'generation'|'epoch'|'version'|'plan_id'|'revision'>
type BoundInputs={rows:readonly InputBinding[];ready:boolean}
type InputService={bound:(run:Key)=>Promise<BoundInputs>;resumeBound:(run:Key)=>Promise<void>}
type ResumeStore=RunStore & {controlReceipt?:(id:string,prior:number)=>Promise<WorkflowControlReceipt|null>}
export type ReviewedInputs={key:Key;rows:readonly InputBinding[]}

// Keep the old installation on the run page until both OS-L96 methods exist.
function service(task:string) {
  const inputs:Partial<InputService> & ReturnType<typeof fileInputStore>=fileInputStore(task)
  return typeof inputs.bound==='function' && typeof inputs.resumeBound==='function' ?
    {bound:inputs.bound.bind(inputs),resumeBound:inputs.resumeBound.bind(inputs)}:undefined
}
function key({run_id,generation,epoch,version,plan_id,revision}:RunProjection):Key {
  return {run_id,generation,epoch,version,plan_id,revision}
}
function samePosition(old:RunProjection,next:{node_id:string;loop_path:readonly number[]}) {
  return old.node_id===next.node_id && old.loop_path.length===next.loop_path.length &&
    old.loop_path.every((n,i)=>n===next.loop_path[i])
}
function allowed(active:()=>boolean) {
  const owner=authOwner(),generation=authGeneration()
  return ()=>!!owner && owner===authOwner() && generation===authGeneration() &&
    active() && taskFilesOn() && !document.hidden && navigator.onLine
}
function complete(task:string,plan:PlanRevision,rows:readonly InputBinding[]) {
  const ports=plan.input_schema.filter(filePort)
  if (!ports.length || !Array.isArray(rows) || rows.length!==ports.length ||
      new Set(rows.map(row=>row.id)).size!==ports.length) return false
  return ports.every((port,index)=>{
    const row=rows[index]
    return row.task===task && row.state==='Ready' && Date.parse(row.expires)>Date.now() &&
      row.port===port.name && fileAliases(port,plan.resources).filter(r=>r.alias===row.alias).length===1 &&
      [row.id,row.reader,row.version].every(v=>typeof v==='string' && v.length>0) && Number.isSafeInteger(row.number)
  })
}

/** The review is metadata for this exact owner pause. No grants, file reads
 * or unbound drafts participate. A changed mapping requires a fresh review. */
export async function inspectBound(task:string,run:RunProjection,plan:PlanRevision,active:()=>boolean) {
  const valid=allowed(active)
  if (!valid() || !run.owner_paused || !run.can_resume || run.state!=='paused' || stale(run) ||
      unresolved(run) || plan.plan_id!==run.plan_id || plan.revision!==run.revision ||
      !plan.input_schema.some(filePort)) return
  try {
    const inputs=service(task)
    if (!inputs) return
    const result=await inputs.bound(key(run))
    if (valid() && !stale(run) && result?.ready===true && complete(task,plan,result.rows))
      return {key:key(run),rows:result.rows.map(row=>({...row,name:''}))}
  } catch { /* Keep the same pause and Stop. */ }
}

type Result='resumed'|'changed'|'uncertain'
export async function resumeReviewed(store:ResumeStore,task:string,run:RunProjection,plan:PlanRevision,
  reviewed:ReviewedInputs,active:()=>boolean):Promise<Result> {
  const valid=allowed(active)
  if (!valid() || JSON.stringify(key(run))!==JSON.stringify(reviewed.key)) return 'changed'
  const current=await inspectBound(task,run,plan,valid)
  if (!current || !valid() || !sameFiles(reviewed.rows,current.rows)) return 'changed'
  const inputs=service(task)
  if (!inputs) return 'changed'
  const fresh=await resolveRun(store,run.run_id)
  if (!valid() || !sameRun(run,fresh) || !samePosition(run,fresh) || stale(fresh) || unresolved(fresh) ||
      !fresh.owner_paused || !fresh.can_resume || !complete(task,plan,current.rows)) return 'changed'
  try {
    const ack:unknown=await inputs.resumeBound(current.key)
    if (ack!==undefined) throw Error('Unexpected Resume response')
    return valid()?'resumed':'uncertain'
  } catch {
    // A lost response never authorizes a resend. Only a single matching
    // transition and the current owner view can confirm the original action.
    if (!valid() || !store.controlReceipt) return 'uncertain'
    try {
      const [after,receipt]=await Promise.all([
        resolveRun(store,run.run_id),store.controlReceipt(run.run_id,run.version)])
      if (!valid() || !receipt || receipt.run_id!==run.run_id || receipt.generation!==run.generation ||
          receipt.epoch!==run.epoch || receipt.from_version!==run.version || receipt.version!==run.version+1 ||
          receipt.controls.length!==1 || receipt.controls[0].kind!=='owner_resume' ||
          receipt.controls[0].epoch!==run.epoch || receipt.controls[0].version!==receipt.version ||
          !samePosition(run,receipt.checkpoint) || !samePosition(run,after) ||
          after.generation!==run.generation || after.epoch!==run.epoch || after.version!==receipt.version ||
          after.plan_id!==run.plan_id || after.revision!==run.revision || after.owner_paused ||
          after.state!==receipt.checkpoint.state || stale(after) || unresolved(after)) return 'uncertain'
      return 'resumed'
    } catch {return 'uncertain'}
  }
}
