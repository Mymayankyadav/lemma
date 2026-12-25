import { quietUntil } from '../../notify/rules.ts'
import schema from '../../../../contracts/v3/workflow-advance.schema.json' with { type: 'json' }
import { compilePlan } from '../../../../src/workflows/interpreter/compiler.ts'
import { controlReceipt } from '../../../../src/data/workflows/controls.ts'
import type { LifeDatabase } from '../life-gateway.ts'
import { isObject, matchesInput, uuid, type InputSchema, type JsonObject } from '../life-schema.ts'
import { driveRpc } from './records.ts'
import { driveRef, isDriveRef } from './refs.ts'
import { workflowWorker } from './workflows.ts'

const common = ['browser_session_ref','generation','tab_ref','profile','tab_version']
const id = (v: unknown): v is string => typeof v === 'string' && uuid.test(v) && v === v.toLowerCase()
const count = (v: unknown, min = 0): v is number =>
  typeof v === 'number' && Number.isSafeInteger(v) && v >= min && v <= 2147483647
const states = ['running','waiting','pending','needs_owner','paused','needs_reconciliation']

// Only the signed phone supplies evidence. Preserve the closed v3 batch
// schema, and bind the extra statement fields to exactly one read.
function groupEvidence(op: string, evidence: unknown, batch: unknown): boolean {
  if (!isObject(evidence)) return false
  const {phase,alias,source_version,visible,cookies,pages,completed} = evidence
  if (typeof alias !== 'string' || !/^g_[A-Za-z0-9_.-]{1,62}$/.test(alias) ||
    !count(source_version,1) || visible !== true || cookies !== false ||
    Object.keys(evidence).length !== (phase === 'finish' ? 7 : 6) || !Array.isArray(pages) ||
    pages.length < 1 || pages.length > 5 || !pages.every(p => isObject(p) && Object.keys(p).length === 2 &&
      p.private === false && id(p.ref) && p.ref[14] === '4') ||
    new Set(pages.map(p => p.ref)).size !== pages.length) return false
  if (op === 'workflow_claim') return phase === 'present'
  if (op !== 'workflow_advance' || !isObject(batch) || !Array.isArray(batch.requests) ||
      !Array.isArray(batch.receipts)) return false
  if (phase === 'finish') return count(completed) && completed <= pages.length &&
    batch.requests.length === 0 && batch.receipts.length === 1 && id(batch.receipts[0].result_ref)
  const job = batch.requests[0]
  return phase === 'start' && batch.requests.length === 1 && batch.receipts.length === 0 &&
    job.operation === 'read' && job.ordinal === 0 && job.attempt === 0 && job.delay_ms === 0
}

export function workflowArgs(op: string, a: JsonObject): boolean {
  if (Object.hasOwn(a,'group')) {
    const {group,...ordinary} = a
    return workflowArgs(op,ordinary) && groupEvidence(op,group,ordinary.batch)
  }
  const exact = (...fields: string[]) => Object.keys(a).length === common.length + fields.length &&
    [...common,...fields].every(k => Object.hasOwn(a,k))
  if (!id(a.browser_session_ref) || !count(a.generation,1) || !count(a.tab_version,1) || a.tab_version > 999999999 ||
    a.profile !== 'personal' || typeof a.tab_ref !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(a.tab_ref)) return false
  if (op === 'workflow_list' || op === 'workflow_due') return exact()
  if (op === 'workflow_schedule_start') return exact('plan_id','revision','slot') && isDriveRef(a.slot) &&
    count(a.revision,1) && typeof a.plan_id==='string' && /^[a-zA-Z][a-zA-Z0-9_.-]{0,63}$/.test(a.plan_id)
  if (op === 'workflow_advance') return exact('batch') && matchesInput(schema as unknown as InputSchema,a.batch)
  if (!id(a.run_id) || !count(a.epoch)) return false
  if (op === 'workflow_context') return exact('run_id','epoch','version') && count(a.version)
  if (op === 'workflow_stop') return exact('run_id','epoch')
  if (!isDriveRef(a.binding_id)) return false
  if (op === 'workflow_effect' || op === 'workflow_reconcile') return exact('run_id','epoch','binding_id',
    'lease_id','delivery_id') && id(a.lease_id) && id(a.delivery_id)
  if (op === 'workflow_claim') return exact('run_id','epoch','binding_id')
  return op === 'workflow_control_receipt' && exact('run_id','epoch','binding_id','from_version') && count(a.from_version)
}

