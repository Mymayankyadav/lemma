import { describe, expect, it, vi } from 'vitest'
import fixtures from '../../../contracts/v3/workflow-plan.fixtures.json'
import {
  compilePlan, eventFor, fakeClock, replay, simulate, startRun, transition,
  type Checkpoint, type Program, type Samples, type TimedEvent,
} from '../../../src/workflows/interpreter'
import android from './os-l69-android-vectors.json'

const clone = (data: unknown) => JSON.parse(JSON.stringify(data))
const draft = (index = 0) => clone(fixtures.valid[index])
const nested = compilePlan(draft())
const vectors = android.vectors
const sample = { again: true, limit: 10 }

describe('OS-L69 portable compilation', () => {
  it('uses stable, detached instructions and explicit offsets for branch, body, exit and continuation', () => {
    const source = draft()
    const program = compilePlan(source)
    source.root.nodes[1].max_passes = 8
    expect(clone(program)).toEqual(android.programs.nested)
    expect(compilePlan(draft(1))).toEqual(android.programs.zero)
    expect(Object.isFrozen(program)).toBe(true)
    expect(Object.isFrozen(program.instructions)).toBe(true)
    expect(program.instructions.every(Object.isFrozen)).toBe(true)
    expect(program.instructions[1]).toMatchObject({ kind: 'repeat', body_pc: 2, next: 6, max_passes: 2 })
    expect(program.instructions[3]).toMatchObject({ kind: 'branch', then_pc: 4, else_pc: 5 })
    expect(program.instructions[4].next).toBe(1)
    expect(program.instructions[5].next).toBe(1)
    expect(program.instructions.at(-1)?.next).toBeNull()
    expect(program.instructions.every(op => !('body' in op || 'then_block' in op || 'else_block' in op))).toBe(true)
    expect(program).not.toHaveProperty('root')
    expect(compilePlan(clone(fixtures.valid[0]))).toEqual(program)
  })

  it('compiles no arbitrary jumps or unbound references', () => {
    for (const invalid of [...fixtures.invalid, ...fixtures.semanticInvalid.map(item => item.plan)]) {
      expect(() => compilePlan(clone(invalid))).toThrow()
    }
  })

  it('executes the same no-effect path after a scoped event or goal start', () => {
    for (const index of [2, 3]) {
      const result = simulate(compilePlan(draft(index)), {})
      expect(result.trace.map(row => row.node_id)).toEqual(['start', 'end'])
      expect(result.checkpoint.status).toBe('done')
      expect(result.checkpoint.spent.steps).toBe(2)
    }
  })
})

describe('OS-L69 Android replay', () => {
  it.each(vectors)('matches $name and reproduces all suffixes from serialized checkpoints', vector => {
    const program: Program = clone(android.programs[vector.program as keyof typeof android.programs])
    const history: TimedEvent[] = clone(vector.history)
    const initial = startRun(program, vector.run_id, clone(vector.inputs), fakeClock(android.start_ms))
    const before = clone(initial)
    const results = replay(program, initial, history)
    expect(initial).toEqual(before)
    results.forEach(({ checkpoint, intents }, i) => {
      const { version, epoch, pc, status, reason } = checkpoint
      expect({ version, epoch, pc, status, reason, requests: intents.map(item => item.result_id) },
        'event ' + i).toEqual(vector.history[i].expect)
    })
    const checkpoints = [initial, ...results.map(item => item.checkpoint)]
    checkpoints.forEach((cp, i) => {
      expect(replay(clone(program), clone(cp), history.slice(i)), 'checkpoint ' + i).toEqual(results.slice(i))
    })
  })

  it('keeps an effect identity across attempts and honors out-of-order joins and durable receipts', () => {
    const vector = vectors.find(item => item.name === 'write')!
    const initial = startRun(nested, vector.run_id, sample, fakeClock())
    const run = replay(nested, initial, clone(vector.history))
    const requests = run.flatMap(row => row.intents)
    const [first, second] = requests
    expect(first.key).toBe(second.key)
    expect([first.attempt, second.attempt]).toEqual([0, 1])
    expect(first.loop_path).toEqual([0])
    expect(run[4].checkpoint).toEqual(run[3].checkpoint)
    expect(requests.find(item => item.node_id === 'format')?.inputs).toEqual({ worker: 'sample', reviewer: 'ok' })
    const writes = requests.filter(item => item.operation === 'write')
    expect(writes).toHaveLength(1)
    expect(writes[0].inputs).toEqual({ stage: 'staged', decision: 'approved' })
    expect(run.at(-1)?.checkpoint.outputs).toEqual({ summary: 'fixture-document' })
    expect(run.at(-1)?.checkpoint.receipts[writes[0].key]).toBe('written')
  })
})

