import { routineRef, validRoutineRef } from '../../../../src/workflows/routines/handles.ts'
import schema from '../../../../contracts/v3/workflow-advance.schema.json' with { type: 'json' }
import type { WorkflowAdvance, WorkflowCheckpoint } from '../../../../src/contracts/index.ts'
import type { LifeDatabase } from '../life-gateway.ts'
import type { OAuthCaller } from '../life-profile.ts'
import { isObject, matchesInput, uuid, type JsonObject, type InputSchema } from '../life-schema.ts'
import { driveCaller, driveRpc, requireDriveMember } from './records.ts'
import { driveRef, isDriveRef } from './refs.ts'

const advanceShape = schema as unknown as InputSchema
const checkpointShape = schema.$defs.Checkpoint as unknown as InputSchema
const int = (input: unknown): input is number =>
  typeof input === 'number' && Number.isSafeInteger(input) && input >= 0 && input <= 2147483647

function identifier(input: unknown) {
  if (typeof input !== 'string' || !uuid.test(input)) throw new Error('Invalid workflow identity')
  return input
}

function delivery(row: unknown) {
  if (!isObject(row) || !int(row.attempt) || row.attempt > 2 || !int(row.ordinal) || row.ordinal > 3 ||
    !matchesInput(schema.$defs.Request.properties.node_id as InputSchema, row.node_id) ||
    !matchesInput(schema.$defs.Request.properties.loop_path as InputSchema, row.loop_path) ||
    !matchesInput(schema.$defs.Request.properties.operation as InputSchema, row.operation) ||
    routineRef(row.input_ref) || !isDriveRef(row.input_ref) || typeof row.expires_at !== 'string' || !(Date.parse(row.expires_at) > Date.now())) {
    throw new Error('Invalid workflow delivery')
  }
  return {
    delivery_id: identifier(row.delivery_id), assignment_id: identifier(row.assignment_id), attempt: row.attempt,
    node_id: row.node_id, loop_path: row.loop_path, ordinal: row.ordinal, operation: row.operation,
    input_ref: row.input_ref, expires_at: row.expires_at,
  }
}

/** The authenticated adapter supplies task and binding separately from any
 * worker payload. No direct rows, agent invocation or Inbox lease is exposed. */
type SignedRelay = {action:'workflow_claim'|'workflow_advance';relay:()=>Promise<unknown>}
export function workflowWorker(db: LifeDatabase, caller: OAuthCaller | SignedRelay, task: string, binding: string, signal: AbortSignal) {
  driveRef(binding)
  async function invoke(action: SignedRelay['action'], args: JsonObject) {
    if ('relay' in caller) {
      if (caller.action !== action) throw new Error('Workflow operation mismatch')
      return caller.relay()
    }
    await requireDriveMember(db, caller, task, signal, ['main'])
    return driveRpc(db, action, {...driveCaller(caller, task), ...args}, signal)
  }

  return {
    async claim(run: string, epoch: number) {
      identifier(run)
      if (!int(epoch)) throw new Error('Invalid workflow epoch')
      const row = await invoke('workflow_claim', { p_run: run, p_binding: binding, p_epoch: epoch })
      if (row === null) return null
      if (!isObject(row) || row.run_id !== run || row.epoch !== epoch || row.binding_id !== binding ||
        !int(row.version) || !int(row.revision) || row.revision === 0 ||
        !matchesInput(schema.$defs.Request.properties.node_id as InputSchema, row.plan_id) ||
        typeof row.lease_until !== 'string' || typeof row.deadline !== 'string' ||
        !(Date.parse(row.lease_until) > Date.now() && Date.parse(row.deadline) >= Date.parse(row.lease_until)) ||
        !matchesInput(checkpointShape, row.checkpoint) || !Array.isArray(row.pending)) {
        throw new Error('Invalid workflow lease')
      }
      const checkpoint = row.checkpoint as WorkflowCheckpoint
      if (routineRef(checkpoint.value_ref) && (!validRoutineRef(checkpoint.value_ref) ||
          checkpoint.steps !== 0 || checkpoint.loop_path.length || row.pending.length)) {
        throw new Error('Invalid routine entry')
      }
      if ('relay' in caller && (!isObject(row.inputs) || Object.values(row.inputs).some(value =>
        !(typeof value === 'string' && value.length <= 512 || typeof value === 'boolean' || Number.isFinite(value))))) {
        throw new Error('Invalid input snapshot')
      }
      return {
        ...('relay' in caller ? {inputs:row.inputs} : {}),
        run_id: run, plan_id: row.plan_id, binding_id: binding, revision: row.revision, version: row.version, epoch,
        lease_id: identifier(row.lease_id), lease_until: row.lease_until, deadline: row.deadline,
        checkpoint, pending: row.pending.map(delivery),
      }
    },
    async advance(value: unknown) {
      if (!matchesInput(advanceShape, value)) throw new Error('Invalid workflow transition')
      const batch = structuredClone(value) as WorkflowAdvance
      if (routineRef(batch.checkpoint.value_ref) || batch.requests.some(r => routineRef(r.input_ref)) ||
          batch.receipts.some(r => routineRef(r.result_ref))) {
        throw new Error('Owner inputs cannot be delegated')
      }
      if (batch.binding_id !== binding) throw new Error('Workflow binding mismatch')
      const row = await invoke('workflow_advance', { p_batch: batch })
      if (!isObject(row) || row.run_id !== batch.run_id || row.epoch !== batch.epoch ||
          row.version !== batch.expected_version + 1 || row.event_id !== batch.event_id ||
          !Array.isArray(row.deliveries) || row.deliveries.length !== batch.requests.length) {
        throw new Error('Invalid workflow receipt')
      }
      return { run_id: row.run_id, version: row.version, epoch: row.epoch, event_id: row.event_id,
        deliveries: row.deliveries.map(identifier) }
    },
  }
}