function choice(row: unknown) {
  if (!isObject(row) || !id(row.run_id) || !count(row.epoch) || !count(row.version) || !count(row.revision,1) ||
    typeof row.state !== 'string' || !states.includes(row.state) || typeof row.plan_id !== 'string' ||
    !/^[a-zA-Z][a-zA-Z0-9_.-]{0,63}$/.test(row.plan_id) || typeof row.owner_paused !== 'boolean' ||
    typeof row.can_resume !== 'boolean' || (row.owner_paused && row.state !== 'paused') ||
    (row.can_resume && !row.owner_paused)) throw new Error('Invalid workflow choice')
  const {run_id,plan_id,revision,state,epoch,version,owner_paused,can_resume} = row
  return {run_id,plan_id,revision,state,epoch,version,owner_paused,can_resume}
}

function card(value:unknown) {
  if (!isObject(value) || !isDriveRef(value.stage_ref) || !isDriveRef(value.request_ref) ||
    !count(value.revision,1) || !count(value.expected_version,1) ||
    typeof value.alias !== 'string' || !/^[A-Za-z][A-Za-z0-9_.-]{0,63}$/.test(value.alias) ||
    typeof value.digest !== 'string' || !/^[a-f0-9]{64}$/.test(value.digest) ||
    ('decision_ref' in value && !isDriveRef(value.decision_ref))) throw new Error('Invalid workflow stage')
  const {stage_ref,request_ref,revision,digest,alias,expected_version,decision_ref}=value
  return {stage_ref,request_ref,revision,digest,alias,expected_version,...(decision_ref ? {decision_ref} : {})}
}

function schedule(row:JsonObject) {
  const {slots,unavailable,notifications,quiet}=row
  if (!Array.isArray(slots) || slots.length>100 || !Array.isArray(unavailable) || unavailable.length>100 ||
    typeof notifications!=='boolean' || !isObject(quiet) || typeof quiet.timeZone!=='string') return null
  const revision = (item:unknown) => {
    if (!isObject(item) || typeof item.plan_id!=='string' || !/^[a-zA-Z][a-zA-Z0-9_.-]{0,63}$/.test(item.plan_id) ||
        !count(item.revision,1)) throw new Error('Invalid scheduled plan')
    return {plan_id:item.plan_id,revision:item.revision}
  }
  const blocked=unavailable.map(item=>{
    if (!isObject(item) || typeof item.reason!=='string' ||
      !['needs_input','unsupported_trigger','unsupported_resource'].includes(item.reason)) throw new Error('Unknown schedule state')
    return {...revision(item),reason:item.reason}
  })
  const stamp=(v:unknown):v is number=>typeof v==='number' && Number.isSafeInteger(v) && v>0
  const entries=slots.map(item=>{
    if (!isObject(item)) throw new Error('Missing slot')
    const {slot,due_ms,latest_ms,deadline_ms,grant_expires_ms,participant_ref,binding_id,input_ref,active,policy,missed,has_active_run}=item
    if (!isDriveRef(slot) || !isDriveRef(participant_ref) || !isDriveRef(binding_id) || !isDriveRef(input_ref) ||
      !stamp(due_ms) || !stamp(latest_ms) || !stamp(deadline_ms) || !stamp(grant_expires_ms) ||
      due_ms>=latest_ms || latest_ms>deadline_ms || grant_expires_ms<=due_ms || typeof has_active_run!=='boolean' ||
      active!==policy || ![active,missed].every(v=>v==='skip'||v==='keep_one')) throw new Error('Invalid calendar slot')
    return {...revision(item),slot,due_ms,latest_ms,deadline_ms,grant_expires_ms,participant_ref,binding_id,input_ref,
      policy,active,missed,has_active_run}
  })
  const time=(v:unknown,fallback:string)=>typeof v==='string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(v)?v:fallback
  let quiet_until_ms:number|null=null
  if (notifications) {
    try {
      quiet_until_ms=quietUntil({now:Date.now(),timeZone:quiet.timeZone,quietStart:time(quiet.start,'22:00'),
        quietEnd:time(quiet.end,'07:00'),mode:'as-happens',dailyCap:0,sendsToday:0},'workflow')
    } catch {
      return {slots:entries,unavailable:blocked,notifications:false,quiet_until_ms:null}
    }
  }
  return {slots:entries,unavailable:blocked,notifications,quiet_until_ms}
}

