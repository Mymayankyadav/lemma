import type {HabitMeasureId, HabitMeasureUnit} from '../contracts'
import {goalMeasures as measures, validAlias, validDay, validRunSource, type RunSource} from '../data/habits/registry'
import {DAY, addDays, studyClock, studyDay} from '../lib/calendar'
import {LIMITS, tooLarge} from '../widgets/calculation/types'

export type Cycle = {kind: 'day'} | {kind: 'week'; startsOn: number} | {kind: 'rolling'; days: number}
export type Binding = {alias: string; digest: string} & (
  | {measure: HabitMeasureId; mode: 'total' | 'events'}
  | {measure: 'run.summary'; mode: 'total'; source: RunSource}
)
export type Condition =
  | {op: 'all' | 'any'; children: readonly Condition[]}
  | {op: 'count' | 'sum' | 'duration'; alias: string; unit: HabitMeasureUnit;
    compare: 'lt' | 'lte' | 'eq' | 'gt' | 'gte'; target: number}
  | {op: 'ordered'; first: string; second: string; withinMs: number; atLeast: number}
  | {op: 'custom'; aliases: readonly string[]; source: string}

export type Rule = Readonly<{
  id: string
  zone: string
  rolloverHour: number
  cycle: Cycle
  eligibleDays: readonly number[]
  coverage: 'complete'
  streak: 'eligible' | 'off'
  paused: boolean
  bindings: readonly Binding[]
  condition: Condition
}>
export type Revision = Rule & Readonly<{version: number; effectiveOn: string}>
export type Period = Readonly<{
  day: string; startOn: string; endOn: string; zone: string; start: number; end: number
}>
export type Edit = {kind: 'edit' | 'pause' | 'resume'} | {kind: 'backfill'; from: string; confirmed: true}

function requireRule(valid: unknown): asserts valid {
  if (!valid) throw new RangeError('Invalid goal rule')
}
const bounded = (n: number, min: number, max: number) => Number.isSafeInteger(n) && n >= min && n <= max

function validate(rule: Rule) {
  requireRule(Object.keys(rule).length === 12)
  requireRule(typeof rule.id === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(rule.id))
  requireRule(typeof rule.zone === 'string' && rule.zone.length <= 64)
  requireRule(bounded(rule.rolloverHour, 0, 23))
  studyClock(rule.rolloverHour, rule.zone)
  const cycle = rule.cycle
  requireRule(cycle.kind === 'day' || (cycle.kind === 'week' && bounded(cycle.startsOn, 0, 6)) ||
    (cycle.kind === 'rolling' && bounded(cycle.days, 1, 31)))
  requireRule(rule.coverage === 'complete' && ['eligible', 'off'].includes(rule.streak) && typeof rule.paused === 'boolean')
  requireRule(rule.eligibleDays.length > 0 && rule.eligibleDays.length <= 7 &&
    new Set(rule.eligibleDays).size === rule.eligibleDays.length && rule.eligibleDays.every(day => bounded(day, 0, 6)))
  requireRule(rule.bindings.length > 0 && rule.bindings.length <= 32)
  const bindings = new Map<string, Binding>()
  for (const binding of rule.bindings) {
    requireRule(binding.measure === 'run.summary' ?
      Object.keys(binding).length === 5 && binding.mode === 'total' && validRunSource(binding.source) :
      Object.keys(binding).length === 4)
    requireRule(validAlias(binding.alias) && !bindings.has(binding.alias) && Object.hasOwn(measures, binding.measure))
    requireRule(typeof binding.digest === 'string' && /^[a-f0-9]{64}$/.test(binding.digest))
    requireRule(binding.mode === 'total' || (binding.mode === 'events' &&
      ['study.completed','focus.seconds','manual.checkins','time.logs'].includes(binding.measure)))
    bindings.set(binding.alias, binding)
  }
  let nodes = 0
  function visit(node: Condition, depth: number) {
    requireRule(++nodes <= 64 && depth <= 12)
    switch (node.op) {
      case 'all': case 'any':
        requireRule(node.children.length > 0)
        for (const child of node.children) visit(child, depth + 1)
        break
      case 'ordered':
        requireRule(bindings.get(node.first)?.mode === 'events' && bindings.get(node.second)?.mode === 'events')
        requireRule(bounded(node.withinMs, 1, 31 * DAY) && bounded(node.atLeast, 1, 500))
        break
      case 'custom':
        requireRule(node.aliases.length > 0 && new Set(node.aliases).size === node.aliases.length &&
          node.aliases.every(alias => bindings.get(alias)?.mode === 'total') &&
          typeof node.source === 'string' && !tooLarge(node.source, LIMITS.sourceBytes))
        break
      case 'count': case 'sum': case 'duration': {
        const binding = bindings.get(node.alias)
        requireRule(binding && ['lt','lte','eq','gt','gte'].includes(node.compare))
        const unit = measures[binding.measure].unit
        requireRule(node.unit === unit && unit !== 'boolean' && bounded(node.target, 0, Number.MAX_SAFE_INTEGER))
        if (node.op === 'duration') requireRule(unit === 'seconds')
        if (node.op === 'count') requireRule(unit === 'count')
        break
      }
      default: requireRule(false)
    }
  }
  visit(rule.condition, 1)
}

