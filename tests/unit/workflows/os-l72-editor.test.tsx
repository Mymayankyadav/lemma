import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import type {PlanRevision, PlanTransform} from '../../../src/contracts'
import {authGeneration, publishAuth} from '../../../src/data/authBoundary'
import {draftStore} from '../../../src/data/workflows/drafts'
import WorkflowLibrary from '../../../src/features/workflows/Library'
import {blankPlan, choices, newStep, problem, replaceRows} from '../../../src/features/workflows/outline'
import {preview} from '../../../src/features/workflows/preview'
import {validatePlan} from '../../../src/workflows/plan'

const task = {task_ref: 'test-task', title: 'Fixture workspace', participant_ref: 'main-ref',
  retention_until: '2099-01-01T00:00:00Z'}
const discover = vi.fn(async () => [task])
const list = vi.fn(async () => [] as {plan: PlanRevision; enabled: boolean}[])
const publish = vi.fn(async (plan: PlanRevision) => plan.revision)
const setEnabled = vi.fn(async (_id: string, _revision: number, enabled: boolean) => enabled)
const store = vi.fn(() => ({list, publish, setEnabled}))
let container: HTMLDivElement
let root: Root

const flag = (on: boolean) => history.replaceState(null, '', '/?flags=' + (on ? '' : '-') + 'workflows')
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  flag(true)
  publishAuth({id: 'fixture-a'})
  localStorage.clear()
  container = document.createElement('div')
  root = createRoot(container)
  document.body.append(container)
})
afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  publishAuth(null)
  history.replaceState(null, '', '/')
  localStorage.clear()
  vi.unstubAllGlobals()
})

const mount = async (key = 'first') => act(async () => root.render(<WorkflowLibrary key={key} discover={discover} store={store}/>))
function button(label: string) {
  const found = [...container.querySelectorAll('button')].find(el =>
    el.getAttribute('aria-label') === label || el.textContent?.trim() === label)
  expect(found, label).toBeDefined()
  return found!
}
const click = async (label: string) => act(async () => button(label).click())
async function change(label: string, value: string) {
  const field = [...container.querySelectorAll('label')].find(el => el.firstChild?.textContent === label)
    ?.querySelector('input,select')
  expect(field, label).toBeDefined()
  await act(async () => {
    const proto = field instanceof HTMLInputElement ? HTMLInputElement.prototype : HTMLSelectElement.prototype
    Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(field, value)
    field!.dispatchEvent(new Event('input', {bubbles: true}))
    field!.dispatchEvent(new Event('change', {bubbles: true}))
  })
}

function dependency() {
  const plan = blankPlan('Test')
  const output = newStep('transform', plan) as PlanTransform
  const consumer = {...output, node_id: 'consumer', inputs: [
    {...output.output, source: {kind: 'output' as const, node_id: output.node_id, port: 'result'}},
  ]}
  const [start, end] = plan.root.nodes
  return {plan, start, output, consumer, end}
}

describe('OS-L72 structured plan editing', () => {
  it('keeps nested steps together and reports the exact dependent row after a move', () => {
    const {plan, start, output, consumer, end} = dependency()
    const loop = newStep('repeat', plan)
    const nodes = [start, output, loop, consumer, end]
    const valid = replaceRows(plan, plan.root, nodes)
    expect(problem(valid)).toBeUndefined()
    expect(choices(valid, consumer).map(c => c.name)).toEqual(['ready', 'result'])
    const invalid = replaceRows(valid, valid.root, [start, consumer, loop, output, end])
    expect(problem(invalid)).toMatchObject({row: 'consumer', message: expect.stringContaining('forward')})
    expect(problem(valid)).toBeUndefined()
    expect(valid.root.nodes[2]).toEqual(loop)
    expect(choices(invalid, consumer).map(c => c.name)).toEqual(['ready'])
  })

  it('simulates both branches and missing input without any live backend', () => {
    const plan = blankPlan('Decide')
    const [start, end] = plan.root.nodes
    const decision = replaceRows(plan, plan.root, [start, newStep('branch', plan), end])
    const example = preview(decision, 'sample')
    const alternate = preview(decision, 'alternate')
    expect(example.trace.find(row => row.choice !== undefined)?.choice).toBe(true)
    expect(alternate.trace.find(row => row.choice !== undefined)?.choice).toBe(false)
    expect(preview(decision, 'unavailable').checkpoint.status).toBe('paused')
    expect(store).not.toHaveBeenCalled()
  })

  it('preserves invalid ordering across interrupted drafts and refuses stale-owner access', () => {
    const {plan, start, output, consumer, end} = dependency()
    const invalid = replaceRows(plan, plan.root, [start, consumer, output, end])
    const original = draftStore()
    original.save({id: 'draft', plan: invalid})
    expect(problem(draftStore().list()[0].plan)?.row).toBe('consumer')
    const generation = authGeneration()
    publishAuth({id: 'fixture-b'})
    expect(draftStore().list()).toEqual([])
    expect(() => original.list()).toThrow()
    publishAuth({id: 'fixture-a'})
    expect(authGeneration()).toBeGreaterThan(generation)
    expect(() => original.save({id: 'draft', plan})).toThrow()
    expect(draftStore().list()[0].plan).toEqual(invalid)
    expect(() => draftStore().save({id: 'draft', plan: {...plan, sample: 'secret'} as PlanRevision})).toThrow()
    expect(JSON.stringify(localStorage)).not.toContain('secret')
  })
})

