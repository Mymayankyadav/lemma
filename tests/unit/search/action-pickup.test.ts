import { describe, expect, it } from 'vitest'
import { pickupLine, selectedPickup } from '../../../src/workflows/hosts/pickupStatus'
import type { Binding } from '../../../src/workflows/hosts/adapters'
import { listenWindow, selectPickup, type PickupContext, type PickupProof } from '../../../src/workflows/hosts/pickup'

// Synthetic receipts exercise the selector. They do not attest to a live provider installation.
const now = Date.parse('2026-12-21T12:00:00Z')
const at = (delta: number) => new Date(now + delta).toISOString()
const id = (n: number) => '92000000-0000-4000-8000-' + String(n).padStart(12, '0')

function context(provider: Binding['provider']): PickupContext {
  return {
    binding: {
      provider, owner: id(1), binding_id: id(2), mode: 'pull', expires_ms: now + 300_000,
      installation_ref: 'installation-one', workspace_ref: 'workspace-one', host_task_ref: 'host-task-one',
    },
    task_ref: 'task-one', generation: 7, participant_epoch: 3, paused: false, revoked: false,
  }
}

function proof(ctx: PickupContext, pickup: PickupProof['pickup']): PickupProof {
  const { provider, owner, binding_id, installation_ref, workspace_ref, host_task_ref } = ctx.binding
  const n = pickup === 'manual' ? 10 : pickup === 'scheduled' ? 20 : 30
  return {
    provider, owner, binding_id, installation_ref, workspace_ref, host_task_ref,
    task_ref: ctx.task_ref, generation: ctx.generation, participant_epoch: ctx.participant_epoch,
    wire_mode: ctx.binding.mode === 'manual' ? 'manual' : 'pull', pickup,
    request_id: id(n), receipt_id: id(n + 1), cancelled_epoch: 1,
    verified_at: at(-5_000), expires_at: at(180_000), last_pickup: at(-6_000),
    heartbeat_until: pickup === 'active' ? at(20_000) : null,
    next_at: pickup === 'scheduled' ? at(60_000) : null,
  }
}

for (const provider of ['codex', 'claude_code'] as const) {
  describe(provider + ' pickup evidence', () => {
    const ctx = context(provider)
    const active = proof(ctx, 'active')
    const scheduled = proof(ctx, 'scheduled')
    const manual = proof(ctx, 'manual')

    it('shows only proved modes and their actual pickup times', () => {
      expect(selectPickup(ctx, [], now).mode).toBeNull()
      expect(selectPickup(ctx, [manual], now)).toMatchObject({ mode: 'manual', lastPickup: manual.last_pickup })
      expect(selectPickup(ctx, [manual, scheduled], now)).toMatchObject({
        mode: 'scheduled', next: scheduled.next_at, lastPickup: scheduled.last_pickup,
      })
      expect(selectPickup(ctx, [manual, scheduled, active], now)).toMatchObject({
        mode: 'active', disconnected: false, until: active.heartbeat_until, lastPickup: active.last_pickup,
      })
    })

    it('rejects stale, incomplete and unrelated proofs without borrowing their last pickup', () => {
      const invalid: Partial<PickupProof>[] = [
        { owner: id(3) }, { binding_id: id(4) }, { installation_ref: 'installation-two' },
        { workspace_ref: 'workspace-two' }, { host_task_ref: 'host-task-two' }, { task_ref: 'task-two' },
        { provider: provider === 'codex' ? 'claude_code' : 'codex' }, { wire_mode: 'manual' },
        { participant_epoch: ctx.participant_epoch - 1 }, { generation: ctx.generation - 1 },
        { request_id: '' }, { receipt_id: '' }, { cancelled_epoch: 0 },
        { verified_at: at(1) }, { expires_at: at(0) },
      ]
      for (const change of invalid) {
        expect(selectPickup(ctx, [{ ...active, ...change }], now), JSON.stringify(change))
          .toMatchObject({ mode: null, lastPickup: null })
      }
    })

    it('disconnects at the heartbeat boundary and falls back only on the same binding', () => {
      const expired = { ...active, heartbeat_until: at(0) }
      expect(selectPickup(ctx, [expired], now)).toMatchObject({ mode: null, disconnected: true })
      expect(selectPickup(ctx, [expired, manual, scheduled], now)).toMatchObject({
        mode: 'scheduled', disconnected: true, next: scheduled.next_at,
      })
      const outside = { ...scheduled, binding_id: id(5) }
      expect(selectPickup(ctx, [expired, outside, manual], now)).toMatchObject({ mode: 'manual', disconnected: true })
      expect(selectPickup(ctx, [expired, outside], now).mode).toBeNull()
      for (const next_at of [null, at(0), at(-1)]) {
        expect(selectPickup(ctx, [{ ...scheduled, next_at }], now).mode).toBeNull()
      }
      expect(selectPickup(ctx, [{ ...active, heartbeat_until: null }], now).mode).toBeNull()
    })

    it('keeps a manual binding manual and hides modes after pause, revocation or grant expiry', () => {
      const bound: PickupContext = { ...ctx, binding: { ...ctx.binding, mode: 'manual' } }
      expect(selectPickup(bound, [proof(bound, 'active'), proof(bound, 'scheduled')], now).mode).toBeNull()
      expect(selectPickup(bound, [proof(bound, 'manual')], now).mode).toBe('manual')
      for (const stopped of [
        { ...ctx, paused: true }, { ...ctx, revoked: true },
        { ...ctx, binding: { ...ctx.binding, expires_ms: now } },
      ]) expect(selectPickup(stopped, [active, scheduled, manual], now).mode).toBeNull()
    })
  })
}

