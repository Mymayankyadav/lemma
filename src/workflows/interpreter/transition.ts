import type { PlanPredicate } from '../../contracts/index.ts'
import type { Program, Instruction } from './compiler.ts'
import { advance, issue, receive, spend, takePolicy, unresolved } from './effects.ts'
import { readClock, type Clock, type Checkpoint, type RunEvent, type Transition, type Values } from './model.ts'
import { bind, evaluate, sampleError } from './values.ts'

export function startRun(program: Program, runId: string, inputs: Values, clock: Clock, epoch = 0): Checkpoint {
  if (!runId || !Number.isSafeInteger(epoch) || epoch < 0) throw new Error('Invalid run identity')
  const now = readClock(clock)
  const cp: Checkpoint = {
    run_id: runId, plan_id: program.plan_id, revision: program.revision, version: 0, epoch,
    status: 'running', reason: 'start', pc: 0, frames: [], inputs: { ...inputs },
    at_ms: now, deadline_ms: now + program.budgets.deadline_ms,
    choices: {}, values: {}, outputs: {}, pending: [], receipts: {},
    spent: { steps: 0, loop_passes: 0, agent_calls: 0, read_retries: 0, reads: 0,
      captures: 0, approvals: 0, writes: 0, notifications: 0 },
  }
  const problem = sampleError(program.input_schema, inputs)
  if (problem) {
    cp.inputs = {}
    takePolicy(cp, problem === 'missing' ? program.on_missing : program.on_failure, problem + '_input')
  }
  return cp
}

function decide(cp: Checkpoint, id: string, test: PlanPredicate, left = test.left) {
  const result = evaluate(cp, test, left)
  if (result === null && test.on_unknown !== 'otherwise') {
    takePolicy(cp, test.on_unknown, 'unknown_predicate')
    return null
  }
  const choice = result ?? false
  cp.choices[id] = choice
  return choice
}

function limit(cp: Checkpoint, op: Extract<Instruction, { kind: 'repeat' }>, index: number) {
  if (unresolved(cp)) {
    cp.status = 'needs_reconciliation'
    cp.reason = 'unconfirmed'
    return
  }
  if (op.on_limit === 'continue') {
    cp.frames.length = index
    advance(cp, op.next)
    cp.reason = 'repeat_limit'
  } else {
    takePolicy(cp, op.on_limit, 'repeat_limit')
  }
}

function repeat(program: Program, cp: Checkpoint, op: Extract<Instruction, { kind: 'repeat' }>) {
  const previous = cp.frames.at(-1)
  const returning = previous?.pc === cp.pc
  const pass = returning ? previous.pass + 1 : 0
  const { rule } = op
  const enter = rule.kind === 'fixed' ? pass < rule.count
    : decide(cp, op.node_id, rule.predicate, returning ? rule.next_left : undefined)
  if (enter === null) return
  if (!enter) {
    if (returning) cp.frames.pop()
    advance(cp, op.next)
    return
  }
  if (pass >= op.max_passes) {
    limit(cp, op, cp.frames.length - 1)
    return
  }
  if (!spend(program, cp, 'loop_passes')) return
  const start = returning ? Math.max(previous.started_ms + op.interval_ms, cp.at_ms) : cp.at_ms
  const deadline = returning ? previous.deadline_ms : cp.at_ms + op.deadline_ms
  if (returning) cp.frames.pop()
  cp.frames.push({ pc: cp.pc!, node_id: op.node_id, pass, started_ms: start, deadline_ms: deadline })
  advance(cp, op.body_pc)
  if (start > cp.at_ms) {
    cp.wait = { signal: 'interval', until_ms: Math.min(start, deadline) }
    cp.status = 'waiting'
    cp.reason = 'interval'
  }
}

function step(program: Program, cp: Checkpoint, op: Instruction): Transition['intents'] {
  if (!spend(program, cp, 'steps')) return []
  switch (op.kind) {
    case 'start': advance(cp, op.next); break
    case 'branch': {
      const choice = decide(cp, op.node_id, op.predicate)
      if (choice !== null) advance(cp, choice ? op.then_pc : op.else_pc)
      break
    }
    case 'repeat': repeat(program, cp, op); break
    case 'group': {
      const source = program.resources.find(r => r.alias === op.alias && r.kind === 'tab_group')
      cp.status = 'waiting'
      cp.reason = 'group_start'
      cp.wait = {signal:'owner', alias:op.alias, source_version:source!.version, until_ms:cp.deadline_ms}
      break
    }
    case 'wait': {
      const resource = program.resources.find(item => item.alias === op.alias)
      cp.status = 'waiting'
      cp.reason = op.signal
      cp.wait = {
        signal: op.signal, until_ms: cp.at_ms + op.timeout_ms,
        ...(resource && { alias: resource.alias, source_version: resource.version }),
      }
      break
    }
    case 'end': {
      const result = bind(cp, op.outputs)
      if (!result) takePolicy(cp, program.on_missing, 'missing_output')
      else {
        cp.outputs = result
        cp.status = 'done'
        cp.reason = 'end'
        cp.frames = []
        cp.pc = null
      }
      break
    }
    default: return issue(program, cp, op)
  }
  return []
}