function freeze<T>(object: T): T {
  if (object && typeof object === 'object') {
    for (const value of Object.values(object)) freeze(value)
    Object.freeze(object)
  }
  return object
}

export function revision(input: Revision): Revision {
  const data = JSON.stringify(input)
  requireRule(!tooLarge(data, 128 * 1024))
  const rule: Revision = JSON.parse(data)
  requireRule(validDay(rule.effectiveOn) && bounded(rule.version, 1, 2_147_483_647))
  validate(rule)
  return freeze(rule)
}

/** The anchor day identifies a daily or trailing window. Weeks use their first day. */
export function period(rule: Rule, anchor: string): Period {
  requireRule(validDay(anchor))
  const {cycle, zone, rolloverHour} = rule
  const clock = studyClock(rolloverHour, zone)
  const day = cycle.kind === 'week'
    ? addDays(anchor, -((new Date(anchor).getUTCDay() - cycle.startsOn + 7) % 7)) : anchor
  const startOn = cycle.kind === 'rolling' ? addDays(day, 1 - cycle.days) : day
  const endOn = addDays(day, cycle.kind === 'week' ? 7 : 1)
  const start = clock.dayStart(Date.parse(startOn) / DAY), end = clock.dayStart(Date.parse(endOn) / DAY)
  requireRule(end > start)
  return Object.freeze({day, startOn, endOn, zone, start, end})
}

export function nextRevision(rule: Rule, previous: readonly Revision[], now: number, edit: Edit = {kind: 'edit'}): Revision {
  const last = previous.at(-1)
  requireRule(!last || last.id === rule.id)
  const today = (r: Rule) => studyDay(now, r.zone, r.rolloverHour)
  const active = [...previous].reverse().find(r => r.effectiveOn <= today(r))
  const basis = active ?? rule
  let effectiveOn = period(basis, today(basis)).day
  let next = rule
  if (edit.kind === 'backfill') {
    requireRule(edit.confirmed === true && validDay(edit.from) && edit.from <= effectiveOn)
    requireRule(period(rule, edit.from).day === edit.from)
    effectiveOn = edit.from
  } else if (edit.kind === 'pause' || edit.kind === 'resume') {
    requireRule(active)
    next = {...active, paused: edit.kind === 'pause'}
  } else {
    requireRule(edit.kind === 'edit')
    if (last) {
      // The next civil date in the old zone may already be open in the new zone.
      effectiveOn = period(basis, effectiveOn).endOn
      const open = period(rule, today(rule))
      if (effectiveOn < open.endOn) effectiveOn = open.endOn
      const aligned = period(rule, effectiveOn)
      if (rule.cycle.kind === 'week' && aligned.day !== effectiveOn) effectiveOn = aligned.endOn
    }
  }
  return revision({...next, version: (last?.version ?? 0) + 1, effectiveOn})
}
