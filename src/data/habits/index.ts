import type {
  HabitMeasureCoverage, HabitMeasureDescriptor, HabitMeasureId, HabitMeasureUnit,
} from '../../contracts'
import {isFlagOn} from '../../flags'
import {authGeneration, authOwner} from '../authBoundary'
import {getMode} from '../mode'
import {getMoneyOwnerSession} from '../money/session'
import {measures, supportsHabit, validAlias, validDay, validScope, type MeasureScope} from './registry'
import {nativeLocalMeasures, refreshNativeMeasures, workflowMeasureWindow} from './native'

export {measures, type MeasureScope} from './registry'

type Blocked = {coverage: Exclude<HabitMeasureCoverage, 'complete'>}
export type MeasureReading = Blocked | {
  coverage: 'complete'
  unit: HabitMeasureUnit
  value: number | boolean
  as_of: number
  version: string
}

type DeviceIdentity = Readonly<{owner: string; sessionId: string}>
/** Implemented by the trusted device host. No site alias or device reading
 * goes through an app RPC. A foreground observation uses a one-shot permit. */
export interface LocalMeasures {
  available(id: HabitMeasureId): boolean
  approve(identity: DeviceIdentity, scope: MeasureScope, expiresAt: number): Promise<string | null>
  read(identity: DeviceIdentity, scope: MeasureScope, grant: string): Promise<unknown>
  remove(identity: DeviceIdentity, scope: MeasureScope, grant: string, erase: boolean): Promise<boolean>
}

export interface MeasureAccess {
  readonly scope: MeasureScope
  readonly expiresAt: number
  /** Revalidate before each use, including each derived view. */
  read(): Promise<MeasureReading>
  /** Revocation leaves the underlying ledger alone. Erase also clears source-owned totals. */
  remove(erase?: boolean): Promise<boolean>
}

export interface MeasureHost {
  moneyVisible?: () => boolean
  local?: LocalMeasures
}

const denied = {coverage: 'denied'} as const
const unavailable = {coverage: 'unavailable'} as const
const hidden = {coverage: 'hidden'} as const
const enabled = () => getMode() === 'live' && isFlagOn('habitGoals')
const dayMs = 86_400_000

function blocked(spec: HabitMeasureDescriptor, host: MeasureHost): Blocked | null {
  if (!enabled()) return unavailable
  if (!authOwner()) return denied
  if (spec.sensitivity === 'money' && (!isFlagOn('money') || !host.moneyVisible?.())) return hidden
  if (spec.required_grant !== 'owner' && !host.local?.available(spec.measure_id)) return unavailable
  return null
}

/** Discovery does not authorize a read or manufacture coverage for a missing adapter. */
export function listMeasures(host: MeasureHost = {}): HabitMeasureDescriptor[] {
  const resolved = host.local ? host : {...host, local: nativeLocalMeasures}
  // Money widget aggregates are discovered through the capability-aware host.
  return Object.values(measures).filter(supportsHabit)
    .map(spec => ({...spec, coverage: blocked(spec, resolved)?.coverage ?? 'denied'}))
}

function project(raw: unknown, scope: MeasureScope): MeasureReading {
  if (!raw || typeof raw !== 'object') return unavailable
  const {coverage, unit, value, as_of, version} = raw as Record<string, unknown>
  switch (coverage) {
    case 'hidden': case 'denied': case 'unavailable': case 'stale': case 'partial': return {coverage}
    case 'complete': break
    default: return unavailable
  }
  if (unit !== scope.unit || typeof version !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(version) ||
    typeof as_of !== 'number' || !Number.isSafeInteger(as_of)) return unavailable
  const age = Date.now() - as_of
  if (age < 0 || age > 60_000) return {coverage: 'stale'}
  if (unit === 'boolean' ? typeof value !== 'boolean' :
    typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) return unavailable
  // Never spread the provider response, even for accessibility, export or previews.
  return {coverage, unit: scope.unit, value: value as number | boolean, as_of, version}
}

/** Call only for a confirmed scope. Nothing grants access on discovery or feature activation.
 * Held state is an authority reference and its original identity, never an SDK client or data. */
