import type { PlanPort, PlanSignal } from '../../contracts/index.ts'
import type { PlanCost } from '../plan/index.ts'
import type { Instruction } from './compiler.ts'

// Record, document, table and capture values are opaque handles. A transition
// never dereferences one. Null means an unavailable observation, distinct from 0.
export type Value = string | number | boolean | null
export type Values = Readonly<Record<string, Value>>
export interface Clock { now(): number }

export function fakeClock(initialMs = 0) {
  let now = initialMs
  return { now: () => now, set: (timeMs: number) => { now = timeMs } }
}

export function readClock(clock: Clock) {
  const ms = clock.now()
  if (!Number.isSafeInteger(ms) || ms < 0 || ms > Number.MAX_SAFE_INTEGER - 2147483647) {
    throw new RangeError('Invalid workflow time')
  }
  return ms
}

export type Stamp = {
  run_id: string
  revision: number
  epoch: number
  version: number
}

export type Delivery = { key: string; attempt: number }
export type EventData =
  | { kind: 'tick' | 'pause' | 'resume' | 'stop' }
  // Sent by the foreground phone after Start. The bridge must recheck the
  // live group just before reading. No address or page name is replayed.
  | { kind:'group_start'; alias:string; source_version:number; visible:boolean; pages:readonly {private:boolean}[] }
  | { kind: 'signal'; signal: PlanSignal; alias?: string; source_version?: number }
  | (Delivery & { kind: 'success'; values: Values; receipt?: string; approved?: boolean })
  | (Delivery & { kind: 'failure'; retryable: boolean })
  | (Delivery & { kind: 'uncertain' })
export type RunEvent = Stamp & EventData
export type Frame = {
  pc: number
  node_id: string
  pass: number
  deadline_ms: number
  started_ms: number
}

export type Intent = Delivery & {
  run_id: string
  revision: number
  epoch: number
  node_id: string
  ordinal: number
  loop_path: number[]
  operation: Instruction['kind']
  result_id: string
  expected: readonly PlanPort[]
  deadline_ms: number
  inputs: Values
}

export type Status = 'running' | 'waiting' | 'needs_owner' | 'pending' | 'paused'
  | 'needs_reconciliation' | 'done' | 'failed' | 'expired' | 'stopped'

export type Checkpoint = Stamp & {
  plan_id: string
  pc: number | null
  status: Status
  reason: string
  paused_from?: Status
  at_ms: number
  deadline_ms: number
  frames: Frame[]
  inputs: Values
  values: Record<string, Values>
  outputs: Values
  choices: Record<string, boolean>
  pending: Intent[]
  receipts: Record<string, string>
  wait?: { signal: PlanSignal | 'interval'; until_ms: number; alias?: string; source_version?: number }
  spent: { -readonly [K in keyof PlanCost]: number }
}

export type Transition = { checkpoint: Checkpoint; intents: Intent[] }

export function eventFor(cp: Stamp, event: EventData): RunEvent {
  const { run_id, revision, epoch, version } = cp
  return { ...event, run_id, revision, epoch, version }
}
