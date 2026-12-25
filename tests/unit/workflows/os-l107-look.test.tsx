import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {MemoryRouter} from 'react-router'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import type {PlanRevision} from '../../../src/contracts'
import {publishAuth} from '../../../src/data/authBoundary'
import type {RunProjection, RunStore} from '../../../src/data/workflows/runModel'
import {span, stepDetail, stepTitle} from '../../../src/features/workflows/Look'
import WorkflowLibrary from '../../../src/features/workflows/Library'
import {blankPlan, newStep} from '../../../src/features/workflows/outline'
import {RunList} from '../../../src/features/workflows/RunPage'

const name = 'A task with a name that is far too long for one line of a phone screen'
const task = {task_ref: 'test-task', title: name, participant_ref: 'main-ref', retention_until: '2099-01-01T00:00:00Z'}
const plan = blankPlan('Morning_review')
const revisions: PlanRevision[] = [plan, {...plan, revision: 2}]
const run = (state: RunProjection['state'], id: number, at: string): RunProjection => ({
  run_id: 'aabbccdd-0000-4000-8000-00000000000' + id, plan_id: plan.plan_id, revision: 1, generation: 0, epoch: 0, version: 1,
  state, node_id: 'start', loop_path: [], stale: false, owner_paused: state === 'paused', can_resume: state === 'paused',
  next_wake: null, deadline: '2099-01-01T00:00:00Z', events: [{version: 1, at, node_id: 'start', state}], effects: [],
})
const store = {list: vi.fn(async () => revisions.map(plan => ({plan, enabled: false}))), publish: vi.fn(), setEnabled: vi.fn()}
const runs = vi.fn(async () => [run('paused', 1, '2026-01-02T00:00:00Z'), run('done', 2, '2026-01-01T00:00:00Z'), run('failed', 3, '2026-01-03T00:00:00Z')])
const runStore = {runs} as unknown as RunStore

let container: HTMLDivElement, root: Root
beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false)
  history.replaceState(null, '', '/?flags=workflows')
  localStorage.clear()
  vi.clearAllMocks()
  publishAuth({id: 'fixture-owner'})
  root = createRoot(container = document.createElement('div'))
  document.body.append(container)
  await act(async () => root.render(<MemoryRouter><WorkflowLibrary discover={async () => [task]} store={() => store}
    runs={(task, view, routines) => <RunList task={task} store={runStore} view={view}>{routines}</RunList>}/></MemoryRouter>))
})
afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  publishAuth(null)
  history.replaceState(null, '', '/')
  localStorage.clear()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})
const button = (label: string) => [...container.querySelectorAll('button')].find(el => el.textContent === label)!
const click = (label: string) => act(async () => button(label).click())
async function set(field: HTMLInputElement | HTMLSelectElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value')!.set!.call(field, value)
    field.dispatchEvent(new Event(field instanceof HTMLSelectElement ? 'change' : 'input', {bubbles: true}))
  })
}
const chooser = () => container.querySelector<HTMLSelectElement>('.wf-choice select')!
const shown = (label: string) => {
  const part = container.querySelector(`section[aria-label="${label}"]`)
  return !!part && !part.closest('[hidden]')
}

it('shows the whole name of the chosen task and keeps the select as the control', async () => {
  expect(container.querySelector('.wf-choice strong')?.textContent).toBe('Select a task')
  await set(chooser(), task.task_ref)
  const seen = container.querySelector('.wf-choice strong')!
  expect(seen.textContent).toBe(name)
  expect(seen.getAttribute('aria-hidden')).toBe('true')
  expect(chooser().closest('label')?.firstChild?.textContent).toBe('Publishing task')
})

it('switches the views without asking the server again', async () => {
  await set(chooser(), task.task_ref)
  expect([shown('Runs'), shown('Saved routines'), shown('Last result'), shown('Finished runs')]).toEqual([true, true, true, false])
  // The newest version only, and the run that ended last.
  expect(container.querySelectorAll('section[aria-label="Saved routines"] li')).toHaveLength(1)
  expect(container.querySelector('section[aria-label="Saved routines"]')?.textContent).toContain('Run Morning review v2')
  expect(container.querySelector('section[aria-label="Last result"]')?.textContent).toContain('failed')
  expect(container.querySelector('section[aria-label="Runs"]')?.textContent).toContain('1 paused')
  await click('Routines')
  expect(button('Routines').getAttribute('aria-current')).toBe('true')
  expect([shown('Runs'), shown('Saved routines'), shown('Finished runs')]).toEqual([false, false, false])
  expect(container.querySelector('input[type=search]')!.closest('[hidden]')).toBeNull()
  await click('History')
  expect([shown('Runs'), shown('Finished runs'), shown('Create from history')]).toEqual([false, true, true])
  expect(container.querySelectorAll('section[aria-label="Finished runs"] a')).toHaveLength(2)
  expect(runs).toHaveBeenCalledTimes(1)
  expect(store.list).toHaveBeenCalledTimes(1)
})

it('ties the naming rule to the field and marks a name that breaks it', async () => {
  await click('New workflow')
  const field = [...container.querySelectorAll('label')].find(el => el.firstChild?.textContent === 'Workflow name')!.querySelector('input')!
  expect(document.getElementById(field.getAttribute('aria-describedby')!)?.textContent).toContain('Start with a letter.')
  expect(field.getAttribute('aria-invalid')).toBeNull()
  await set(field, '9 lives')
  expect(field.getAttribute('aria-invalid')).toBe('true')
  await click('Back to library')
  expect(button('Routines').getAttribute('aria-current')).toBe('true')
  expect(button('Resume draft').closest('[hidden]')).toBeNull()
})

it('names a step by the owner’s name or its kind, with times in words', () => {
  const wait = newStep('wait', plan)
  expect(stepTitle(wait)).toBe('Wait')
  expect(stepTitle({...wait, node_id: 'Wait_one_minute'})).toBe('Wait one minute')
  expect(stepDetail({...wait, signal: 'time', timeout_ms: 60_000} as typeof wait, plan)).toBe('1 minute')
  expect([span(1500), span(4000), span(7_200_000)]).toEqual(['1500 ms', '4 seconds', '2 hours'])
})
