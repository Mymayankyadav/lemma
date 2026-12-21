import type {Binding, Period, Revision} from '../../habits/rules'
import {listWorkflowTasks} from '../../workflows/hosts'
import {workflowStore, type WorkflowRunView} from '../workflows'
import type {MeasureReading} from './index'
import {validRunSource, type RunSource} from './registry'
import {linkAccess} from './workflowLinks'

/** Count terminal receipts once, by run, in the goal's exact half-open
 * interval. An absent completion time or hidden match cannot mean zero. */
export async function completedRuns(rows: readonly WorkflowRunView[], source: RunSource, window: Period): Promise<MeasureReading> {
  const unique = new Map<string, number>()
  for (const row of rows) {
    if (row.plan_id !== source.plan || row.revision !== source.revision || row.state !== 'done') continue
    const completion = row.events.find(e => e.version === row.version && e.state === 'done')
    const at = Date.parse(completion?.at ?? '')
    if (!Number.isFinite(at)) return {coverage:'partial'}
    if (at < window.start || at >= window.end) continue
    if (row.stale) return {coverage:'hidden'}
    if (unique.has(row.run_id) && unique.get(row.run_id) !== row.version) return {coverage:'partial'}
    unique.set(row.run_id,row.version)
  }
  const bytes = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify([...unique].sort())))
  const version = [...new Uint8Array(bytes)].map(v => v.toString(16).padStart(2,'0')).join('')
  return {coverage:'complete',unit:'count',value:unique.size,as_of:Date.now(),version}
}

export function approveRunSummary(binding: Extract<Binding,{measure:'run.summary'}>, window: Period, rule: Revision) {
  const {current} = linkAccess()
  const {source,alias,digest} = binding
  if (!validRunSource(source) || !rule.bindings.includes(binding) || rule.zone !== window.zone) throw Error('Invalid run source.')
  const expiresAt = Date.now() + 15 * 60_000
  let revoked = false
  const active = () => !revoked && expiresAt > Date.now() && current()
  return {
    scope:{alias}, expiresAt,
    async remove() { revoked = true; return true },
    async read(request: Binding, range: Period, goal: Revision): Promise<MeasureReading> {
      if (!active() || goal.id !== rule.id || goal.version !== rule.version || request.alias !== alias ||
          request.digest !== digest || request.measure !== 'run.summary' ||
          request.source.task !== source.task || request.source.plan !== source.plan ||
          request.source.revision !== source.revision || range.start !== window.start ||
          range.end !== window.end || range.zone !== window.zone) return {coverage:'denied'}
      const store = workflowStore(source.task)
      const [pin,tasks] = await Promise.all([store.read(source.plan,source.revision),listWorkflowTasks()])
      if (!active() || !pin || !tasks.some(t => t.task_ref === source.task && t.participant_ref &&
          Date.parse(t.retention_until) > Date.now())) return {coverage:'denied'}
      const summary = await completedRuns(await store.runs(),source,window)
      return active() ? summary : {coverage:'hidden'}
    },
  }
}
