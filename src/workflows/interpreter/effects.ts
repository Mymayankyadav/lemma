import type { PlanPort } from '../../contracts/index.ts'
import type { Instruction, Program } from './compiler.ts'
import type { Checkpoint, Intent, RunEvent, Values } from './model.ts'
import { bind, lookup, sampleError } from './values.ts'

// Helpers only mutate the private copy made for a single transition.
export function advance(cp: Checkpoint, pc: number | null) {
  cp.pc = pc
  cp.status = 'running'
  cp.reason = 'next'
  cp.pending = []
  delete cp.wait
  delete cp.paused_from
}

export function takePolicy(cp: Checkpoint, policy: 'pause' | 'fail', reason: string) {
  cp.status = policy === 'pause' ? 'paused' : 'failed'
  cp.reason = reason
  delete cp.paused_from
}

export function spend(program: Program, cp: Checkpoint, counter: keyof Checkpoint['spent'], count = 1) {
  if (cp.spent[counter] + count > program.budgets[counter]) {
    takePolicy(cp, 'fail', 'budget_' + counter)
    return false
  }
  cp.spent[counter] += count
  return true
}

export function unresolved(cp: Checkpoint) {
  return cp.pending.some(item => ['stage', 'write', 'notify'].includes(item.operation))
}

function operationKey(cp: Checkpoint, nodeId: string, ordinal: number) {
  return JSON.stringify([cp.run_id, nodeId, cp.frames.map(frame => frame.pass), ordinal])
}

export function issue(program: Program, cp: Checkpoint, op: Instruction): Intent[] {
  const tickets: Intent[] = []
  const deadline = Math.min(cp.deadline_ms, ...cp.frames.map(frame => frame.deadline_ms))
  const expiry = (delay: number) => Math.min(deadline, cp.at_ms + delay)
  const nodeDeadline = 'timeout_ms' in op ? expiry(op.timeout_ms) : deadline
  function add(inputs: Values | null, expected: readonly PlanPort[], resultId = op.node_id, until = nodeDeadline) {
    if (!inputs || Object.values(inputs).some(value => value == null)) {
      takePolicy(cp, program.on_missing, 'missing_input')
      return
    }
    const ordinal = tickets.length
    tickets.push({
      run_id: cp.run_id, revision: cp.revision, epoch: cp.epoch, node_id: op.node_id,
      ordinal, loop_path: cp.frames.map(frame => frame.pass), operation: op.kind,
      key: operationKey(cp, op.node_id, ordinal), attempt: 0,
      result_id: resultId, inputs, expected, deadline_ms: until,
    })
  }
  const receipt = (id: string) => cp.receipts[operationKey(cp, id, 0)] ?? null
  switch (op.kind) {
    case 'group':
      if (spend(program, cp, 'reads', 5)) add({}, op.outputs)
      break
    case 'observe':
      if (spend(program, cp, op.effect === 'capture' ? 'captures' : 'reads')) add({}, op.outputs)
      break
    case 'transform': add(bind(cp, op.inputs), [op.output]); break
    case 'consult':
      if (spend(program, cp, 'agent_calls')) add(bind(cp, op.inputs), op.outputs)
      break
    case 'parallel':
      if (spend(program, cp, 'agent_calls', op.assignments.length)) {
        for (const a of op.assignments) {
          add(bind(cp, a.inputs), [a.output], a.assignment_id, Math.min(nodeDeadline, expiry(a.timeout_ms)))
        }
      }
      break
    case 'stage': add({ document: lookup(cp, op.document) ?? null }, []); break
    case 'request_approval':
      if (spend(program, cp, 'approvals')) add({ stage: receipt(op.staged_by) }, [])
      break
    case 'write':
      if (spend(program, cp, 'writes')) add({ stage: receipt(op.staged_by), decision: receipt(op.approved_by) }, [])
      break
    case 'notify':
      if (spend(program, cp, 'notifications')) add({ message: lookup(cp, op.message) ?? null }, [])
      break
    default: throw new Error('Expected an operation')
  }
  if (cp.status !== 'running') return []
  cp.pending = tickets
  cp.status = op.kind === 'request_approval' ? 'needs_owner' : 'pending'
  cp.reason = op.kind
  return tickets
}

export type Reply = Extract<RunEvent, { key: string }>

export function receive(program: Program, cp: Checkpoint, op: Instruction, ticket: Intent, event: Reply): Intent[] {
  if (event.kind === 'success') {
    if (op.kind === 'request_approval' && event.approved !== true) {
      takePolicy(cp, op.on_denied, 'denied')
      return []
    }
    if (unresolved(cp) || op.kind === 'request_approval') {
      if (!event.receipt) {
        cp.status = 'needs_reconciliation'
        cp.reason = 'missing_receipt'
        return []
      }
      cp.receipts[ticket.key] = event.receipt
    }
    const problem = sampleError(ticket.expected, event.values)
    if (problem) {
      takePolicy(cp, problem === 'missing' ? program.on_missing : program.on_failure, problem + '_result')
      return []
    }
    cp.values[ticket.result_id] = { ...event.values }
    cp.pending = cp.pending.filter(item => item.key !== ticket.key)
    if (!cp.pending.length) advance(cp, op.next)
    return []
  }
  if (event.kind === 'uncertain' || unresolved(cp)) {
    cp.status = 'needs_reconciliation'
    cp.reason = 'unconfirmed'
    return []
  }
  if (event.retryable && op.kind === 'observe' && op.effect === 'read' && ticket.attempt < op.retries) {
    if (!spend(program, cp, 'read_retries') || !spend(program, cp, 'steps') || !spend(program, cp, 'reads')) return []
    const retry = { ...ticket, attempt: ticket.attempt + 1 }
    cp.pending = [retry]
    cp.reason = 'retry'
    return [retry]
  }
  takePolicy(cp, program.on_failure, 'operation_failed')
  return []
}
