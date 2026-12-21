import type {
  HabitMeasureDescriptor, HabitMeasureId, MoneyWidgetMeasureId, HabitMeasureSensitivity, HabitMeasureUnit, HabitMeasureWindow,
} from '../../contracts/index.ts'

type SourceId = HabitMeasureId | MoneyWidgetMeasureId
type Descriptor<I extends SourceId> = Omit<HabitMeasureDescriptor, 'measure_id'> & {readonly measure_id:I}

export type MeasureScope = Readonly<{
  measure_id: SourceId
  unit: HabitMeasureUnit
  alias: string
  start_on: string
  end_on: string
  zone: string
  window: HabitMeasureWindow
  purpose: 'goal' | 'workflow' | 'widget'
  placement: 'goal' | 'run' | 'tutor' | 'today' | 'notification'
  /** Digest of the precise rule, workflow revision or accepted package. */
  binding: string
}>

const periods = Object.freeze(['day', 'week', 'rolling'] as const)
function descriptor<I extends SourceId>(measure_id: I, unit: HabitMeasureUnit, sensitivity: HabitMeasureSensitivity): Descriptor<I> {
  const once = measure_id === 'device.location_match'
  const local = sensitivity === 'device' || sensitivity === 'site'
  return Object.freeze({
    protocol_version: 3, version: 1, measure_id, unit, sensitivity,
    aggregation: once ? 'observation' : 'total',
    windows: once ? Object.freeze(['once'] as const) : periods,
    required_grant: once ? 'foreground' : local ? 'local' : 'owner',
    coverage: local ? 'unavailable' : 'denied',
  })
}

const shared = {
  'money.expense': descriptor('money.expense', 'minor_inr', 'money'),
  'study.completed': descriptor('study.completed', 'count', 'private'),
  'focus.seconds': descriptor('focus.seconds', 'seconds', 'private'),
  'manual.checkins': descriptor('manual.checkins', 'count', 'private'),
  'time.logs': descriptor('time.logs', 'count', 'private'),
  'device.app_seconds': descriptor('device.app_seconds', 'seconds', 'device'),
  'device.location_match': descriptor('device.location_match', 'boolean', 'device'),
  'site.visits': descriptor('site.visits', 'count', 'site'),
  'site.active_seconds': descriptor('site.active_seconds', 'seconds', 'site'),
} satisfies Record<HabitMeasureId, HabitMeasureDescriptor>

export function supportsHabit(spec: Descriptor<SourceId>): spec is HabitMeasureDescriptor {
  return Object.hasOwn(shared, spec.measure_id)
}
export const measures = Object.freeze({
  ...shared,
  // OS-L102 · widget-only aggregates. Permission and availability stay at the host.
  'money.available': descriptor('money.available', 'minor_inr', 'money'),
  'money.portfolio': descriptor('money.portfolio', 'minor_inr', 'money'),
  'money.unrealised': descriptor('money.unrealised', 'minor_inr', 'money'),
  'money.maturity': descriptor('money.maturity', 'minor_inr', 'money'),
  'money.interest': descriptor('money.interest', 'minor_inr', 'money'),
  'money.estimate': descriptor('money.estimate', 'minor_inr', 'money'),
  'money.stock': descriptor('money.stock', 'count', 'money'),
  'money.goal': descriptor('money.goal', 'count', 'money'),
} satisfies Record<SourceId, Descriptor<SourceId>>)

export const validAlias = (alias: string) => typeof alias === 'string' && /^[A-Za-z][A-Za-z0-9_]{0,47}$/.test(alias)
export function validDay(day: string): boolean {
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return false
  const ms = Date.parse(day)
  return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === day
}

/** Canonical civil windows are half-open. Never silently add a field to a grant. */
export function validScope(scope: MeasureScope): boolean {
  if (!scope || typeof scope !== 'object' || Object.keys(scope).length !== 10 ||
    Object.values(scope).some(value => typeof value !== 'string') ||
    !Object.hasOwn(measures, scope.measure_id) || !validAlias(scope.alias) ||
    !validDay(scope.start_on) || !validDay(scope.end_on) ||
    typeof scope.binding !== 'string' || !/^[0-9a-f]{64}$/.test(scope.binding) ||
    typeof scope.zone !== 'string' || scope.zone.length > 64 ||
    !['goal', 'workflow', 'widget'].includes(scope.purpose) ||
    !['goal', 'run', 'tutor', 'today', 'notification'].includes(scope.placement)) return false
  try { new Intl.DateTimeFormat('en', {timeZone: scope.zone}) } catch { return false }
  const days = (Date.parse(scope.end_on) - Date.parse(scope.start_on)) / 86400000
  const spec = measures[scope.measure_id]
  return (supportsHabit(spec) || scope.purpose === 'widget') && spec.unit === scope.unit && spec.windows.includes(scope.window) &&
    (scope.window === 'rolling' ? days >= 1 && days <= 31 : days === (scope.window === 'week' ? 7 : 1))
}

/** Run summaries are owner projections, never routed through the closed
 * measure RPC. A source must pin a task, plan and immutable revision. */
export type RunSource = Readonly<{task: string; plan: string; revision: number}>
export const goalMeasures = Object.freeze({...shared, 'run.summary': Object.freeze({
  measure_id: 'run.summary', aggregation: 'total', unit: 'count', windows: periods,
  sensitivity: 'private', required_grant: 'owner', coverage: 'denied',
} as const)})
export type GoalMeasureId = keyof typeof goalMeasures
export function validRunSource(source: RunSource) {
  return !!source && Object.keys(source).length === 3 && typeof source.task === 'string' &&
    /^[a-zA-Z0-9_-]{8,96}$/.test(source.task) && typeof source.plan === 'string' &&
    /^[a-zA-Z][a-zA-Z0-9_.-]{0,63}$/.test(source.plan) &&
    Number.isSafeInteger(source.revision) && source.revision > 0 && source.revision <= 2147483647
}