describe('OS-L72 owner library', () => {
  it('creates by touch, inserts between rows, previews both paths and restores without saving samples', async () => {
    await mount()
    await click('New workflow')
    await change('Workflow name', 'Owner draft')
    await click('Insert before end')
    await click('If / otherwise')
    await click('Insert before step1_branch')
    await click('Wait')
    expect(draftStore().list()[0].plan.root.nodes.map(n => n.kind)).toEqual(['start','wait','branch','end'])
    await click('Preview')
    const simulation = container.querySelector('[aria-label="Simulation"]')!
    expect(simulation.textContent).toContain('· If true')
    await change('Sample ready', 'no')
    expect(simulation.textContent).toContain('· Otherwise')
    expect(JSON.stringify(localStorage)).not.toContain('samples')
    expect(store).not.toHaveBeenCalled()
    await mount('restart')
    await change('Search workflows', 'Owner draft')
    await click('Resume draft')
    expect(container.querySelector('[aria-label="Workflow editor"]')).not.toBeNull()
    expect(container.querySelector('[aria-label="Simulation"]')).toBeNull()
    expect(button('Publish v1').disabled).toBe(true)
    expect(container.textContent).toContain('Select an eligible task')
  })

  it('uses keyboard movement, disables invalid preview, identifies the source row and restores bindings with undo', async () => {
    const {plan, start, output, consumer, end} = dependency()
    draftStore().save({id: 'draft', plan: replaceRows(plan, plan.root, [start, output, consumer, end])})
    await mount()
    await click('Resume draft')
    const heading = container.querySelector('#step-consumer summary') as HTMLElement
    heading.focus()
    await act(async () => { heading.dispatchEvent(new KeyboardEvent('keydown', {key: 'ArrowUp', altKey: true, bubbles: true})) })
    expect(container.querySelector('#step-consumer [role=alert]')?.textContent).toContain('forward')
    expect(button('Preview').disabled).toBe(true)
    await click('Undo')
    expect(button('Preview').disabled).toBe(false)
    await click('Move up consumer')
    await click('Move down consumer')
    expect(problem(draftStore().list()[0].plan)).toBeUndefined()
  })

  it('publishes to the selected task only, forks without mutating v1 and pauses a scheduled trigger', async () => {
    await mount()
    await change('Publishing task', task.task_ref)
    await click('New workflow')
    await change('Start', 'calendar')
    await click('Publish v1')
    expect(publish).toHaveBeenCalledOnce()
    const published = publish.mock.calls[0][0]
    expect(Object.isFrozen(published)).toBe(true)
    expect(published.trigger.kind).toBe('calendar')
    expect(setEnabled).not.toHaveBeenCalled()
    expect(draftStore().list()).toEqual([])
    await click('Enable trigger')
    await click('Pause trigger')
    expect(setEnabled).toHaveBeenLastCalledWith(published.plan_id, 1, false)
    await click('Edit as new revision')
    await change('Start', 'manual')
    await click('Publish v2')
    expect(publish.mock.calls[1][0]).toMatchObject({revision: 2, trigger: {kind: 'manual'}})
    expect(published.trigger.kind).toBe('calendar')
    expect(store).toHaveBeenCalledWith(task.task_ref)
  })

  it('creates by keyboard, carries a nested step and refuses to publish after loss of permission', async () => {
    await mount()
    await change('Publishing task', task.task_ref)
    await act(async () => { button('New workflow').dispatchEvent(new KeyboardEvent('keydown', {key: 'n', altKey: true, bubbles: true})) })
    await click('Insert before end')
    await click('Repeat')
    await click('Insert before end')
    await click('Transform')
    await click('Move up step2_transform')
    const draft = draftStore().list()[0]
    expect(draft.plan.root.nodes.map(n => n.kind)).toEqual(['start', 'transform', 'repeat', 'end'])
    expect(draft.plan.root.nodes[2]).toMatchObject({body: {nodes: [{node_id: 'step1_repeat_body'}]}})
    expect(button('Publish v1').disabled).toBe(false)
    flag(false)
    await click('Publish v1')
    expect(publish).not.toHaveBeenCalled()
  })

  it('keeps drafts editable while offline, hides them on switch and blocks flag-off publication', async () => {
    discover.mockRejectedValueOnce(new Error('Offline'))
    await mount()
    await click('New workflow')
    expect(container.textContent).toContain('Reconnect to publish')
    await click('Preview')
    await act(async () => publishAuth({id: 'fixture-b'}))
    expect(container.textContent).toContain('No matching drafts')
    flag(false)
    await mount()
    expect(container.textContent).toContain('turned off')
    expect(publish).not.toHaveBeenCalled()
  })

  it('offers typed resources, limits, goal and approved-event policies', async () => {
    await mount()
    await click('New workflow')
    await change('Start', 'goal')
    await change('Transition', 'missed')
    await change('Already active', 'keep_one')
    await change('Missed start', 'skip')
    await change('steps', '50')
    const saved = draftStore().list()[0]
    expect(validatePlan(saved.plan).plan.trigger).toMatchObject({kind: 'goal', transition: 'missed', active: 'keep_one'})
    expect(saved.plan.budgets.steps).toBe(50)
    await change('Start', 'approved_event')
    expect(validatePlan(draftStore().list()[0].plan).plan.trigger.kind).toBe('approved_event')
  })
})