// Called only after the Drive transport has authenticated the exact JSON bytes.
// Never accept an OAuth client, a supplied program or a participant from the phone.
export async function workflowPhone(db: LifeDatabase, request: {p_owner:string;p_auth_session:string;p_statement:JsonObject},
  signal: AbortSignal) {
  const {action,task,args} = request.p_statement
  if (typeof action !== 'string' || !isDriveRef(task) || !isObject(args) || !workflowArgs(action,args)) return null
  const relay = () => driveRpc(db,'workflow_phone_action',request,signal)
  if (action === 'workflow_claim' && id(args.run_id) && count(args.epoch)) {
    return workflowWorker(db,{action,relay},task,driveRef(args.binding_id),signal).claim(args.run_id,args.epoch)
  }
  if (action === 'workflow_advance' && isObject(args.batch)) {
    return workflowWorker(db,{action,relay},task,driveRef(args.batch.binding_id),signal).advance(args.batch)
  }
  const row = await relay()
  if (!isObject(row)) return null
  if (action === 'workflow_due') return schedule(row)
  if (action === 'workflow_schedule_start') return id(row.run_id) ? {run_id:row.run_id} : null
  if (action === 'workflow_effect' || action === 'workflow_reconcile') {
    if (row.delivery_id !== args.delivery_id) return null
    const {delivery_id,state,result_ref,receipt_ref}=row
    if (state === 'waiting') return {delivery_id,state}
    const binding=card(row)
    if (state === 'classifying') return {delivery_id,state,...binding}
    if (!isDriveRef(result_ref)) return null
    if (state === 'approved' || state === 'denied') {
      return result_ref === binding.decision_ref ? {delivery_id,state,result_ref,...binding} : null
    }
    if (state !== undefined) return null
    if (isDriveRef(receipt_ref) && binding.decision_ref) return {delivery_id,result_ref,receipt_ref,...binding}
    return result_ref === binding.stage_ref ? {delivery_id,result_ref,...binding} : null
  }
  if (action === 'workflow_list') {
    if (!Array.isArray(row.runs) || row.runs.length > 100) return null
    const runs = row.runs.map(choice)
    return new Set(runs.map(run => run.run_id)).size === runs.length ? {runs} : null
  }
  if (action === 'workflow_stop' && count(row.epoch) && count(args.epoch)) {
    return row.epoch === args.epoch + 1 ? {epoch:row.epoch} : null
  }
  if (action === 'workflow_control_receipt' && id(args.run_id) && count(args.from_version)) {
    return row.generation === args.generation && row.epoch === args.epoch ?
      controlReceipt(row,args.run_id,args.from_version) : null
  }
  if (action !== 'workflow_context' || common.some(k => args[k] !== row[k]) ||
    row.run_id !== args.run_id || row.epoch !== args.epoch || row.version !== args.version ||
    !isDriveRef(row.input_ref) || !isDriveRef(row.participant_ref) || !isDriveRef(row.binding_id) ||
    typeof row.deadline !== 'string' || typeof row.grant_expires !== 'string' ||
    !(Math.min(Date.parse(row.deadline),Date.parse(row.grant_expires)) > Date.now()) ||
    !matchesInput(schema.$defs.Checkpoint as unknown as InputSchema,row.checkpoint)) return null
  const info = choice(row)
  const compiled = compilePlan(row.plan)
  if (compiled.plan_id !== info.plan_id || compiled.revision !== info.revision) return null
  const offered = row.capabilities
  const groups = compiled.instructions.filter(step => step.kind === 'group')
  const attended = Array.isArray(offered) && offered.includes('group')
  if (attended) {
    const versions = row.versions
    if (!groups.length || !isObject(versions) || offered.filter(x => x === 'group').length !== 1 ||
      !groups.every(step => compiled.resources.some(resource => resource.kind === 'tab_group' &&
        resource.alias === step.alias && resource.grant_ref === step.alias && resource.version === versions[step.alias]))) return null
  }
  // Validate every other capability and every version with the original
  // projection. In particular a group can never confer a write or a stage.
  return projectContext(attended ? {...row,capabilities:offered.filter(x => x !== 'group')} : row,
    args,info,compiled,attended)
}

async function projectContext(row: JsonObject, args: JsonObject, info: ReturnType<typeof choice>,
  compiled: ReturnType<typeof compilePlan>, attended: boolean) {
  const {versions,capabilities,stages} = row
  if (!isObject(versions) || !Array.isArray(capabilities) ||
    !capabilities.every(x => ['page_ready','stage','request_approval','write','reconcile'].includes(x)) ||
    Object.entries(versions).some(([name,version]) => !count(version,1) ||
      !compiled.resources.some(r => r.alias === name && (r.version === version ||
        capabilities.includes('reconcile') && r.version+1 === version && ['workspace','file'].includes(r.kind)))) ||
    !Array.isArray(stages) || stages.length > 1) return null
  const program = JSON.stringify(compiled)
  const hash = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(program))
  const program_digest = Array.from(new Uint8Array(hash),n => n.toString(16).padStart(2,'0')).join('')
  if (attended) capabilities.push('group')
  const {input_ref,binding_id,participant_ref,grant_expires,deadline,checkpoint} = row
  return {...args,...info,input_ref,binding_id,participant_ref,grant_expires,deadline,checkpoint,program,program_digest,versions,capabilities,stages:stages.map(card)}
}
