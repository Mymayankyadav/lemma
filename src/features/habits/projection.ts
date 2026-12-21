import {approveMeasure, setManualCheckin, type MeasureAccess, type MeasureHost, type MeasureReading} from '../../data/habits'
import {approveRunSummary} from '../../data/habits/runSummary'
import {approvedGoalReads} from '../../data/habits/goals'
import {GoalHistory} from '../../habits/history'
import type {GoalResult} from '../../habits/evaluate'
import {period, type Revision} from '../../habits/rules'
import {activeRevision, currentDay, goalScope} from './model'

export type GoalServices = {approve: typeof approveMeasure; checkin: typeof setManualCheckin}
export const goalServices: GoalServices = {approve: approveMeasure, checkin: setManualCheckin}
/** Per-screen authority references and redacted derived results are disposed together. */
export class GoalProjection {
  private readonly summaries = new Map<string, ReturnType<typeof approveRunSummary>>()
  private readonly access = new Map<string, MeasureAccess>()
  private readonly history: GoalHistory
  private readonly observations = new Map<string, Extract<MeasureReading, {coverage: 'complete'}>>()
  private closed = false
  constructor(private revisions: readonly Revision[], private host: MeasureHost, private services = goalServices) {
    const read = approvedGoalReads((alias, day, version) => this.access.get(`${alias}:${day}:${version}`))
    this.history = new GoalHistory(revisions, async (binding, window, rule) => {
      const key = `${binding.alias}:${window.day}:${rule.version}`
      const reading = binding.measure === 'run.summary' ?
        await this.summaries.get(key)?.read(binding,window,rule) ?? {coverage:'unavailable' as const} :
        await read(binding, window, rule)
      if (this.closed) return {coverage: 'hidden'}
      if (reading.coverage === 'complete' && 'value' in reading) this.observations.set(key, reading)
      else this.observations.delete(key)
      return reading
    })
  }
  evidence(result: GoalResult) {
    const out: Record<string, Extract<MeasureReading, {coverage: 'complete'}>> = {}
    if (this.closed || result.status === 'hidden') return out
    for (const [alias, version] of Object.entries(result.versions)) {
      const key = `${alias}:${result.period.day}:${result.version}`
      const value = this.observations.get(key), access = this.access.get(key) ?? this.summaries.get(key)
      if (value?.version === version && access && access.expiresAt > Date.now()) out[alias] = {...value}
    }
    return out
  }
  expiresAt(): number | undefined {
    // Re-read before an observation becomes stale, even when its grant lasts longer.
    return [...this.access.values(),...this.summaries.values()].map(value => value.expiresAt)
      .concat([...this.observations.values()].map(value => value.as_of + 60_000))
      .filter(value => value > Date.now()).sort((a,b) => a-b)[0]
  }
  refresh(day: string | number, now = Date.now()): Promise<GoalResult> {
    if (this.closed) return Promise.reject(Error('This goal screen has closed.'))
    return this.history.refresh(day, now)
  }
  async allow(alias: string, anchor: string | number): Promise<void> {
    const rule = activeRevision(this.revisions, anchor), binding = rule?.bindings.find(value => value.alias === alias)
    if (this.closed || !rule || !binding) throw Error('Refresh this goal before approving a source.')
    const day = typeof anchor === 'number' ? currentDay(rule, anchor) : anchor
    if (binding.mode !== 'total') throw Error('This source needs separate event access; aggregate access is insufficient.')
    if (binding.measure === 'run.summary') {
      const window = period(rule,day), key = `${alias}:${window.day}:${rule.version}`
      const access = approveRunSummary(binding,window,rule)
      await this.summaries.get(key)?.remove()
      if (this.closed) { await access.remove(); return }
      this.summaries.set(key,access)
      await this.history.reauthorize(alias,Date.now())
      return
    }
    const scope = goalScope(binding, rule, day)
    const result = await this.services.approve(scope, Date.now() + 15 * 60_000, this.host)
    if (!result.approved) throw Error(`Source ${result.coverage}. The goal remains Unknown or Hidden.`)
    if (this.closed) { await result.access.remove(); return }
    const key = `${alias}:${period(rule, day).day}:${rule.version}`
    const previous = this.access.get(key)
    this.access.set(key, result.access)
    if (previous) await previous.remove()
    await this.history.reauthorize(alias, Date.now())
  }
  async remove(alias: string): Promise<boolean> {
    this.history.revoke(alias) // Purge visible evidence before waiting for the server.
    for (const key of this.observations.keys()) if (key.startsWith(alias + ':')) this.observations.delete(key)
    for (const [key,access] of this.summaries) if (access.scope.alias === alias) {
      this.summaries.delete(key); await access.remove()
    }
    const entries = [...this.access].filter(([, value]) => value.scope.alias === alias)
    for (const [key] of entries) this.access.delete(key)
    const results = await Promise.all(entries.map(([, value]) => value.remove()))
    return results.every(Boolean)
  }
  async checkin(alias: string, day: string, present: boolean): Promise<void> {
    if (this.closed || !this.revisions.some(rule => rule.bindings.some(binding => binding.alias === alias && binding.measure === 'manual.checkins')))
      throw Error('This goal does not contain that manual source.')
    if (!await this.services.checkin(alias, day, present)) throw Error('The check-in could not be saved. No result was changed.')
    await this.history.correct(alias, day, Date.now())
  }
  close() {
    this.closed = true; this.history.dispose()
    for (const value of this.access.values()) void value.remove().catch(() => false)
    for (const access of this.summaries.values()) void access.remove()
    this.summaries.clear()
    this.access.clear()
    this.observations.clear()
  }
}
