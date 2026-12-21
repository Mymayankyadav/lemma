import {checkGoalSave} from './workflowLinks'
import {isFlagOn} from '../../flags'
import {GoalHistory} from '../../habits/history'
import type {ReadProjection} from '../../habits/evaluate'
import {nextRevision, revision, type Edit, type Revision, type Rule} from '../../habits/rules'
import {authOwner} from '../authBoundary'
import {subscribeDeviceSession} from '../deviceSession'
import {getMode} from '../mode'
import {getMoneyOwnerSession} from '../money/session'
import type {MeasureAccess} from './index'

/** Total grants cannot be repurposed as time-stamped observations. The host
 * must supply a separate approved events reader for a sequence. */
export function approvedGoalReads(
  resolve: (alias: string, day: string, version: number) => MeasureAccess | undefined,
  readEvents?: ReadProjection,
): ReadProjection {
  return async (binding, window, rule) => {
    if (!isFlagOn('habitGoals')) return {coverage: 'denied'}
    if (binding.mode === 'events') return readEvents?.(binding, window, rule) ?? {coverage: 'unavailable'}
    const access = resolve(binding.alias, window.day, rule.version)
    if (!access) return {coverage: 'unavailable'}
    const scope = access.scope
    if (scope.alias !== binding.alias || scope.binding !== binding.digest || scope.measure_id !== binding.measure || scope.purpose !== 'goal' ||
      scope.placement !== 'goal' || scope.start_on !== window.startOn || scope.end_on !== window.endOn ||
      scope.zone !== rule.zone || scope.window !== rule.cycle.kind) return {coverage: 'denied'}
    // Civil-date labels remain valid for Money and manual entries. Other v1
    // aggregates currently expose midnight boundaries only.
    if (rule.rolloverHour !== 0 && binding.measure !== 'money.expense' && binding.measure !== 'manual.checkins') {
      return {coverage: 'unavailable'}
    }
    return access.read()
  }
}

async function signedIn(removing = false) {
  const owner = authOwner()
  if (!owner || getMode() !== 'live' || (!removing && !isFlagOn('habitGoals'))) throw Error('Goals unavailable')
  const session = await getMoneyOwnerSession()
  if (session.owner !== owner || !session.sessionId) throw Error('Goals unavailable')
  return session
}

/** Load immutable definitions. Local derived history is rebuilt from fresh grants. */
export async function loadGoal(id: string): Promise<Revision[]> {
  const session = await signedIn()
  const {data, error} = await session.client.rpc('habit_read_goals_v2', {p_id: id})
  session.assertCurrent()
  if (error || !Array.isArray(data)) throw Error('Goal unavailable')
  return data.map((entry: {definition: Revision}, index: number) => {
    const item = revision(entry.definition)
    if (item.id !== id || item.version !== index + 1) throw Error('Incomplete goal history')
    return item
  })
}

export async function saveGoal(rule: Rule, versions: readonly Revision[], edit: Edit = {kind: 'edit'}): Promise<Revision> {
  const session = await signedIn()
  const next = nextRevision(rule, versions, Date.now(), edit)
  await checkGoalSave(next)
  session.assertCurrent()
  const {data, error} = next.control
    ? await session.client.rpc('habit_control_goal_v2', {p_rule: next})
    : await session.client.rpc('habit_append_goal', {
      p_rule: next, p_confirm_backfill: edit.kind === 'backfill' && edit.confirmed === true,
    })
  session.assertCurrent()
  if (error || data !== true) throw Error('Refresh the goal before saving')
  return next
}

export async function deleteGoal(id: string, history?: GoalHistory): Promise<boolean> {
  history?.dispose()
  const session = await signedIn(true)
  const {data, error} = await session.client.rpc('habit_delete_goal', {p_id: id})
  session.assertCurrent()
  return !error && data === true
}

export async function openGoal(id: string, read: ReadProjection) {
  const revisions = await loadGoal(id)
  const history = new GoalHistory(revisions, read)
  const unsubscribe = subscribeDeviceSession(() => { history.dispose(); unsubscribe() })
  return {history, revisions, close() { unsubscribe(); history.dispose() }}
}
