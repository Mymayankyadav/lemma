import { claudeCodeAdapter, codexAdapter, validId, validRef, type Answer, type Binding,
  type Consultation, type HostIdentity, type HostRuntime } from './adapters.ts'
import type { ActionPickup } from '../../contracts/index.ts'

export type PickupContext = {
  binding: Binding
  task_ref: string
  generation: number
  participant_epoch: number
  paused: boolean
  revoked: boolean
}
export type PickupProof = HostIdentity & Omit<PickupContext, 'binding'|'paused'|'revoked'> & {
  owner: string
  binding_id: string
  wire_mode: 'manual'|'pull'
  pickup: 'manual'|'scheduled'|'active'
  request_id: string
  receipt_id: string
  cancelled_epoch: number
  verified_at: string
  expires_at: string
  last_pickup: string|null
  heartbeat_until: string|null
  next_at: string|null
}

const date = (stamp: string|null) => typeof stamp === 'string' ? Date.parse(stamp) : NaN

function proven(ctx: PickupContext, proof: PickupProof, now: number) {
  const b = ctx.binding
  return !!proof && ctx.paused === false && ctx.revoked === false && b.expires_ms > now &&
    validId(b.binding_id) && validId(b.owner) && b.binding_id === proof.binding_id && b.owner === proof.owner &&
    (b.provider === 'codex' || b.provider === 'claude_code') && b.provider === proof.provider &&
    (b.mode === 'pull' || b.mode === 'manual' && proof.pickup === 'manual') && proof.wire_mode === b.mode &&
    ['manual','scheduled','active'].includes(proof.pickup) &&
    validRef(ctx.task_ref) && proof.task_ref === ctx.task_ref &&
    (['generation','participant_epoch'] as const).every(key => Number.isSafeInteger(ctx[key]) &&
      ctx[key] >= 0 && proof[key] === ctx[key]) &&
    (['installation_ref','workspace_ref','host_task_ref'] as const).every(k => validRef(b[k]) && b[k] === proof[k]) &&
    validId(proof.request_id) && validId(proof.receipt_id) && Number.isSafeInteger(proof.cancelled_epoch) &&
    proof.cancelled_epoch > 0 && date(proof.verified_at) <= now && date(proof.expires_at) > now
}

export function selectPickup(ctx: PickupContext, proofs: readonly PickupProof[], now = Date.now()) {
  const all = proofs.filter(p => proven(ctx,p,now)).sort((a,b) => date(b.verified_at) - date(a.verified_at))
  const live = all.find(p => p.pickup === 'active')
  const heartbeat = live && date(live.heartbeat_until)
  const active = live && heartbeat && heartbeat > now ? live : null
  const scheduled = all.find(p => p.pickup === 'scheduled' && date(p.next_at) > now &&
    date(p.next_at) < Math.min(date(p.expires_at),ctx.binding.expires_ms))
  const manual = all.find(p => p.pickup === 'manual')
  const selected = active ?? scheduled ?? manual
  const modes = [active, scheduled, manual].flatMap(p => p ? [p.pickup] : [])
  return {
    mode: selected?.pickup ?? null, modes, disconnected: !!live && !active,
    until: active ? new Date(Math.min(date(active.heartbeat_until),date(active.expires_at),ctx.binding.expires_ms)).toISOString() : null,
    next: selected?.pickup === 'scheduled' ? selected.next_at : null,
    lastPickup: selected && date(selected.last_pickup) <= now ? selected.last_pickup : null,
    tested: all[0]?.verified_at ?? null,
  }
}

type Listener = {
  current: () => boolean
  visible: () => boolean
  now: () => number
  claim: (request: string) => Promise<'idle'|'reported'|'backoff'|'denied'>
  wait: (ms: number) => Promise<void>
}
const listening = new Set<string>()

/** Called explicitly by an attached task. No page mount or timer starts one. */
export async function listenWindow(request: string, io: Listener): Promise<number> {
  if (!validId(request) || listening.has(request)) return 0
  const start = io.now()
  listening.add(request)
  let attempts = 0
  try {
    for (const delay of [0,3000,6000]) {
      if (delay) await io.wait(delay)
      const elapsed = io.now() - start
      if (!io.current() || !io.visible() || !(elapsed >= 0 && elapsed < 30000)) break
      attempts++
      if (await io.claim(request) !== 'idle') break
    }
    return attempts
  } finally {
    listening.delete(request)
  }
}

/** One owner action supplies a reviewed request ID. The ordinary adapter
 * handles authorization, reply validation, one lease and quota backoff. */
export function attachedPickup(binding: Binding, runtime: HostRuntime, pickup: ActionPickup,
  answer: (job: Consultation) => Promise<Answer>, io: Omit<Listener,'claim'>) {
  const started = io.now()
  const current = () => io.current() && io.visible() && io.now() >= started && io.now() < started + 30000
  if (binding.mode === 'wake' || pickup.protocol_version !== 3 ||
    (pickup.mode !== 'manual' && binding.mode !== 'pull')) return Promise.resolve(0)
  const scoped: HostRuntime = {
    probe: () => runtime.probe(),
    async call(tool, fields) {
      if (!current()) return null
      if (tool === 'workflow.report') return runtime.call(tool, fields)
      const row = await runtime.call(tool, { ...fields, pickup })
      if (!current() || !row || typeof row !== 'object') return null
      if ('status' in row && row.status === 'claimed' && (!('request_id' in row) ||
        row.request_id !== pickup.request_id || !('scope' in row) || !('kind' in row) || row.kind !== 'consult')) return null
      return row
    },
  }
  const host = binding.provider === 'codex' ? codexAdapter(scoped,io.now) : claudeCodeAdapter(scoped,io.now)
  return listenWindow(pickup.request_id, {
    ...io, current,
    async claim() {
      const result = await host.pickup(binding,answer)
      if (result.status === 'idle' && pickup.mode === 'active') return 'idle'
      if (result.status === 'reported' || result.status === 'backoff') return result.status
      return 'denied'
    },
  })
}