type Listener = Parameters<typeof listenWindow>[1]
function harness() {
  const state = { current: true, visible: true, time: now }
  const requests: string[] = []
  const delays: number[] = []
  const io: Listener = {
    current: () => state.current, visible: () => state.visible, now: () => state.time,
    claim: async request => { requests.push(request); return 'idle' },
    wait: async ms => { delays.push(ms); state.time += ms },
  }
  return { state, requests, delays, io }
}

describe('owner-started pickup window', () => {
  const request = id(90)

  it('bounds idle claims and keeps the same scoped request across both delays', async () => {
    const { io, requests, delays } = harness()
    expect(await listenWindow(request, io)).toBe(3)
    expect(requests).toEqual([request, request, request])
    expect(delays).toEqual([3_000, 6_000])
  })

  it.each(['reported', 'denied', 'backoff'] as const)('ends immediately on %s', async outcome => {
    const { io, requests, delays } = harness()
    io.claim = async value => { requests.push(value); return outcome }
    expect(await listenWindow(request, io)).toBe(1)
    expect(requests).toEqual([request])
    expect(delays).toEqual([])
  })

  it('stops before claiming while hidden or revoked, and checks again after a delay', async () => {
    for (const key of ['current', 'visible'] as const) {
      const { io, state, requests } = harness()
      state[key] = false
      expect(await listenWindow(request, io)).toBe(0)
      expect(requests).toEqual([])
      state[key] = true
      io.wait = async ms => { state.time += ms; state[key] = false }
      expect(await listenWindow(request, io)).toBe(1)
      expect(requests).toEqual([request])
    }
  })

  it('cannot claim again when the app returns after the 30-second window', async () => {
    const { io, state, requests } = harness()
    io.wait = async () => { state.time = now + 30_001 }
    expect(await listenWindow(request, io)).toBe(1)
    expect(requests).toEqual([request])
  })

  it('serializes duplicate listeners even while the first claim is in flight', async () => {
    const { io, requests } = harness()
    io.claim = async value => { requests.push(value); return 'reported' }
    await Promise.all([listenWindow(request, io), listenWindow(request, io)])
    expect(requests).toEqual([request])
  })
})


describe('request and settings share one status', () => {
  const ctx = context('codex')
  const target = { binding: ctx.binding.binding_id, provider: ctx.binding.provider,
    installation: ctx.binding.installation_ref, workspace: ctx.binding.workspace_ref, task: ctx.task_ref }
  const row = (mode: PickupProof['pickup']) => ({ ...proof(ctx,mode),binding_expires:at(300000),paused:false })
  it('hides a foreign installation and a stale or revoked owner',() => {
    const rows = [row('manual'), row('scheduled'), row('active')]
    expect(selectedPickup(target,id(3),rows,now)).toBeNull()
    expect(selectedPickup({ ...target,installation:'other-installation' },ctx.binding.owner,rows,now)).toBeNull()
    expect(pickupLine(selectedPickup(target,ctx.binding.owner,rows.map(r => ({...r,paused:true})),now))).toBe('Not connected')
    expect(pickupLine(selectedPickup(target,ctx.binding.owner,rows,now+180000))).toBe('Not connected')
  })
  it('shows the actual mode and preserves a verified fallback after a missed heartbeat',()=>{
    const display = (rows: ReturnType<typeof row>[],delta=0) => selectedPickup(target,ctx.binding.owner,rows,now+delta)
    expect(pickupLine(display([row('active')]))).toMatch(/^Active now · until /)
    expect(pickupLine(display([row('active')],20000))).toBe('Not connected')
    const next = display([row('active'),row('scheduled')],20000)
    expect(next?.disconnected).toBe(true)
    expect(pickupLine(next)).toMatch(/^Scheduled · next at /)
    expect(pickupLine(display([row('active'),row('manual')],20000))).toBe('Manual')
  })
})
