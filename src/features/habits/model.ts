import type {HabitMeasureUnit} from '../../contracts'
import {measures, type GoalMeasureId, type MeasureScope} from '../../data/habits/registry'
import type {GoalResult, Trace} from '../../habits/evaluate'
import {nextRevision, period, resolveGoal, type Binding, type Condition, type Revision, type Rule} from '../../habits/rules'
import {addDays, studyDay} from '../../lib/calendar'

export const sourceNames: Record<GoalMeasureId, string> = {
  'run.summary': 'Completed workflow runs', 'money.expense': 'Spending', 'study.completed': 'Completed study', 'focus.seconds': 'Focused time',
  'manual.checkins': 'Manual check-in', 'time.logs': 'Time log entries', 'device.app_seconds': 'App time',
  'device.location_match': 'Location observation', 'site.visits': 'Site visits', 'site.active_seconds': 'Active site time',
}
export const sourceLinks: Record<GoalMeasureId, string> = {
  'run.summary': '/life?section=workflows', 'money.expense': '/money/spend', 'study.completed': '/insights?tab=learning', 'focus.seconds': '/log',
  'manual.checkins': '/insights?section=goals', 'time.logs': '/log', 'device.app_seconds': '/settings',
  'device.location_match': '/settings', 'site.visits': '/settings', 'site.active_seconds': '/settings',
}
export const comparisons = {lt: 'less than', lte: 'at most', eq: 'equal to', gt: 'more than', gte: 'at least'} as const
export function formatGoalValue(value: number, unit: HabitMeasureUnit): string {
  if (unit === 'minor_inr') return new Intl.NumberFormat('en-IN', {style: 'currency', currency: 'INR'}).format(value / 100)
  if (unit === 'seconds') return value % 60 === 0 ? `${value / 60} min` : `${Math.floor(value / 60)} min ${value % 60} sec`
  return `${value} ${value === 1 ? 'entry' : 'entries'}`
}
/** Inputs use decimal rupees/minutes; stored targets remain exact integer base units. */
export function parseTarget(text: string, unit: HabitMeasureUnit): number {
  if (!/^\d+(?:\.\d{1,2})?$/.test(text)) throw Error('Enter a non-negative number with at most two decimal places.')
  const [whole, fraction = ''] = text.split('.')
  const hundredths = Number(whole) * 100 + Number(fraction.padEnd(2, '0'))
  const value = unit === 'minor_inr' ? hundredths : unit === 'seconds' ? hundredths * 60 / 100 : hundredths / 100
  if (!Number.isSafeInteger(value)) throw Error(unit === 'count' ? 'Use a whole number of entries.' : 'This target cannot be represented exactly.')
  return value
}
export const inputTarget = (value: number, unit: HabitMeasureUnit) => String(value / (unit === 'minor_inr' ? 100 : unit === 'seconds' ? 60 : 1))
export function ruleOnly(rule: Rule): Rule {
  const {id, zone, rolloverHour, cycle, eligibleDays, coverage, streak, paused, bindings, condition} = rule
  return {id, zone, rolloverHour, cycle, eligibleDays, coverage, streak, paused, bindings, condition}
}
export function newGoalRule(id: string, zone: string): Rule {
  const alias = 'checkin_' + id.replaceAll('-', '').slice(0,32)
  return {id, zone, rolloverHour: 0, cycle: {kind: 'day'}, eligibleDays: [0,1,2,3,4,5,6], coverage: 'complete',
    streak: 'off', paused: false, bindings: [{alias, digest: '0'.repeat(64), measure: 'manual.checkins', mode: 'total'}],
    condition: {op: 'all', children: [{op: 'count', alias, unit: 'count', compare: 'gte', target: 1}]}}
}
/** Bind the complete immutable definition, excluding only the digest fields themselves. */
export async function bindRule(rule: Rule, now = Date.now()): Promise<Rule> {
  const aliases = new Set<string>()
  function collect(node: Condition) {
    if ('children' in node) node.children.forEach(collect)
    else if (node.op === 'ordered') { aliases.add(node.first); aliases.add(node.second) }
    else if (node.op === 'custom') node.aliases.forEach(alias => aliases.add(alias))
    else aliases.add(node.alias)
  }
  collect(rule.condition)
  const plain = {...ruleOnly(rule), bindings: rule.bindings.filter(binding => aliases.has(binding.alias))}
  const source = JSON.stringify({...plain, bindings: plain.bindings.map(binding => ({
    alias: binding.alias, measure: binding.measure, mode: binding.mode,
    ...(binding.measure === 'run.summary' && {source: binding.source}),
  }))})
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(source))
  const digest = [...new Uint8Array(bytes)].map(value => value.toString(16).padStart(2, '0')).join('')
  const bound = {...plain, bindings: plain.bindings.map(binding => ({...binding, digest}))}
  nextRevision(bound, [], now) // Validate the same closed contract the account stores.
  return bound
}
export function activeRevision(revisions: readonly Revision[], anchor: string | number = Date.now()): Revision | undefined {
  return resolveGoal(revisions, anchor)?.rule
}
/** Edit the latest saved target, even when the newest snapshot only paused an older target. */
export function editableRule(revisions: readonly Revision[]): Rule | undefined {
  const latest = [...revisions].reverse().find(rule => !rule.control)
  if (!latest) return undefined
  return {...ruleOnly(latest), paused: activeRevision(revisions)?.paused ?? latest.paused}
}
export function currentDay(rule: Rule, now = Date.now()): string { return studyDay(now, rule.zone, rule.rolloverHour) }
export function movePeriod(rule: Rule, anchor: string, direction: -1 | 1): string {
  return addDays(period(rule, anchor).day, direction * (rule.cycle.kind === 'week' ? 7 : 1))
}
export function goalScope(binding: Binding, rule: Revision, anchor: string): MeasureScope {
  if (binding.measure === 'run.summary') throw Error('Use a run summary grant.')
  const window = period(rule, anchor)
  return {measure_id: binding.measure, unit: measures[binding.measure].unit, alias: binding.alias,
    start_on: window.startOn, end_on: window.endOn, zone: rule.zone, window: rule.cycle.kind,
    purpose: 'goal', placement: 'goal', binding: binding.digest}
}
export function resultWords(result?: GoalResult): {label: string; explanation: string} {
  switch (result?.status) {
    case 'met': return {label: 'Met', explanation: 'This period has closed and the conditions were met.'}
    case 'missed': return {label: 'Missed', explanation: 'This period has closed and a required condition was not met.'}
    case 'within': return {label: 'Within so far', explanation: 'This limit is provisional until the period closes.'}
    case 'at-or-above': return {label: 'Target reached so far', explanation: 'The period is still open. Corrections can change the result.'}
    case 'open': return {label: 'In progress', explanation: 'The period is still open; this is not a final result.'}
    case 'paused': return {label: 'Paused', explanation: 'This goal is paused. No source reading is needed.'}
    case 'ineligible': return {label: 'Not scheduled', explanation: 'This day is outside the selected eligible days.'}
    case 'hidden': return {label: 'Hidden', explanation: 'A source is private, masked or its permission was removed. No result is shown.'}
    default: return {label: 'Unknown', explanation: 'A source is unapproved, partial, stale or unavailable. Missing data is not zero.'}
  }
}
export function conditionWords(condition: Condition, bindings: readonly Binding[]): string {
  if ('children' in condition) return condition.op === 'all' ? 'All conditions' : 'Any condition'
  if (condition.op === 'ordered') return `${condition.first} then ${condition.second}, within ${condition.withinMs / 60_000} min, ${condition.atLeast} times`
  if (condition.op === 'custom') return `Custom calculation using ${condition.aliases.join(', ')}`
  const binding = bindings.find(item => item.alias === condition.alias)
  return `${binding ? sourceNames[binding.measure] : condition.alias}: ${comparisons[condition.compare]} ${formatGoalValue(condition.target, condition.unit)}`
}
export function traceWords(trace?: Trace): string {
  return trace?.result === true ? 'True — condition met by the approved source version.' :
    trace?.result === false ? 'False — condition not met by the approved source version.' :
    'Unknown — an approved, complete source version is unavailable.'
}
