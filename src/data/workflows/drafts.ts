import type {PlanRevision} from '../../contracts'
import {decodeWire} from '../../workflows/plan/wire'
import {authGeneration, authOwner} from '../authBoundary'
import {isFlagOn} from '../../flags'

export type Draft = Readonly<{
  id: string
  plan: PlanRevision
  /** Forks stay bound to the originating task. */
  task?: string
}>

/** Persist the closed plan format, never simulation values, live targets,
 * session clients or credentials. Semantic errors are editable after restart. */
export function draftStore() {
  const owner = authOwner(), generation = authGeneration()
  const key = 'lemma.workflows.drafts.v1.' + encodeURIComponent(owner ?? '')
  function current() {
    return !!owner && owner === authOwner() && generation === authGeneration() && isFlagOn('workflows')
  }
  function checked(draft: Draft): Draft {
    if (!draft || typeof draft.id !== 'string' || !/^[a-zA-Z0-9-]{1,64}$/.test(draft.id) ||
        (draft.task !== undefined && !/^[a-zA-Z0-9_-]{8,96}$/.test(draft.task))) throw new Error('Invalid draft')
    const plan = decodeWire(draft.plan)
    if (plan.revision > 1 && !draft.task) throw new Error('Missing task for published revision')
    return {id: draft.id, plan, ...(draft.task && {task: draft.task})}
  }
  function list(): Draft[] {
    if (!current()) throw new Error('Sign in to access drafts.')
    const saved = JSON.parse(localStorage.getItem(key) ?? '[]')
    if (!Array.isArray(saved)) throw new Error('Unreadable drafts.')
    return saved.map(checked)
  }
  function save(draft: Draft) {
    const existing = list().filter(d => d.id !== draft.id)
    localStorage.setItem(key, JSON.stringify([checked(draft), ...existing]))
  }
  function remove(id: string) {
    const existing = list().filter(d => d.id !== id)
    localStorage.setItem(key, JSON.stringify(existing))
  }
  return {current, list, save, remove}
}
