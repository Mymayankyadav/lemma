import type { Program } from './compiler.ts'
import { eventFor, fakeClock, type Checkpoint, type EventData, type RunEvent, type Values } from './model.ts'
import { startRun, transition } from './transition.ts'

export interface TimedEvent {
  at_ms: number
  event: RunEvent
}

/** Reuse the original stamps when replaying. Restamping would turn an old
 * report into an eligible one and conceal duplicate-delivery errors. */
export function replay(program: Program, checkpoint: Checkpoint, history: readonly TimedEvent[]) {
  const clock = fakeClock()
  return history.map(({ at_ms, event }) => {
    clock.set(at_ms)
    const result = transition(program, checkpoint, event, clock)
    checkpoint = result.checkpoint
    return result
  })
}

type Sample = { after_ms: number } & (
  | { kind: 'success'; values: Values; receipt?: string; approved?: boolean }
  | { kind: 'failure'; retryable: boolean }
  | { kind: 'uncertain' }
  | { kind: 'signal' }
)
export type Samples = Readonly<Record<string, readonly Sample[]>>

export type PreviewStep = {
  at_ms: number
  node_id: string
  path: number[]
  choice?: boolean
  requests: string[]
  status: Checkpoint['status']
  reason: string
}

/** Drive the same machine using only supplied samples. Without a sample,
 * stop at a request or take the declared wait timeout. No delivery adapter. */
export function simulate(program: Program, inputs: Values, samples: Samples = {}, nowMs = 0) {
  const clock = fakeClock(nowMs)
  let cp = startRun(program, 'preview', inputs, clock)
  const trace: PreviewStep[] = []
  const offsets = new Map<string, number>()
  const sample = (id: string) => {
    const i = offsets.get(id) ?? 0
    offsets.set(id, i + 1)
    if (!Object.hasOwn(samples, id)) return undefined
    const item = samples[id][i]
    if (item && (!Number.isSafeInteger(item.after_ms) || item.after_ms < 0)) {
      throw new RangeError('Invalid sample delay')
    }
    return item
  }
  // Each instruction consumes a step. Each step may also produce a wait or
  // reply. Parallel joins add at most the bounded number of agent replies.
  const limit = 2 * program.budgets.steps + program.budgets.agent_calls + program.maximum.reads
  while (trace.length < limit && cp.pc !== null) {
    const op = program.instructions[cp.pc]
    const due = Math.min(cp.deadline_ms, ...cp.frames.map(frame => frame.deadline_ms),
      ...cp.pending.map(item => item.deadline_ms))
    let action: EventData = { kind: 'tick' }
    if (cp.status === 'waiting' && cp.wait) {
      const { signal, alias, source_version, until_ms } = cp.wait
      const wake = signal === 'interval' || signal === 'time' ? undefined : sample(op.node_id)
      if (op.kind === 'group') {
        if (!wake || wake.kind === 'signal' || !alias || !source_version) break
        // A preview uses only invented handles. Keep the supplied table
        // sample for the reply after the simulated Start.
        offsets.set(op.node_id, offsets.get(op.node_id)! - 1)
        action = {kind:'group_start',alias,source_version,visible:true,
          pages:[{private:false}]}
      } else if (wake?.kind === 'signal' && signal !== 'interval') {
        clock.set(Math.min(due, until_ms, cp.at_ms + wake.after_ms))
        action = { kind: 'signal', signal, alias, source_version }
      } else {
        clock.set(Math.min(due, until_ms))
      }
    } else if (cp.status === 'pending' || cp.status === 'needs_owner') {
      const { result_id, key, attempt } = cp.pending[0]
      const result = sample(result_id)
      if (!result || result.kind === 'signal') break
      clock.set(Math.min(due, cp.at_ms + result.after_ms))
      action = { ...result, key, attempt }
    } else if (cp.status !== 'running') break
    const { checkpoint, intents } = transition(program, cp, eventFor(cp, action), clock)
    if (checkpoint === cp) break
    trace.push({
      at_ms: checkpoint.at_ms, node_id: op.node_id, path: cp.frames.map(frame => frame.pass),
      ...(op.kind === 'branch' && { choice: checkpoint.choices[op.node_id] }),
      requests: intents.map(item => item.result_id), status: checkpoint.status, reason: checkpoint.reason,
    })
    cp = checkpoint
  }
  return { trace, checkpoint: cp, maximum: program.maximum }
}