describe('OS-L69 pure previews', () => {
  it('counts fixed iterations on [0, count) and spends no body budget at zero', () => {
    for (let count = 0; count <= 12; count++) {
      const plan = draft(1)
      const repeat = plan.root.nodes[1]
      repeat.rule.count = repeat.max_passes = count
      repeat.max_passes = Math.max(1, count)
      repeat.deadline_ms = 20000
      const { checkpoint, trace, maximum } = simulate(compilePlan(plan), {})
      const passes = trace.filter(row => row.node_id === 'delay' && row.status === 'waiting')
      expect(passes.map(row => row.path[0])).toEqual(Array.from({ length: count }, (_, i) => i))
      expect(checkpoint.status).toBe('done')
      expect(checkpoint.spent.steps).toBe(maximum.steps)
      expect(checkpoint.spent.loop_passes).toBe(count)
    }
  })

  it('preserves outer frames and clears the inner pass on reentry', () => {
    const plan = draft(1)
    const outer = plan.root.nodes[1]
    const inner = clone(outer)
    outer.rule.count = outer.max_passes = 2
    inner.rule.count = inner.max_passes = 2
    inner.node_id = 'inner'
    outer.body.nodes = [inner]
    const { trace, checkpoint } = simulate(compilePlan(plan), {})
    expect(trace.filter(s => s.node_id === 'delay' && s.status === 'waiting').map(s => s.path))
      .toEqual([[0, 0], [0, 1], [1, 0], [1, 1]])
    expect(checkpoint.spent.loop_passes).toBe(6)
    expect(checkpoint.frames).toEqual([])
    expect(checkpoint.status).toBe('done')
  })

  it('tracks both chosen edges, loop feedback, intervals and maximum requests without live adapters', () => {
    const samples: Samples = {
      read: [
        { kind: 'success', values: { reading: 1, again: true }, after_ms: 0 },
        { kind: 'success', values: { reading: 11, again: false }, after_ms: 0 },
      ],
      advise: [{ kind: 'success', values: { message: 'sample' }, after_ms: 1 }],
      change: [{ kind: 'signal', after_ms: 5 }],
    }
    const network = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Unexpected fetch'))
    try {
      const result = simulate(nested, sample, samples)
      expect(result.trace.filter(row => row.node_id === 'choose').map(row => row.choice)).toEqual([true, false])
      expect(result.trace.filter(row => row.node_id === 'read' && row.status === 'pending')
        .map(row => row.at_ms)).toEqual([0, 1000])
      expect(result.maximum).toMatchObject({ agent_calls: 4, approvals: 1, reads: 4, captures: 0, writes: 1 })
      expect(result.checkpoint.spent).toMatchObject({ agent_calls: 3, reads: 2, loop_passes: 2 })
      expect(result.checkpoint.pending.map(item => item.result_id)).toEqual(['worker', 'reviewer'])
      expect(simulate(nested, sample, samples)).toEqual(result)
      expect(network).not.toHaveBeenCalled()
    } finally {
      network.mockRestore()
    }
  })

  it.each(['pause', 'fail', 'otherwise'])('routes unknown predicates through %s', policy => {
    const plan = draft()
    plan.root.nodes[1].rule.predicate.on_unknown = policy
    const cp = simulate(compilePlan(plan), { again: null, limit: 1 }).checkpoint
    expect(cp.status).toBe(policy === 'pause' ? 'paused' : policy === 'fail' ? 'failed' : 'pending')
    expect(cp.spent.loop_passes).toBe(0)
    if (policy === 'otherwise') expect(cp.choices.loop).toBe(false)
    else expect(cp.reason).toBe('unknown_predicate')
  })

  it('separates missing arguments from invalid types and missing responses', () => {
    expect(simulate(nested, {}).checkpoint).toMatchObject({ status: 'paused', reason: 'missing_input' })
    expect(simulate(nested, { again: true, limit: 'wrong' }).checkpoint).toMatchObject({
      status: 'failed', reason: 'invalid_input',
    })
    expect(simulate(nested, sample, { read: [{ kind: 'success', values: { reading: 1 }, after_ms: 0 }] })
      .checkpoint).toMatchObject({ status: 'paused', reason: 'missing_result' })
    expect(simulate(nested, sample, { read: [{ kind: 'success', values: { reading: '1', again: true }, after_ms: 0 }] })
      .checkpoint).toMatchObject({ status: 'failed', reason: 'invalid_result' })
  })

  it('bounds retries to safe reads, with success before any further retry', () => {
    const failure = { kind: 'failure', retryable: true, after_ms: 1 } as const
    const failed = simulate(nested, sample, { read: [failure, failure, failure] })
    expect(failed.checkpoint.status).toBe('failed')
    expect(failed.checkpoint.spent).toMatchObject({ reads: 2, read_retries: 1 })
    expect(failed.trace.flatMap(row => row.requests)).toEqual(['read', 'read'])
    const success = { kind: 'success', values: { reading: 1, again: false }, after_ms: 1 } as const
    const done = simulate(nested, sample, { read: [success, failure], advise: [failure] })
    expect(done.trace.flatMap(row => row.requests)).toEqual(['read', 'advise'])
    expect(done.checkpoint.spent.read_retries).toBe(0)
    expect(done.checkpoint.status).toBe('failed')
  })

  it('takes the operation timeout before accepting the last possible result', () => {
    const read = { kind: 'success', values: { reading: 1, again: false }, after_ms: 0 } as const
    const late = { kind: 'success', values: { message: 'late' }, after_ms: 15000 } as const
    const cp = simulate(nested, sample, { read: [read], advise: [late] }).checkpoint
    expect(cp).toMatchObject({ status: 'paused', reason: 'operation_timeout' })
    expect(cp.values).not.toHaveProperty('advise')
    const join = simulate(nested, { ...sample, again: false }, { worker: [{ ...late, after_ms: 3000 }] })
    expect(join.checkpoint).toMatchObject({ status: 'failed', reason: 'operation_timeout' })
  })
})

