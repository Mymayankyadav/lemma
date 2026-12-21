import {isFlagOn} from '../../flags'
import {authGeneration, authOwner} from '../../data/authBoundary'
import {getMode} from '../../data/mode'
import {getMoneyOwnerSession} from '../../data/money/session'
import {saveGoal} from '../../data/habits/goals'
import {nextRevision, revision, type Edit, type GoalControl, type Revision, type Rule} from '../../habits/rules'
import {ruleOnly} from './model'

export type GoalMeta = {name: string; today: boolean; archived: boolean}
export type GoalDraft = {rule: Rule; meta: GoalMeta; baseVersion: number}
export type GoalItem = {id: string; revisions: Revision[]; meta: GoalMeta; draft?: GoalDraft}
export type GoalList = {items: GoalItem[]; cached: boolean}
type Saved = {definitions: Revision[]; meta: Record<string, GoalMeta>; drafts: Record<string, GoalDraft>}
type Cache = Saved & {controls?: Record<string, GoalControl>}
const controlKey = (item: Revision) => item.id + ':' + item.version
export interface GoalBackend {
  owner: string
  current(): boolean
  list(): Promise<Revision[]>
  append(rule: Rule, previous: readonly Revision[], edit: Edit): Promise<Revision>
}
const empty = (): Saved => ({definitions: [], meta: {}, drafts: {}})
const fallback = (): GoalMeta => ({name: 'Untitled goal', today: false, archived: false})
function meta(input: GoalMeta): GoalMeta {
  if (!input || typeof input.name !== 'string' || !input.name.trim() || input.name.trim().length > 80 ||
    typeof input.today !== 'boolean' || typeof input.archived !== 'boolean') throw Error('Give this goal a name of 1 to 80 characters.')
  return {name: input.name.trim(), today: input.today, archived: input.archived}
}
function histories(definitions: readonly Revision[]): Map<string, Revision[]> {
  const grouped = new Map<string, Revision[]>()
  for (const raw of definitions) {
    const item = revision(raw)
    const group = grouped.get(item.id) ?? []
    group.push(item); grouped.set(item.id, group)
  }
  for (const group of grouped.values()) {
    group.sort((a,b) => a.version - b.version)
    if (group.some((item, index) => item.version !== index + 1 ||
      (item.control && group[item.control.sourceVersion - 1]?.control))) throw Error('Incomplete goal history. Refresh before editing.')
  }
  return grouped
}
/** Only definitions, local labels/preferences and explicit drafts persist. Never observations, grants or results. */
export class GoalBook {
  private readonly key: string
  constructor(private backend: GoalBackend, private storage: Pick<Storage, 'getItem'|'setItem'>) {
    this.key = `lemma.habit-goals.v1.${backend.owner}`
  }
  private assert() { if (!this.backend.current()) throw Error('The signed-in account changed. Reopen Goals.') }
  private read(): Saved {
    this.assert()
    try {
      const raw = this.storage.getItem(this.key)
      if (!raw || raw.length > 2_000_000) return empty()
      const saved = JSON.parse(raw) as Cache
      const result = empty()
      const definitions = saved.definitions.map(item => {
        const key = controlKey(item)
        return saved.controls && Object.hasOwn(saved.controls, key) ? {...item, control: saved.controls[key]} : item
      })
      histories(definitions)
      result.definitions = definitions
      for (const [id, value] of Object.entries(saved.meta ?? {})) {
        if (/^[A-Za-z0-9_-]{1,64}$/.test(id)) result.meta[id] = meta(value)
      }
      for (const [id, value] of Object.entries(saved.drafts ?? {})) {
        if (id !== value.rule.id || !Number.isSafeInteger(value.baseVersion) || value.baseVersion < 0) continue
        nextRevision(value.rule, [], Date.now())
        result.drafts[id] = {rule: ruleOnly(value.rule), meta: meta(value.meta), baseVersion: value.baseVersion}
      }
      return result
    } catch { return empty() }
  }
  private write(saved: Saved, notify = true) {
    this.assert()
    // Earlier clients strictly validate each twelve-field definition. Keep
    // markers beside the definitions and never infer them from equal targets.
    const controls: Record<string, GoalControl> = {}
    const definitions = saved.definitions.map(item => {
      const {control, ...plain} = item
      if (control) controls[controlKey(item)] = control
      return plain
    })
    const value = JSON.stringify({...saved, definitions, ...(Object.keys(controls).length && {controls})})
    if (value.length > 2_000_000) throw Error('Goal drafts exceed this device’s storage limit.')
    this.storage.setItem(this.key, value)
    if (notify && typeof window !== 'undefined') window.dispatchEvent(new Event('lemma:habit-goals-changed'))
  }
  async list(): Promise<GoalList> {
    let saved = this.read()
    let cached = false
    try {
      const definitions = await this.backend.list()
      this.assert(); histories(definitions); saved = this.read(); saved.definitions = definitions; this.write(saved, false)
    } catch (error) { this.assert(); cached = true }
    return {cached, items: this.items(saved)}
  }
  /** What this device already holds: the last definitions read in Goals, with its names, preferences and drafts. It never asks the account. */
  saved(): GoalList { return {cached: true, items: this.items(this.read())} }
  private items(saved: Saved): GoalItem[] {
    const groups = histories(saved.definitions)
    const ids = new Set([...groups.keys(), ...Object.keys(saved.drafts)])
    return [...ids].map(id => ({id, revisions: groups.get(id) ?? [],
      meta: saved.meta[id] ?? saved.drafts[id]?.meta ?? fallback(), draft: saved.drafts[id]}))
  }
  draft(rule: Rule, details: GoalMeta, baseVersion: number) {
    nextRevision(rule, [], Date.now())
    if (!Number.isSafeInteger(baseVersion) || baseVersion < 0) throw Error('Invalid draft version.')
    const saved = this.read()
    saved.drafts[rule.id] = {rule: ruleOnly(rule), meta: meta(details), baseVersion}
    this.write(saved)
  }
  discard(id: string) { const saved = this.read(); delete saved.drafts[id]; this.write(saved) }
  preferences(id: string, details: GoalMeta) {
    const saved = this.read()
    if (!saved.definitions.some(rule => rule.id === id)) throw Error('Save the goal first.')
    saved.meta[id] = meta(details); this.write(saved)
  }
  async save(rule: Rule, details: GoalMeta, baseVersion: number, edit: Edit = {kind: 'edit'}): Promise<Revision> {
    // A failed save keeps the explicit draft. It never silently overwrites a newer account revision.
    if (edit.kind === 'edit') this.draft(rule, details, baseVersion)
    const definitions = await this.backend.list(); this.assert()
    const previous = histories(definitions).get(rule.id) ?? []
    if ((previous.at(-1)?.version ?? 0) !== baseVersion) throw Error('This goal changed elsewhere. Refresh and compare your saved draft before saving.')
    const next = await this.backend.append(ruleOnly(rule), previous, edit); this.assert()
    if (next.id !== rule.id || next.version !== baseVersion + 1) throw Error('The saved revision did not match. Refresh this goal.')
    const saved = this.read()
    saved.definitions = [...definitions, revision(next)]; saved.meta[rule.id] = meta(details)
    if (!next.control) delete saved.drafts[rule.id]
    this.write(saved)
    return next
  }
}
export function ownerGoalBook(): GoalBook | null {
  const owner = authOwner(), generation = authGeneration()
  if (!owner || getMode() !== 'live' || !isFlagOn('habitGoals')) return null
  const current = () => owner === authOwner() && generation === authGeneration() && getMode() === 'live' && isFlagOn('habitGoals')
  return new GoalBook({owner, current, async list() {
    if (!current() || !isFlagOn('habitGoals')) throw Error('Goals unavailable.')
    const session = await getMoneyOwnerSession()
    if (session.owner !== owner || !session.sessionId) throw Error('Sign in to manage goals.')
    const {data, error} = await session.client.rpc('habit_read_goals_v2', {p_id: null})
    session.assertCurrent()
    if (!current() || error || !Array.isArray(data)) throw Error('Could not refresh goals from your account.')
    return data.map((row: {definition: Revision}) => revision(row.definition))
  }, append: saveGoal}, localStorage)
}
