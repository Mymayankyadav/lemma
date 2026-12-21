import type {HabitMeasureId} from '../../contracts'
import type {LemmaLifePlugin} from '../../platform/bridge'
import {platformPort} from '../../platform/port'
import {isFlagOn} from '../../flags'
import {authGeneration, authOwner, onAccountChange} from '../authBoundary'
import {getMode} from '../mode'
import {getMoneyOwnerSession, moneySessionKey} from '../money/session'
import type {LocalMeasures} from './index'
import {measures, validScope, type MeasureScope} from './registry'

type Identity = Readonly<{owner: string; sessionId: string}>
type Operation =
  {action: 'availability'} |
  {action: 'stop_workflow'} |
  {action: 'approve'; scope: MeasureScope; expiresAt: number} |
  {action: 'read'; scope: MeasureScope; grant: string} |
  {action: 'remove'; scope: MeasureScope; grant: string; erase: boolean}
type NativeRequest = Identity & {protocol_version: 1} & Operation
type Transport = {nativePromise(plugin: 'LemmaLife', method: 'localMeasure', request: NativeRequest): Promise<unknown>}
type Reply = Record<string, unknown> & {protocol_version: 1; owner: string; sessionId: string; ok: boolean}

const method = 'localMeasure' as keyof LemmaLifePlugin
const leaseMs = 30_000
const observers = new Set<() => void>()
let revision = 0
let timer: ReturnType<typeof setTimeout> | undefined
let pending: Promise<boolean> | undefined
let cached: {key: string; owner: string; sessionId: string; until: number; ids: ReadonlySet<HabitMeasureId>; host: Transport; send: Transport['nativePromise']} | undefined

const enabled = () => getMode() === 'live' && isFlagOn('habitGoals')
const record = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null
const keys = (value: Record<string, unknown>, expected: readonly string[]) =>
  Object.keys(value).length === expected.length && expected.every(key => Object.hasOwn(value, key))
const localId = (value: unknown): value is HabitMeasureId =>
  typeof value === 'string' && Object.hasOwn(measures, value) && measures[value as HabitMeasureId].required_grant !== 'owner'
const token = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value)

function transport(): Transport | null {
  // The shared port checks the trusted app origin, top frame, native platform and advertised promise header.
  if (typeof window === 'undefined' || platformPort.life.supports(method) !== true) return null
  const candidate: unknown = 'Capacitor' in window ? window.Capacitor : undefined
  return candidate !== null && typeof candidate === 'object' && 'nativePromise' in candidate &&
    typeof candidate.nativePromise === 'function' ? candidate as Transport : null
}

function notify() { revision++; observers.forEach(listener => listener()) }
function clear() {
  cached = undefined
  pending = undefined
  if (timer !== undefined) clearTimeout(timer)
  timer = undefined
  notify()
}
function live() {
  const host = transport()
  return cached && enabled() && cached.owner === authOwner() && cached.key === moneySessionKey() &&
    cached.until > Date.now() && cached.host === host && cached.send === host?.nativePromise ? cached : undefined
}

// Stop fences the full approval path, including time spent resolving the
// current session or discovering a provider before dispatching an approval.
let workflowEpoch = 0
type WorkflowPermit = Identity & {scope: MeasureScope; expiresAt: number}
const workflowPermits = new Map<string, WorkflowPermit>()
function retireWorkflowMeasures() {
  workflowEpoch++
  workflowPermits.clear()
}
export function workflowMeasureWindow(): () => boolean {
  const epoch = workflowEpoch
  return () => epoch === workflowEpoch
}
function matches(permit: WorkflowPermit, identity: Identity, scope: MeasureScope) {
  const own = permit.scope
  return permit.owner === identity.owner && permit.sessionId === identity.sessionId &&
    own.measure_id === scope.measure_id && own.unit === scope.unit && own.alias === scope.alias &&
    own.start_on === scope.start_on && own.end_on === scope.end_on && own.zone === scope.zone &&
    own.window === scope.window && own.purpose === scope.purpose && own.placement === scope.placement &&
    own.binding === scope.binding
}

async function call(identity: Identity | Pick<Identity, 'owner'>, operation: Operation,
  active: () => boolean = () => true): Promise<Reply | null> {
  try {
    const generation = authGeneration(), owner = identity.owner
    const host = transport(), send = host?.nativePromise
    const cleanup = operation.action === 'remove' || operation.action === 'stop_workflow'
    if (!host || !send || getMode() !== 'live' || !owner || owner !== authOwner() || !active()) return null
    if (!cleanup && !enabled()) return null
    const session = await getMoneyOwnerSession()
    const sessionId = session.sessionId
    if (!sessionId || session.owner !== owner || (operation.action !== 'stop_workflow' &&
        (!('sessionId' in identity) || sessionId !== identity.sessionId))) return null
    session.assertCurrent()
    const key = moneySessionKey()
    const current = () => active() && generation === authGeneration() && owner === authOwner() &&
      getMode() === 'live' && !!key && key === moneySessionKey() && transport() === host &&
      host.nativePromise === send && (cleanup || enabled())
    if (!current()) return null
    const raw = await send.call(host, 'LemmaLife', 'localMeasure', {
      ...operation, protocol_version: 1, owner, sessionId,
    })
    session.assertCurrent()
    const reply = record(raw)
    return current() && reply?.protocol_version === 1 && reply.owner === owner &&
      reply.sessionId === sessionId && typeof reply.ok === 'boolean' ? reply as Reply : null
  } catch { return null }
}

/** Invalidate locally before awaiting the native acknowledgement. The caller
 * independently sends workflow_stop and never waits on a phone to do so. */