function timeout(program: Program, cp: Checkpoint, op: Instruction) {
  if (cp.status === 'paused' || cp.status === 'needs_reconciliation') return false
  const index = cp.frames.findIndex(frame => cp.at_ms >= frame.deadline_ms)
  if (index >= 0) {
    const loop = program.instructions[cp.frames[index].pc]
    if (loop.kind !== 'repeat') throw new Error('Invalid loop cursor')
    limit(cp, loop, index)
    return true
  }
  if (cp.wait && cp.at_ms >= cp.wait.until_ms) {
    if (cp.wait.signal === 'interval') {
      advance(cp, cp.pc)
    } else if (op.kind === 'wait') {
      if (op.on_timeout === 'continue') {
        advance(cp, op.next)
        cp.reason = 'wait_timeout'
      } else takePolicy(cp, op.on_timeout, 'wait_timeout')
    }
    return true
  }
  if (op.kind !== 'wait' && 'on_timeout' in op && cp.pending.some(item => cp.at_ms >= item.deadline_ms)) {
    takePolicy(cp, op.on_timeout, 'operation_timeout')
    return true
  }
  return false
}

/** Consume at most one event or instruction. Only the returned checkpoint
 * changes. Hosts must persist checkpoint and intents together before dispatch. */
export function transition(program: Program, previous: Checkpoint, event: RunEvent, clock: Clock): Transition {
  const unchanged: Transition = { checkpoint: previous, intents: [] }
  if (program.plan_id !== previous.plan_id || program.revision !== previous.revision) {
    throw new Error('Plan revision mismatch')
  }
  if (['stopped', 'expired', 'failed', 'done'].includes(previous.status)) return unchanged
  if (event.run_id !== previous.run_id || event.revision !== previous.revision || event.epoch !== previous.epoch) {
    return unchanged
  }
  const cp = structuredClone(previous)
  const op = program.instructions[cp.pc!]
  if (!op) throw new Error('Invalid checkpoint cursor')
  const changed: Transition = { checkpoint: cp, intents: [] }
  cp.version++
  cp.at_ms = Math.max(previous.at_ms, readClock(clock))

  // An owner Stop fences even a delivery that raced ahead by one version.
  if (event.kind === 'stop') {
    cp.status = 'stopped'
    cp.reason = 'owner_stop'
    cp.epoch++
    return changed
  }
  if (cp.at_ms >= cp.deadline_ms) {
    cp.status = 'expired'
    cp.reason = 'deadline'
    return changed
  }
  if (event.version !== previous.version) return unchanged
  if (timeout(program, cp, op)) return changed

  if (event.kind === 'pause' && cp.status !== 'paused' && cp.status !== 'needs_reconciliation') {
    takePolicy(cp, 'pause', 'owner_pause')
    cp.paused_from = previous.status
    return changed
  }
  if (cp.status === 'paused') {
    if (event.kind !== 'resume' || !cp.paused_from) return unchanged
    cp.status = cp.paused_from
    cp.reason = 'resumed'
    delete cp.paused_from
    timeout(program, cp, op)
    return changed
  }
  if (cp.status === 'waiting') {
    if (op.kind === 'group') {
      if (event.kind !== 'group_start' || event.visible !== true || event.alias !== op.alias ||
          event.source_version !== cp.wait?.source_version || !Array.isArray(event.pages) ||
          event.pages.length < 1 || event.pages.length > 5 ||
          Array.from(event.pages).some(page => page?.private !== false)) return unchanged
      delete cp.wait
      cp.status = 'running'
      changed.intents = issue(program, cp, op)
      return changed
    }
    if (event.kind !== 'signal' || !cp.wait || cp.wait.signal === 'time' ||
        event.signal !== cp.wait.signal || event.alias !== cp.wait.alias ||
        event.source_version !== cp.wait.source_version) return unchanged
    advance(cp, op.next)
    cp.reason = 'signal'
    return changed
  }
  if ('key' in event) {
    const ticket = cp.pending.find(item => item.key === event.key && item.attempt === event.attempt)
    if (!ticket || (cp.status === 'needs_reconciliation' && event.kind !== 'success')) return unchanged
    changed.intents = receive(program, cp, op, ticket, event)
    return changed
  }
  if (cp.status !== 'running' || event.kind !== 'tick') return unchanged
  changed.intents = step(program, cp, op)
  return changed
}