export async function approveMeasure(
  requested: MeasureScope,
  expiresAt: number,
  host: MeasureHost = {},
): Promise<{approved: true; access: MeasureAccess} | {approved: false; coverage: Blocked['coverage']}> {
  const scope = Object.freeze({...requested})
  const deny = (reason: Blocked = denied) => ({approved: false, ...reason} as const)
  if (!validScope(scope) || !Number.isSafeInteger(expiresAt) ||
    expiresAt <= Date.now() || expiresAt > Date.now() + 31 * dayMs) return deny()
  const spec = measures[scope.measure_id]
  // Money widgets must also check the workspace, placement and source
  // revision. Their dedicated host owns this path, including legacy expense.
  if (!supportsHabit(spec) || !enabled() ||
      (spec.sensitivity === 'money' && scope.purpose === 'widget')) return deny(unavailable)
  const generation = authGeneration()
  const owner = authOwner()
  if (!owner) return deny()
  const local = spec.required_grant !== 'owner'
  const active = local && scope.purpose === 'workflow' ? workflowMeasureWindow() : () => true
  const current = () => active() && generation === authGeneration() && owner === authOwner()
  // All real consumers already use this confirmed-scope entry point. Resolve the native host
  // here instead of requiring each screen or renderer to install an unrelated adapter.
  if (local && !host.local) {
    await refreshNativeMeasures()
    if (!current()) return deny()
    host = {...host, local: nativeLocalMeasures}
  }
  const stop = blocked(spec, host)
  if (stop) return deny(stop)
  const device = host.local
  let sessionId: string
  let grant: string
  try {
    const session = await getMoneyOwnerSession()
    if (!current() || !session.sessionId || session.owner !== owner) return deny()
    sessionId = session.sessionId
    const response = local
      ? {data: await device!.approve({owner, sessionId}, scope, expiresAt), error: null}
      : await session.client.rpc('habit_approve_measure', {p_scope: scope, p_expires_at: new Date(expiresAt).toISOString()})
    session.assertCurrent()
    if (response.error) return deny(unavailable)
    if (!current() || typeof response.data !== 'string' || !response.data || expiresAt <= Date.now()) return deny()
    grant = response.data
  } catch {
    return deny()
  }

  let revoked = false, consumed = false
  const check = () => {
    if (revoked || !current() || Date.now() >= expiresAt) return denied
    if (local && device !== host.local) return unavailable
    return blocked(spec, host)
  }
  async function read(): Promise<MeasureReading> {
    const reason = check()
    if (reason) return reason
    if (consumed) return denied
    if (spec.required_grant === 'foreground') consumed = true
    try {
      const session = await getMoneyOwnerSession()
      if (check() || session.owner !== owner || session.sessionId !== sessionId) return denied
      const response = local
        ? {data: await device!.read({owner, sessionId}, scope, grant), error: null}
        : await session.client.rpc('habit_read_measure', {p_grant: grant, p_scope: scope})
      session.assertCurrent()
      const stopped = check()
      if (stopped) return stopped
      return response.error ? unavailable : project(response.data, scope)
    } catch {
      return denied
    }
  }
  async function remove(erase = false): Promise<boolean> {
    revoked = true
    if (authOwner() !== owner || getMode() !== 'live') return false
    try {
      const session = await getMoneyOwnerSession()
      if (session.owner !== owner || !session.sessionId) return false
      const response = local
        ? {data: await device!.remove({owner, sessionId: session.sessionId}, scope, grant, erase), error: null}
        : await session.client.rpc('habit_remove_measure', {p_grant: grant, p_erase: erase})
      session.assertCurrent()
      return !response.error && response.data === true
    } catch {
      return false
    }
  }
  return {approved: true, access: Object.freeze({scope, expiresAt, read, remove})}
}

export async function setManualCheckin(alias: string, day: string, present: boolean): Promise<boolean> {
  if (!validAlias(alias) || !validDay(day) || getMode() !== 'live' || (present && !enabled())) return false
  const owner = authOwner()
  if (!owner) return false
  try {
    const session = await getMoneyOwnerSession()
    if (!session.sessionId || session.owner !== owner) return false
    const response = await session.client.rpc('habit_set_checkin', {p_alias: alias, p_day: day, p_present: present})
    session.assertCurrent()
    return !response.error && response.data === true
  } catch {
    return false
  }
}
