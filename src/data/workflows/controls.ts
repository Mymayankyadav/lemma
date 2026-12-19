import type { WorkflowCheckpoint, WorkflowOperation, WorkflowState } from '../../contracts/index.ts'

type RunState = WorkflowState | 'stopped'
export interface WorkflowRunView {
  run_id: string
  plan_id: string
  revision: number
  generation: number
  epoch: number
  version: number
  state: RunState
  node_id: string
  loop_path: readonly number[]
  deadline: string
  next_wake: string | null
  stale: boolean
  owner_paused: boolean
  can_resume: boolean
  events: readonly { version: number, at: string, state: RunState, node_id: string }[]
  effects: readonly { node_id: string, operation: WorkflowOperation, state: string, result_ref: string | null }[]
  decision?: { id: string, revision: number, digest: string } | null
}

export interface WorkflowControlReceipt {
  run_id: string
  generation: number
  epoch: number
  from_version: number
  version: number
  checkpoint: WorkflowCheckpoint
  controls: readonly { version: number, kind: 'owner_pause' | 'owner_resume', epoch: number }[]
}

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/
const ref = /^[A-Za-z0-9_-]{8,96}$/
const node = /^[A-Za-z][A-Za-z0-9_.-]{0,63}$/
const match = (v: unknown, re: RegExp) => typeof v === 'string' && re.test(v)
const stamp = (v: unknown) => typeof v === 'string' && Number.isFinite(Date.parse(v))
const state = (v: unknown) => typeof v === 'string' && [
  'running','waiting','needs_owner','pending','paused','needs_reconciliation','done','failed','expired','stopped',
].includes(v)
const path = (v: unknown) => Array.isArray(v) && v.length <= 12 && v.every(n => counter(n) && n <= 11)
export const counter = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 2147483647
function check(condition: unknown): asserts condition {
  if (!condition) throw Error('Invalid workflow projection')
}

function exact(v: unknown, keys: string[]): asserts v is Record<string,unknown> {
  check(v && typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length === keys.length &&
    keys.every(key=>Object.hasOwn(v,key)))
}

/** Reject an unexpected value, including private worker fields on owner rows. */
export function runViews(value: unknown, run?: string): WorkflowRunView[] {
  check(Array.isArray(value) && (!run || value.length <= 1))
  const seen = new Set<string>()
  for (const row of value) {
    exact(row,['run_id','plan_id','revision','generation','epoch','version','state','node_id','loop_path',
      'deadline','next_wake','stale','owner_paused','can_resume','events','effects','decision'])
    check(typeof row.run_id === 'string' && match(row.run_id,uuid) && (!run || run===row.run_id) &&
      !seen.has(row.run_id) && match(row.plan_id,node) && counter(row.revision) && row.revision>0 &&
      counter(row.generation) && counter(row.epoch) && counter(row.version) && state(row.state) &&
      match(row.node_id,node) && path(row.loop_path) && stamp(row.deadline) &&
      (row.next_wake===null || stamp(row.next_wake)) && typeof row.stale==='boolean' &&
      typeof row.owner_paused==='boolean' && typeof row.can_resume==='boolean' &&
      (!row.owner_paused || row.state==='paused') && (!row.can_resume || row.owner_paused && !row.stale) &&
      Array.isArray(row.events) && Array.isArray(row.effects))
    seen.add(row.run_id)
    for (const e of row.events) {
      exact(e,['version','at','state','node_id'])
      check(counter(e.version) && e.version>0 && e.version<=row.version && stamp(e.at) && state(e.state) && match(e.node_id,node))
    }
    for (const e of row.effects) {
      exact(e,['node_id','operation','state','result_ref'])
      check(match(e.node_id,node) && typeof e.operation==='string' &&
        ['read','capture','consult','stage','write','approval','notify','transform','wait'].includes(e.operation) &&
        typeof e.state==='string' && ['queued','claimed','received','replaced','cancelled','uncertain'].includes(e.state) &&
        (e.state==='received' ? match(e.result_ref,ref) : e.result_ref===null))
    }
    if (row.decision!==null) {
      exact(row.decision,['id','revision','digest'])
      check(!row.stale && (row.state==='needs_owner' || row.state==='pending') &&
        match(row.decision.id,ref) && counter(row.decision.revision) && row.decision.revision>0 &&
        match(row.decision.digest,/^[0-9a-f]{64}$/))
    }
  }
  return value
}

export function controlReceipt(value: unknown, run: string, from: number): WorkflowControlReceipt | null {
  if (value===null) return null
  exact(value,['run_id','generation','epoch','from_version','version','checkpoint','controls'])
  check(value.run_id===run && counter(value.generation) && counter(value.epoch) && value.from_version===from &&
    counter(value.version) && value.version>from && Array.isArray(value.controls) && value.controls.length===value.version-from)
  const checkpoint = value.checkpoint
  exact(checkpoint,['state','node_id','loop_path','steps','value_ref'])
  check(typeof checkpoint.state==='string' && ['running','waiting','pending','needs_owner'].includes(checkpoint.state) &&
    match(checkpoint.node_id,node) && path(checkpoint.loop_path) && counter(checkpoint.steps) && checkpoint.steps<=100 &&
    match(checkpoint.value_ref,ref))
  for (const [i,action] of value.controls.entries()) {
    exact(action,['version','kind','epoch'])
    check(action.epoch===value.epoch && action.version===from+i+1 &&
      action.kind===((value.version-action.version)%2===0 ? 'owner_resume' : 'owner_pause'))
  }
  return {run_id:run,generation:value.generation,epoch:value.epoch,from_version:from,version:value.version,
    checkpoint:checkpoint as unknown as WorkflowCheckpoint,controls:value.controls}
}
