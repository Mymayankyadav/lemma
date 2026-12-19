import type {PlanRevision} from '../../contracts'
import {validId, validRef} from '../../workflows/hosts/adapters'
import type {SavedWorkflow} from './index'

export type RunProjection = Readonly<{
  run_id: string
  plan_id: string
  revision: number
  generation: number
  epoch: number
  version: number
  state: string
  node_id: string
  loop_path: readonly number[]
  deadline: string
  next_wake: string | null
  stale: boolean
  owner_paused: boolean
  can_resume: boolean
  events: readonly {version: number; at: string; state: string; node_id: string}[]
  effects: readonly {node_id: string; operation: string; state: string; result_ref: string | null}[]
  decision?: {id: string; revision: number; digest: string} | null
}>

export type RunStore = {
  runs(run?: string): Promise<RunProjection[]>
  setPaused(run: string, epoch: number, version: number, paused: boolean): Promise<unknown>
  stop(run: string): Promise<number>
  list(): Promise<SavedWorkflow[]>
  read(plan: string, revision: number): Promise<SavedWorkflow | null>
}

export type Destination = {task: string; run: string; expected?: {
  epoch: number; generation: number; revision: number; id: string; requestRevision: number
}}

export function runPath(task: string, run: string) {
  return '/life?' + new URLSearchParams({section: 'workflows', task, run})
}

/** Deep links are hints only. Never obtain a digest, decision or title from the URL. */
export function destination(search: string): Destination | null {
  const query = new URLSearchParams(search)
  const task = query.get('task'), run = query.get('run')
  if (!validRef(task) || !validId(run) || query.getAll('task').length !== 1 || query.getAll('run').length !== 1) return null
  const keys = ['epoch', 'generation', 'revision', 'requestRevision']
  if (!query.has('decision') && !keys.some(k => query.has(k))) return {task, run}
  const id = query.get('decision')
  if (!validRef(id) || query.getAll('decision').length !== 1 ||
      !keys.every(key => query.getAll(key).length === 1 && /^(0|[1-9][0-9]{0,9})$/.test(query.get(key)!))) return null
  const [epoch, generation, revision, requestRevision] = keys.map(k => Number(query.get(k)))
  return {task, run, expected: {epoch, generation, revision, requestRevision, id}}
}

export const terminal = (state: string) => ['done','stopped','failed','expired'].includes(state)
export function unresolved(run: RunProjection) {
  return run.state === 'needs_reconciliation' || run.effects.some(effect =>
    ['uncertain','unresolved','needs_reconciliation'].includes(effect.state) ||
    (['write','notify','stage'].includes(effect.operation) && effect.state === 'claimed' && !effect.result_ref))
}
export function stale(run: RunProjection, now = Date.now()) {
  return run.stale || !(Date.parse(run.deadline) > now)
}
export function sameRun(a: RunProjection, b: RunProjection) {
  return a.run_id === b.run_id && a.generation === b.generation && a.epoch === b.epoch && a.version === b.version &&
    a.revision === b.revision && a.plan_id === b.plan_id && a.state === b.state && a.node_id === b.node_id
}
export function matchDecision(target: Destination, run: RunProjection) {
  const e = target.expected
  return run.run_id === target.run && (!e || (run.generation === e.generation && run.epoch === e.epoch &&
    run.revision === e.revision && run.decision?.id === e.id && run.decision.revision === e.requestRevision))
}

export async function resolveRun(store: RunStore, id: string) {
  const rows = await store.runs(id)
  if (rows.length !== 1 || rows[0].run_id !== id) throw new Error('Run unavailable')
  return rows[0]
}

export async function savedPlan(store: RunStore, run: RunProjection, revision = run.revision): Promise<PlanRevision> {
  const row = await store.read(run.plan_id, revision)
  if (!row || row.plan.plan_id !== run.plan_id || row.plan.revision !== revision) throw new Error('Revision unavailable')
  return row.plan
}
