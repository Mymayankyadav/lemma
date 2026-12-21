import type {HabitMeasureUnit} from '../contracts'
import type {MeasureReading} from '../data/habits'
import {goalMeasures as measures} from '../data/habits/registry'
import {runCalculation, type Bindings} from '../widgets/calculation'
import type {Binding, Condition, Period, Revision} from './rules'

export type GoalEvent = Readonly<{
  id: string; version: number; at: number; end?: number; value?: number; deleted?: boolean
}>
export type Projection = MeasureReading | {
  coverage: 'complete'; unit: HabitMeasureUnit; version: string; events: readonly GoalEvent[]
}
export type ReadProjection = (binding: Binding, window: Period, rule: Revision) => Promise<Projection>
type Known = Extract<Projection, {coverage: 'complete'}>
export type Trace = {op: Condition['op']; result: boolean | null; aliases: readonly string[]; children?: Trace[]}
export type Outcome = 'met' | 'missed' | 'within' | 'at-or-above' | 'open' | 'unknown' | 'paused' | 'ineligible' | 'hidden'
export type GoalResult = {
  id: string; version: number; period: Period; status: Outcome; closed: boolean
  controlVersion?: number
  versions: Readonly<Record<string, string>>
  trace?: Trace
}

function normalize(rows: readonly GoalEvent[], window: Period): GoalEvent[] | null {
  if (!Array.isArray(rows) || rows.length > 500) return null
  const latest = new Map<string, GoalEvent>()
  for (const row of rows) {
    if (!row || typeof row.id !== 'string' || !/^[A-Za-z0-9_-]{1,96}$/.test(row.id) ||
      !Number.isSafeInteger(row.version) || row.version < 1 || !Number.isSafeInteger(row.at) ||
      (row.end !== undefined && (!Number.isSafeInteger(row.end) || row.end <= row.at)) ||
      (row.value !== undefined && (!Number.isSafeInteger(row.value) || row.value < 0))) return null
    const earlier = latest.get(row.id)
    if (earlier && earlier.version === row.version &&
      (earlier.at !== row.at || earlier.end !== row.end || earlier.value !== row.value || earlier.deleted !== row.deleted)) return null
    if (!earlier || row.version > earlier.version) latest.set(row.id, {...row})
  }
  return [...latest.values()].filter(row => !row.deleted && row.at < window.end &&
    (row.end !== undefined ? row.end > window.start : row.at >= window.start))
    .sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
}

function duration(rows: readonly GoalEvent[], window: Period): number | null {
  let until = window.start, ms = 0
  for (const row of rows) {
    if (row.end === undefined) return null
    const end = Math.min(window.end, row.end)
    ms += Math.max(0, end - Math.max(row.at, until))
    until = Math.max(until, end)
  }
  return Math.floor(ms / 1000)
}

function ordered(first: readonly GoalEvent[], second: readonly GoalEvent[], within: number, window: Period): number {
  const used = new Set<string>()
  let count = 0
  for (const a of first) {
    if (a.at < window.start || used.has(a.id)) continue
    const b = second.find(b => b.id !== a.id && !used.has(b.id) &&
      (b.at > a.at || (b.at === a.at && b.id > a.id)) && b.at - a.at <= within)
    if (b) { used.add(a.id); used.add(b.id); count++ }
  }
  return count
}

function compare(value: number | null, op: string, target: number): boolean | null {
  if (value === null || !Number.isSafeInteger(value)) return null
  switch (op) {
    case 'lt': return value < target
    case 'lte': return value <= target
    case 'gt': return value > target
    case 'gte': return value >= target
    default: return value === target
  }
}

