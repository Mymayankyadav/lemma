import {authGeneration, authOwner} from '../authBoundary'
import {isFlagOn} from '../../flags'
import {validatePlan, type PlanRevision} from '../../workflows/plan'
import {maxActions, recordWindow} from '../../workflows/routines/trace'
import {workflowStore, type WorkflowRunView} from './index'

export type HistoryBackend = Pick<ReturnType<typeof workflowStore>, 'read' | 'runs'>
function live(row: WorkflowRunView) {
  return !row.stale && Date.parse(row.deadline) > Date.now()
}
export function available(row: WorkflowRunView) {
  return live(row) && ['running','waiting','pending','needs_owner'].includes(row.state)
}

/** Run projections cannot attest to a browser tab's profile. Reject those
 * sessions entirely. A verified Personal source may use recordWindow directly. */
function permitted(plan: PlanRevision) {
  return !plan.permitted_operations.includes('capture') && !plan.resources.some(r => r.kind === 'tab') &&
    ![...plan.input_schema,...plan.output_schema].some(p => p.value_type === 'capture')
}

export async function beginCapture(store: HistoryBackend, selected: WorkflowRunView) {
  const owner = authOwner(), generation = authGeneration()
  const current = () => !!owner && authOwner() === owner && authGeneration() === generation && isFlagOn('workflows')
  if (!owner || !current() || !available(selected)) throw new Error('Select an active run.')
  const {run_id, plan_id, revision, epoch} = selected
  async function read() {
    const records = await store.runs(run_id)
    const r = records[0]
    if (!current() || records.length !== 1 || r.run_id !== run_id || r.epoch !== epoch ||
        r.generation !== selected.generation || r.plan_id !== plan_id || r.revision !== revision ||
        !live(r) || ['expired','stopped'].includes(r.state)) {
      throw new Error('Recording access expired.')
    }
    return r
  }
  const saved = await store.read(plan_id, revision)
  if (!saved) throw new Error('Revision missing.')
  const {plan} = validatePlan(saved.plan)
  if (plan.plan_id !== plan_id || plan.revision !== revision || !permitted(plan)) {
    throw new Error('This session cannot be recorded.')
  }
  const baseline = await read()
  if (!available(baseline) || baseline.version < selected.version) throw new Error('Run no longer active.')
  const recorder = recordWindow(owner, run_id, plan, current)
  let stopAt = recorder.deadline
  function endWindow() { stopAt = Math.min(stopAt, Date.now()) }
  let version = baseline.version
  let checkpointNode = baseline.node_id, checkpointState = baseline.state
  let paused = false
  let closed = false
  function discard() { closed = true; recorder.discard() }
  async function update() {
    try {
      // Only a read started at or after the cutoff covers the end of the window.
      const finalSample = Date.now() >= stopAt
      const row = await read()
      if (closed || version > row.version) throw new Error('Recording closed.')
      for (const event of row.events) {
        if (event.version <= version) continue
        if (event.version !== version + 1) throw new Error('Missing history.')
        version = event.version
        // Owner controls advance the version but restore the same checkpoint.
        // Consume only an adjacent pause/restore pair, never repeated worker steps.
        if (event.state === 'paused') {
          paused = event.node_id === checkpointNode
          continue
        }
        const resumed = paused && event.node_id === checkpointNode && event.state === checkpointState
        paused = false
        checkpointNode = event.node_id
        checkpointState = event.state
        if (resumed || Date.parse(event.at) > stopAt) continue
        if (['stopped','expired','failed','needs_reconciliation'].includes(event.state)) continue
        // The projection omits an event version on receipts. An old receipt
        // for the same step cannot establish evidence for this occurrence.
        const evidence = !['pending','needs_owner'].includes(event.state)
        recorder.appendSnapshot({owner: owner!, session: run_id, node: event.node_id, at: Date.parse(event.at),
          scope: 'personal', secret: false, related: true, evidence})
      }
      if (version !== row.version) throw new Error('Missing history.')
      // An existing recording can span a live owner pause. A new recording
      // still needs an active run, and a worker pause still ends the window.
      const ownerPaused = row.state === 'paused' && row.owner_paused && live(row)
      const ended = !ownerPaused && !available(row)
      return {count: recorder.count(), done: ended || finalSample || recorder.count() >= maxActions}
    } catch { discard(); throw new Error('Recording cannot continue.') }
  }
  async function verify() {
    try {
      await read()
      const pin = await store.read(plan_id, revision)
      if (closed || !current() || !pin || JSON.stringify(pin.plan) !== JSON.stringify(plan)) throw new Error('Plan changed.')
    } catch { discard(); throw new Error('Recording access expired.') }
  }
  return {update, endWindow, finish: recorder.finish, discard, verify}
}