describe('OS-L69 checkpoint fences', () => {
  const waiting: Program = clone(android.programs.waiting)
  const waitAt = () => {
    const clock = fakeClock()
    const start = startRun(waiting, 'clock', {}, clock)
    const next = transition(waiting, start, eventFor(start, { kind: 'tick' }), clock).checkpoint
    clock.set(1)
    const cp = transition(waiting, next, eventFor(next, { kind: 'tick' }), clock).checkpoint
    return { clock, cp }
  }

  it('rejects the wrong program and ignores stale event fields before advancing', () => {
    const { clock, cp } = waitAt()
    const event = eventFor(cp, { kind: 'signal', alias: 'selected_tab', source_version: 1, signal: 'page_ready' })
    const changed = { ...waiting, revision: cp.revision + 1 }
    expect(() => transition(changed, cp, event, clock)).toThrow(/revision mismatch/)
    for (const mismatch of [
      { revision: 2 }, { epoch: 4 }, { run_id: 'different' }, { version: 0 },
      { alias: 'different' }, { source_version: 0 }, { signal: 'owner' as const },
    ]) {
      expect(transition(waiting, cp, { ...event, ...mismatch }, clock)).toEqual({ checkpoint: cp, intents: [] })
    }
    expect(transition(waiting, cp, event, clock).checkpoint.pc).toBe(2)
  })

  it('pauses without losing the cursor and rechecks the wait deadline on resume', () => {
    const { clock, cp } = waitAt()
    const pause = transition(waiting, cp, eventFor(cp, { kind: 'pause' }), clock).checkpoint
    expect(pause).toMatchObject({ status: 'paused', wait: cp.wait, pc: cp.pc })
    const signal = eventFor(pause, { kind: 'signal', signal: 'page_ready', alias: 'selected_tab', source_version: 1 })
    expect(transition(waiting, pause, signal, clock).checkpoint).toEqual(pause)
    clock.set(250)
    expect(transition(waiting, pause, eventFor(pause, { kind: 'resume' }), clock).checkpoint)
      .toMatchObject({ pc: 2, reason: 'wait_timeout', status: 'running' })
  })

  it('fences a late result even when Stop races a newer checkpoint at the deadline', () => {
    const { clock, cp } = waitAt()
    const event = eventFor(cp, { kind: 'stop' })
    const newer = transition(waiting, cp, eventFor(cp, { kind: 'pause' }), clock).checkpoint
    clock.set(newer.deadline_ms)
    const stopped = transition(waiting, newer, event, clock)
    expect(stopped.checkpoint).toMatchObject({ status: 'stopped', epoch: 1 })
    expect(stopped.intents).toEqual([])
    expect(transition(waiting, stopped.checkpoint, event, clock)).toEqual(stopped)
  })

  it('expires before accepting a success or scheduling a retry at the exact deadline', () => {
    const cp = simulate(nested, sample).checkpoint
    const { key, attempt } = cp.pending[0]
    const clock = fakeClock(cp.deadline_ms)
    for (const event of [
      eventFor(cp, { kind: 'success', key, attempt, values: { again: false, reading: 1 } }),
      eventFor(cp, { kind: 'failure', key, attempt, retryable: true }),
    ]) {
      const { checkpoint, intents } = transition(nested, cp, event, clock)
      expect(intents).toEqual([])
      expect(checkpoint).toMatchObject({ status: 'expired', spent: { read_retries: 0 } })
      expect(checkpoint.values).toEqual({})
    }
  })

  it('uses the first stop condition of the enclosing loop and ignores a late body response', () => {
    const result = simulate(nested, sample, {
      read: [{ kind: 'success', values: { again: true, reading: 1 }, after_ms: 50000 }],
    })
    expect(result.trace.find(row => row.reason === 'repeat_limit')).toBeDefined()
    expect(result.checkpoint.values).toEqual({})
    expect(result.trace.flatMap(row => row.requests)).toEqual(['read', 'worker', 'reviewer'])
  })

  it('does not submit on denial or repeat an unconfirmed write on restart', () => {
    const vector = vectors.find(item => item.name === 'write')!
    const initial = startRun(nested, vector.run_id, sample, fakeClock())
    const rows = replay(nested, initial, clone(vector.history))
    const owner = rows.find(row => row.checkpoint.status === 'needs_owner')!.checkpoint
    const clock = fakeClock(40)
    function withoutReceipt(cp: Checkpoint) {
      const { key, attempt } = cp.pending[0]
      return transition(nested, cp, eventFor(cp, { kind: 'success', key, attempt, values: {} }), clock)
    }
    expect(withoutReceipt(owner).checkpoint).toMatchObject({ status: 'failed', reason: 'denied' })
    const write = rows.find(row => row.intents[0]?.operation === 'write')!.checkpoint
    const recovered = withoutReceipt(clone(write))
    expect(recovered.intents).toEqual([])
    expect(recovered.checkpoint).toMatchObject({ status: 'needs_reconciliation', reason: 'missing_receipt' })
    expect(transition(nested, recovered.checkpoint, eventFor(recovered.checkpoint, { kind: 'tick' }), clock))
      .toEqual(recovered)
    const stop = transition(nested, write, eventFor(write, { kind: 'stop' }), clock)
    expect(stop.checkpoint.pending).toEqual(write.pending)
    expect(stop.intents).toEqual([])
  })

  it('rejects invalid clocks and handles backward wall time without extending the deadline', () => {
    expect(() => startRun(waiting, 'clock', {}, fakeClock(Infinity))).toThrow(/time/)
    const { cp, clock } = waitAt()
    clock.set(0)
    const { checkpoint } = transition(waiting, cp, eventFor(cp, { kind: 'pause' }), clock)
    expect(checkpoint.at_ms).toBe(cp.at_ms)
    expect(checkpoint.deadline_ms).toBe(cp.deadline_ms)
  })
})
