import {addDays, studyDay} from '../lib/calendar'
import {evaluatePeriod, type GoalResult, type ReadProjection} from './evaluate'
import {period, resolveGoal, revision, type Revision} from './rules'

type Slot = {anchor: string | number; rule: Revision; result: GoalResult; abort: AbortController}

function redact(result: GoalResult): GoalResult {
  const {id, version, period, closed} = result
  return {id, version, period, closed, status: 'hidden', versions: {}}
}

/** A per-owner, memory-only projection. No event payloads or derived values
 * are persisted. The durable data is the immutable revision sequence. */
export class GoalHistory {
  private revisions: Revision[] = []
  private readonly slots = new Map<string, Slot>()
  private readonly revoked = new Set<string>()
  private readonly read: ReadProjection
  private disposed = false

  constructor(initial: readonly Revision[], read: ReadProjection) {
    if (!initial.length) throw new RangeError('Missing goal')
    this.read = read
    for (const item of initial) this.append(item)
  }

  private append(item: Revision) {
    const next = revision(item)
    if (this.disposed || next.version !== this.revisions.length + 1 ||
      (this.revisions.length && next.id !== this.revisions[0].id)) throw new RangeError('Revision conflict')
    if (next.control && this.revisions[next.control.sourceVersion - 1].control) {
      throw new RangeError('Goal control requires an ordinary source')
    }
    this.revisions.push(next)
  }

  private selection(day: string | number) {
    const active = resolveGoal(this.revisions, day)
    if (!active) throw new RangeError('No applicable revision')
    return active
  }

  private rule(day: string) { return this.selection(day).rule }

  results(): GoalResult[] {
    const ordered = [...this.slots.values()].map(slot => slot.result)
      .sort((a, b) => a.period.start - b.period.start || a.period.end - b.period.end)
    return structuredClone(ordered)
  }

  async refresh(anchor: string | number, now: number): Promise<GoalResult> {
    const {rule, controlVersion} = this.selection(anchor)
    const window = period(rule, typeof anchor === 'number' ? studyDay(anchor, rule.zone, rule.rolloverHour) : anchor)
    const day = window.day
    this.slots.get(day)?.abort.abort()
    const slot: Slot = {
      anchor, rule,
      result: {id: rule.id, version: rule.version, closed: now >= window.end, period: window, status: 'unknown', versions: {}},
      abort: new AbortController(),
    }
    this.slots.set(day, slot)
    if (rule.bindings.some(b => this.revoked.has(b.alias))) {
      slot.result = redact(slot.result)
    } else {
      const result = await evaluatePeriod(rule, window, now, this.read, slot.abort.signal)
      if (slot.abort.signal.aborted || this.slots.get(day) !== slot) return redact(result)
      slot.result = controlVersion && result.status !== 'hidden' ? {...result, controlVersion} : result
    }
    return structuredClone(slot.result)
  }

  /** Invalidate every dependent result before the first asynchronous re-read. */
  private async replay(matches: (slot: Slot) => boolean, now: number) {
    const anchors = new Set<string | number>()
    for (const [day, slot] of this.slots) {
      if (!matches(slot)) continue
      slot.abort.abort()
      this.slots.delete(day)
      anchors.add(slot.anchor)
    }
    for (const anchor of anchors) {
      if (this.disposed) return
      await this.refresh(anchor, now)
    }
  }

  async apply(next: Revision, now: number) {
    this.append(next)
    await this.replay(({anchor}) => {
      const selected = this.selection(anchor)
      return selected.rule.version === next.version || selected.controlVersion === next.version
    }, now)
  }

  /** Includes every later trailing period that contains the corrected day. */
  correct(alias: string, changedDay: string, now: number) {
    return this.replay(({result, rule}) => result.period.startOn <= changedDay && changedDay < result.period.endOn &&
      rule.bindings.some(b => b.alias === alias), now)
  }

  revoke(alias: string) {
    this.revoked.add(alias)
    for (const slot of this.slots.values()) {
      if (!slot.rule.bindings.some(b => b.alias === alias)) continue
      slot.abort.abort()
      slot.result = redact(slot.result)
    }
  }

  async reauthorize(alias: string, now: number) {
    this.revoked.delete(alias)
    await this.replay(({rule}) => rule.bindings.some(b => b.alias === alias), now)
  }

  streak(): {confirmed: number; suspended: boolean} | null {
    const results = this.results()
    const latest = results.at(-1)
    if (!latest || this.slots.get(latest.period.day)?.rule.streak === 'off' || results.some(r => r.status === 'hidden')) return null
    let confirmed = 0, suspended = false
    let expected = this.revisions[0].effectiveOn
    for (const result of results) {
      if (!result.closed) continue
      const {day} = result.period
      // Missing eligible history cannot silently bridge two confirmed periods.
      while (expected < day) {
        const rule = this.rule(expected)
        if (!rule.paused && rule.eligibleDays.includes(new Date(expected).getUTCDay())) {
          suspended = true
          break
        }
        expected = addDays(expected, rule.cycle.kind === 'week' ? 7 : 1)
      }
      expected = result.period.endOn
      if (result.status === 'missed') { confirmed = 0; suspended = false }
      else if (result.status === 'unknown') suspended = true
      else if (result.status === 'met' && !suspended) confirmed++
    }
    return {confirmed, suspended}
  }

  dispose() {
    this.disposed = true
    for (const slot of this.slots.values()) slot.abort.abort()
    this.slots.clear()
    this.revisions = []
    this.revoked.clear()
  }
}
