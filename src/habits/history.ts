import {addDays} from '../lib/calendar'
import {evaluatePeriod, type GoalResult, type ReadProjection} from './evaluate'
import {period, revision, type Revision} from './rules'

type Slot = {result: GoalResult; abort: AbortController}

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
    this.revisions.push(next)
  }

  private rule(day: string): Revision {
    const active = [...this.revisions].reverse().find(r => r.effectiveOn <= day)
    if (!active) throw new RangeError('No applicable revision')
    return active
  }

  results(): GoalResult[] {
    const ordered = [...this.slots.values()].map(slot => slot.result)
      .sort((a, b) => a.period.start - b.period.start || a.period.end - b.period.end)
    return structuredClone(ordered)
  }

  async refresh(anchor: string, now: number): Promise<GoalResult> {
    const rule = this.rule(anchor)
    const window = period(rule, anchor)
    const day = window.day
    this.slots.get(day)?.abort.abort()
    const slot: Slot = {
      result: {id: rule.id, version: rule.version, closed: now >= window.end, period: window, status: 'unknown', versions: {}},
      abort: new AbortController(),
    }
    this.slots.set(day, slot)
    if (rule.bindings.some(b => this.revoked.has(b.alias))) {
      slot.result = redact(slot.result)
    } else {
      const result = await evaluatePeriod(rule, window, now, this.read, slot.abort.signal)
      if (slot.abort.signal.aborted || this.slots.get(day) !== slot) return redact(result)
      slot.result = result
    }
    return structuredClone(slot.result)
  }

  /** Invalidate every dependent result before the first asynchronous re-read. */
  private async replay(matches: (result: GoalResult) => boolean, now: number) {
    const days = new Set<string>()
    for (const [day, slot] of this.slots) {
      if (!matches(slot.result)) continue
      slot.abort.abort()
      this.slots.delete(day)
      days.add(period(this.rule(day), day).day)
    }
    for (const day of days) {
      if (this.disposed) return
      await this.refresh(day, now)
    }
  }

  async apply(next: Revision, now: number) {
    this.append(next)
    await this.replay(result => result.period.day >= next.effectiveOn, now)
  }

  /** Includes every later trailing period that contains the corrected day. */
  correct(alias: string, changedDay: string, now: number) {
    return this.replay(result => result.period.startOn <= changedDay && changedDay < result.period.endOn &&
      this.rule(result.period.day).bindings.some(b => b.alias === alias), now)
  }

  revoke(alias: string) {
    this.revoked.add(alias)
    for (const slot of this.slots.values()) {
      if (!this.rule(slot.result.period.day).bindings.some(b => b.alias === alias)) continue
      slot.abort.abort()
      slot.result = redact(slot.result)
    }
  }

  async reauthorize(alias: string, now: number) {
    this.revoked.delete(alias)
    await this.replay(result => this.rule(result.period.day).bindings.some(b => b.alias === alias), now)
  }

  streak(): {confirmed: number; suspended: boolean} | null {
    const results = this.results()
    const latest = results.at(-1)
    if (!latest || this.rule(latest.period.day).streak === 'off' || results.some(r => r.status === 'hidden')) return null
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