export async function stopNativeWorkflowMeasures(owner: string, generation: number): Promise<boolean> {
  try {
    if (!owner || owner !== authOwner() || generation !== authGeneration() || getMode() !== 'live') return false
    retireWorkflowMeasures()
    const reply = await call({owner}, {action: 'stop_workflow'})
    return reply?.ok === true && keys(reply, ['protocol_version', 'owner', 'sessionId', 'ok', 'stopped']) &&
      reply.stopped === true
  } catch { return false }
}

/** Discovery advertises runtime support only. It neither creates a native grant nor reads a measure. */
export async function refreshNativeMeasures(): Promise<boolean> {
  if (!enabled() || !authOwner() || !transport()) { clear(); return false }
  if (live()) return true
  if (pending) return pending
  const generation = authGeneration(), owner = authOwner(), host = transport(), send = host?.nativePromise
  const task: Promise<boolean> = Promise.resolve().then(async () => {
    try {
      const session = await getMoneyOwnerSession()
      if (!owner || session.owner !== owner || !session.sessionId) return false
      session.assertCurrent()
      const key = moneySessionKey()
      if (!key) return false
      const reply = await call({owner, sessionId: session.sessionId}, {action: 'availability'})
      session.assertCurrent()
      if (pending !== task || generation !== authGeneration() || owner !== authOwner() || key !== moneySessionKey() ||
        !host || !send || host !== transport() || send !== host.nativePromise || reply?.ok !== true ||
        !keys(reply, ['protocol_version', 'owner', 'sessionId', 'ok', 'measures']) || !Array.isArray(reply.measures) ||
        reply.measures.length > 4 || !reply.measures.every(localId) || new Set(reply.measures).size !== reply.measures.length) return false
      cached = {key, owner, sessionId: session.sessionId, until: Date.now() + leaseMs, ids: new Set(reply.measures), host, send}
      if (timer !== undefined) clearTimeout(timer)
      timer = setTimeout(() => {
        clear()
        if (observers.size && typeof document !== 'undefined' && document.visibilityState !== 'hidden') void refreshNativeMeasures()
      }, leaseMs)
      notify()
      return true
    } catch { return false }
  })
  pending = task
  const success = await task
  if (pending === task) {
    pending = undefined
    if (!success) { cached = undefined; notify() }
  }
  return success
}

/** Use this stable adapter in the real Goal host. Exact source selection and consent stay in Android. */
export const nativeLocalMeasures: LocalMeasures = Object.freeze({
  available(id: HabitMeasureId) { return live()?.ids.has(id) === true },
  async approve(identity: Identity, requested: MeasureScope, expiresAt: number) {
    if (!validScope(requested) || !localId(requested.measure_id) || !live()?.ids.has(requested.measure_id) ||
      !Number.isSafeInteger(expiresAt) || expiresAt <= Date.now() || expiresAt > Date.now() + 31 * 86_400_000) return null
    const scope = Object.freeze({...requested})
    const session = Object.freeze({...identity})
    const active = scope.purpose === 'workflow' ? workflowMeasureWindow() : () => true
    const reply = await call(session, {action: 'approve', scope, expiresAt}, active)
    if (!active() || expiresAt <= Date.now() || reply?.ok !== true ||
        !keys(reply, ['protocol_version', 'owner', 'sessionId', 'ok', 'grant']) || !token(reply.grant)) return null
    if (scope.purpose === 'workflow') {
      for (const [id, permit] of workflowPermits) if (permit.expiresAt <= Date.now()) workflowPermits.delete(id)
      workflowPermits.set(reply.grant, {...session, scope, expiresAt})
    }
    return reply.grant
  },
  async read(identity: Identity, requested: MeasureScope, grant: string) {
    if (!validScope(requested) || !localId(requested.measure_id) || !token(grant)) return {coverage: 'denied'}
    const scope = Object.freeze({...requested})
    const permit = workflowPermits.get(grant)
    const active = () => scope.purpose !== 'workflow' || !!permit && permit.expiresAt > Date.now() &&
      workflowPermits.get(grant) === permit && matches(permit, identity, scope)
    if (!active()) return {coverage: 'denied'}
    const reply = await call(identity, {action: 'read', scope, grant}, active)
    if (!active()) return {coverage: 'denied'}
    if (reply?.ok === true && keys(reply, ['protocol_version', 'owner', 'sessionId', 'ok', 'reading'])) return reply.reading
    return {coverage: reply?.reason === 'denied' ? 'denied' : 'unavailable'}
  },
  async remove(identity: Identity, requested: MeasureScope, grant: string, erase: boolean) {
    if (!validScope(requested) || !localId(requested.measure_id) || !token(grant) || typeof erase !== 'boolean') return false
    const permit = workflowPermits.get(grant)
    if (permit && matches(permit, identity, requested)) workflowPermits.delete(grant)
    const reply = await call(identity, {action: 'remove', scope: Object.freeze({...requested}), grant, erase})
    return reply?.ok === true && keys(reply, ['protocol_version', 'owner', 'sessionId', 'ok', 'removed']) && reply.removed === true
  },
})

export const nativeMeasuresSnapshot = () => revision
function foreground() { if (typeof document !== 'undefined' && document.visibilityState !== 'hidden') void refreshNativeMeasures() }
export function subscribeNativeMeasures(listener: () => void): () => void {
  observers.add(listener)
  if (observers.size === 1 && typeof document !== 'undefined') document.addEventListener('visibilitychange', foreground)
  void refreshNativeMeasures()
  return () => {
    observers.delete(listener)
    if (!observers.size && typeof document !== 'undefined') document.removeEventListener('visibilitychange', foreground)
  }
}
onAccountChange(() => { retireWorkflowMeasures(); clear(); if (observers.size) void refreshNativeMeasures() })