async function evaluateNode(node: Condition, facts: Map<string, Known>, window: Period, signal: AbortSignal): Promise<Trace> {
  const {op} = node
  switch (node.op) {
    case 'all': case 'any': {
      const children: Trace[] = []
      for (const child of node.children) children.push(await evaluateNode(child, facts, window, signal))
      const decisive = node.op === 'any'
      const result = children.some(c => c.result === decisive) ? decisive :
        children.some(c => c.result === null) ? null : !decisive
      return {op, result, children, aliases: []}
    }
    case 'ordered': {
      const a = facts.get(node.first), b = facts.get(node.second)
      const result = a && b && 'events' in a && 'events' in b ?
        ordered(a.events, b.events, node.withinMs, window) >= node.atLeast : null
      return {op, result, aliases: [node.first, node.second]}
    }
    case 'custom': {
      const bindings: Bindings = Object.create(null)
      for (const alias of node.aliases) {
        const data = facts.get(alias)
        if (!data || !('value' in data)) return {op, aliases: node.aliases, result: null}
        bindings[alias] = {unit: data.unit, value: data.value}
      }
      const response = await runCalculation({source: node.source, bindings: JSON.stringify(bindings)}, signal)
      return {op, aliases: node.aliases, result: response.ok && typeof response.value === 'boolean' ? response.value : null}
    }
    default: {
      const fact = facts.get(node.alias)
      let amount: number | null = null
      if (fact && 'value' in fact && typeof fact.value === 'number') amount = fact.value
      else if (fact && 'events' in fact) {
        if (node.op === 'duration') amount = duration(fact.events, window)
        else if (node.op === 'count') amount = fact.events.length
        else amount = fact.events.reduce((sum, row) => sum + (row.value ?? Number.NaN), 0)
      }
      return {op, result: compare(amount, node.compare, node.target), aliases: [node.alias]}
    }
  }
}

async function collect(rule: Revision, window: Period, read: ReadProjection) {
  const facts = new Map<string, Known>()
  const versions: Record<string, string> = Object.create(null)
  let hidden = false, inconsistent = false
  await Promise.all(rule.bindings.map(async binding => {
    const {alias} = binding
    let row: Projection
    try { row = await read(binding, window, rule) } catch { row = {coverage: 'unavailable'} }
    if (row.coverage === 'hidden' || row.coverage === 'denied') hidden = true
    if (row.coverage !== 'complete') return
    if (row.unit !== measures[binding.measure].unit || typeof row.version !== 'string' || !/^[A-Za-z0-9_-]{1,96}$/.test(row.version)) { inconsistent = true; return }
    versions[alias] = row.version
    if (binding.mode === 'events' && 'events' in row) {
      const events = normalize(row.events, window)
      if (!events) { inconsistent = true; return }
      facts.set(alias, {...row, events})
    } else if (binding.mode === 'total' && 'value' in row &&
      (row.unit === 'boolean' ? typeof row.value === 'boolean' : Number.isSafeInteger(row.value))) {
      facts.set(alias, {...row})
    } else inconsistent = true
  }))
  return {facts, versions, hidden, inconsistent}
}

/** Never commit a mix of pre- and post-correction inputs across an async calculation. */
export async function evaluatePeriod(
  rule: Revision, window: Period, now: number, read: ReadProjection, signal: AbortSignal,
): Promise<GoalResult> {
  const closed = now >= window.end
  const blank = (status: Outcome): GoalResult => ({id: rule.id, version: rule.version, period: window, status, closed, versions: {}})
  if (rule.paused) return blank('paused')
  if (!rule.eligibleDays.includes(new Date(window.day).getUTCDay())) return blank('ineligible')
  if (window.start > now || !Number.isFinite(now)) return blank('unknown')
  const before = await collect(rule, window, read)
  if (before.hidden || signal.aborted) return blank('hidden')
  if (before.inconsistent) return blank('unknown')
  const trace = await evaluateNode(rule.condition, before.facts, window, signal)
  const after = await collect(rule, window, read)
  if (after.hidden || signal.aborted) return blank('hidden')
  if (after.inconsistent || rule.bindings.some(({alias}) => {
    if (before.versions[alias] !== after.versions[alias]) return true
    const a = before.facts.get(alias), b = after.facts.get(alias)
    if (!a || !b) return a !== b
    if ('events' in a) return !('events' in b) || JSON.stringify(a.events) !== JSON.stringify(b.events)
    return !('value' in b) || a.value !== b.value
  })) return blank('unknown')
  const ruleLimit = 'compare' in rule.condition && ['lt','lte'].includes(rule.condition.compare)
  const status: Outcome = trace.result === null ? 'unknown' : closed ? trace.result ? 'met' : 'missed'
    : ruleLimit ? trace.result ? 'within' : 'at-or-above' : 'open'
  return {...blank(status), versions: before.versions, trace}
}
