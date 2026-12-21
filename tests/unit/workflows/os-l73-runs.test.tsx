import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {MemoryRouter} from 'react-router'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import type {PlanRevision} from '../../../src/contracts'
import type {ApprovalInboxRow} from '../../../src/data/approval-inbox'
import {publishAuth} from '../../../src/data/authBoundary'
import {openDecision, type Phone} from '../../../src/data/workflows/decision'
import {
  destination, matchDecision, runPath, type Destination, type RunProjection, type RunStore,
} from '../../../src/data/workflows/runModel'
import {RunList, RunPage} from '../../../src/features/workflows/RunPage'
import {blankPlan, newStep, replaceRows} from '../../../src/features/workflows/outline'
import {compareRepair, reviewRepair} from '../../../src/features/workflows/repair'

const task = 'test-task'
const runId = 'aabbccdd-0000-4000-8000-000000000001'
const target: Destination = {task, run: runId}
const digest = 'd'.repeat(64)
const request = {id: 'request_123', revision: 3, digest}
const requested: Destination = {...target, expected: {epoch: 2, generation: 4, revision: 1,
  id: request.id, requestRevision: request.revision}}
const future = '2099-01-01T00:00:00Z'
const card: Extract<ApprovalInboxRow, {family: 'drive_request'}> = {
  family: 'drive_request', kind: 'drive_request', request_id: 'drive_request:request_123:3',
  title: 'Untrusted text', summary: 'Untrusted summary', origin_label: 'Drive', origin_item_ref: null,
  status: 'pending', live: true, created_at: '2026-01-01T00:00:00Z', expires_at: future,
  run_id: null, created_by_client: null, confidence: null, decided_by: null, undo_until: null,
  preview: {family: 'drive_request', kind: 'drive_request', task, ...request, action: 'open_phone'},
}
const shell = blankPlan('Synthetic')
const [start, end] = shell.root.nodes
const wait = newStep('wait', shell)
const plan = replaceRows(shell, shell.root, [start, wait, end])
const proposed: PlanRevision = {...replaceRows(plan, plan.root,
  [start, wait, {...wait, node_id: 'second'}, end]), revision: 2}
const initial: RunProjection = {
  run_id: runId, plan_id: plan.plan_id, revision: 1, generation: 4, epoch: 2, version: 7,
  state: 'waiting', node_id: wait.node_id, loop_path: [2], stale: false, owner_paused: false,
  can_resume: false, next_wake: '2030-01-01T00:00:00Z', deadline: future,
  events: [{version: 1, at: '2026-01-01T00:00:00Z', node_id: 'start', state: 'running'}],
  effects: [{node_id: 'observation', operation: 'read', state: 'received', result_ref: 'result-ref-1'}],
}
const decision: RunProjection = {...initial, state: 'needs_owner', decision: request}
const paused: RunProjection = {...initial, state: 'paused', loop_path: [], owner_paused: true, can_resume: true}
const uncertain: RunProjection = {...paused, effects: [
  {node_id: 'outbox', operation: 'write', state: 'claimed', result_ref: null},
]}

let live: RunProjection
let container: HTMLDivElement, root: Root
let phone: Phone, store: RunStore
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  history.replaceState(null, '', '/?flags=workflows,driveTasks')
  localStorage.clear()
  publishAuth({id: 'fixture-owner'})
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false)
  live = initial
  store = {
    runs: vi.fn(async () => [live]),
    read: vi.fn(async (_id, revision) => ({plan: revision === 1 ? plan : proposed, enabled: false})),
    list: vi.fn(async () => [plan, proposed].map(plan => ({plan, enabled: false}))),
    setPaused: vi.fn(async (_run, _epoch, _version, paused) => {
      live = {...live, state: paused ? 'paused' : 'running', owner_paused: paused, can_resume: paused,
        version: live.version + 1}
    }),
    stop: vi.fn(async () => {
      live = {...live, state: 'stopped', epoch: live.epoch + 1, version: live.version + 1}
      return live.epoch
    }),
  }
  phone = {available: () => true, lookup: vi.fn(async () => card), open: vi.fn()}
  root = createRoot(container = document.createElement('div'))
  document.body.append(container)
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
const mount = async (location = target, visit = 'first') => act(async () => {
  root.render(<MemoryRouter><RunPage key={visit} target={location} store={store} phone={phone}/></MemoryRouter>)
})
const button = (label: string) => [...container.querySelectorAll('button')].find(el => el.textContent === label)
async function click(label: string) {
  const target = button(label)
  expect(target, label).toBeDefined()
  await act(async () => target!.click())
}

describe('OS-L73 current owner run and recovery', () => {
  it('links the selected task to the run and renders the wake, pass, requirements, effects and outputs', async () => {
    await act(async () => root.render(<MemoryRouter><RunList task={task} store={store}/></MemoryRouter>))
    expect(container.querySelector('a')?.getAttribute('href')).toBe(runPath(task, runId))
    await mount()
    expect(store.runs).toHaveBeenCalledWith(runId)
    expect(store.read).toHaveBeenCalledWith(plan.plan_id, 1)
    expect(container.textContent).toContain('Pass 3')
    expect(container.textContent).toContain('Next eligible wake')
    expect(container.textContent).toContain('Requires')
    expect(container.textContent).toContain('Waiting for time')
    expect(container.textContent).toContain('observation · read · received')
    expect(container.querySelector('td')?.textContent).toBe('result-ref-1')
  })

  it('pauses a checked checkpoint, resumes only the owner pause and fences device pauses', async () => {
    await mount()
    await click('Pause')
    expect(store.setPaused).toHaveBeenCalledWith(runId, 2, 7, true)
    await click('Resume')
    expect(store.setPaused).toHaveBeenCalledWith(runId, 2, 8, false)
    live = {...paused, can_resume: false, owner_paused: false}
    await click('Refresh')
    expect(button('Resume')).toBeUndefined()
    expect(button('Stop')).toBeDefined()
    expect(container.textContent).toContain('recheck the device')
  })

  it('refuses changed versions and redacts lookup errors without dispatch', async () => {
    await mount()
    live = {...initial, version: 8}
    await click('Pause')
    expect(store.setPaused).not.toHaveBeenCalled()
    vi.mocked(store.runs).mockRejectedValueOnce(new Error('secret.example / body'))
    await click('Refresh')
    expect(container.innerHTML).not.toMatch(/secret.example|result-ref-1/)
    expect(button('Stop')).toBeDefined()
  })

  it('shows an outstanding write after disconnect, never resumes it and preserves Stop across visits', async () => {
    live = uncertain
    await mount()
    expect(container.textContent).toContain('unresolved')
    expect(button('Resume')).toBeUndefined()
    await act(async () => { window.dispatchEvent(new Event('offline')) })
    expect(container.textContent).toContain('Disconnected')
    vi.mocked(store.stop).mockRejectedValueOnce(new Error('private failure'))
    await click('Stop')
    expect(container.textContent).toContain('Stop pending')
    expect(container.innerHTML).not.toContain('private failure')
    await mount(target, 'second')
    expect(button('Retry Stop')).toBeDefined()
    expect(store.stop).toHaveBeenCalledOnce()
    await click('Retry Stop')
    expect(container.textContent).toContain('Stop acknowledged')
    expect(container.textContent).toContain('unresolved')
    expect(store.setPaused).not.toHaveBeenCalled()
  })

  it('uses a fresh terminal read as the Stop acknowledgement, never the epoch alone', async () => {
    await mount()
    vi.mocked(store.stop).mockResolvedValueOnce(3)
    vi.mocked(store.runs).mockRejectedValueOnce(new Error('No connection'))
    await click('Stop')
    expect(container.textContent).toContain('Stop pending')
    expect(container.textContent).not.toContain('Stop acknowledged')
    live = {...initial, epoch: 3, state: 'stopped'}
    await click('Refresh')
    expect(container.textContent).toContain('Stop acknowledged')
    expect(button('Retry Stop')).toBeUndefined()
    expect(store.stop).toHaveBeenCalledOnce()
  })

  it('keeps Stop reachable when custom views, hosts and workflow creation are off', async () => {
    history.replaceState(null, '', '/?flags=-workflows,-workflowHosts')
    await mount()
    expect(button('Stop')).toBeDefined()
    expect(button('Pause')).toBeUndefined()
    expect(store.read).not.toHaveBeenCalled()
    expect(container.textContent).not.toContain('Synthetic')
    await click('Stop')
    expect(store.stop).toHaveBeenCalledExactlyOnceWith(runId)
  })
})

describe('OS-L73 decision handoff', () => {
  it('parses identities only and refuses stale or ambiguous decision links', async () => {
    const path = runPath(task, runId).split('?')[1]
    expect(destination(path)).toEqual(target)
    const query = path + '&decision=request_123&epoch=2&generation=4&revision=1&requestRevision=3'
    expect(destination(query)).toEqual(requested)
    expect(destination(path + '&task=other-ref')).toBeNull()
    expect(destination(path + '&decision=request_123')).toBeNull()
    expect(matchDecision(requested, {...decision, generation: 5})).toBe(false)
    live = {...decision, epoch: 3}
    await mount(requested)
    expect(container.textContent).toContain('Inbox link is stale')
    expect(button('Open Drive on phone')).toBeUndefined()
    expect(phone.open).not.toHaveBeenCalled()
  })

  it('uses exactly one existing native Inbox action with no generic approval or denial', async () => {
    live = decision
    await mount(requested)
    const handoff = button('Open Drive on phone')!
    await act(async () => { handoff.click(); handoff.click() })
    expect(phone.lookup).toHaveBeenCalledExactlyOnceWith('drive_request:request_123:3')
    expect(phone.open).toHaveBeenCalledExactlyOnceWith('lemma://drive-request/test-task/request_123/3/' + digest)
    expect(container.innerHTML).not.toContain('Untrusted')
    expect(button('Approve')).toBeUndefined()
    expect(button('Deny')).toBeUndefined()
    expect(button('Stop')).toBeDefined()
  })

  it('rejects changed digests, expiry, unsupported web hosts, replacement revisions and account switches', async () => {
    live = decision
    for (const bad of [
      {...card, expires_at: '2020-01-01T00:00:00Z'}, {...card, live: false},
      {...card, preview: {...card.preview, digest: 'b'.repeat(64)}},
      {...card, preview: {...card.preview, task: 'other-task'}},
    ]) {
      vi.mocked(phone.lookup).mockResolvedValueOnce(bad)
      expect(await openDecision(store, requested, decision, phone, () => true)).toBe(false)
    }
    expect(await openDecision(store, requested, decision, {...phone, available: () => false}, () => true)).toBe(false)
    live = {...decision, revision: 2}
    expect(await openDecision(store, requested, decision, phone, () => true)).toBe(false)
    live = decision
    vi.mocked(phone.lookup).mockImplementationOnce(async () => {
      publishAuth({id: 'other-owner'})
      return card
    })
    expect(await openDecision(store, requested, decision, phone, () => true)).toBe(false)
    expect(phone.open).not.toHaveBeenCalled()
  })
})

describe('OS-L73 pinned repair review', () => {
  it('compares saved revisions with a safe prefix and never remaps an unresolved or altered path', () => {
    const comparison = compareRepair(paused, plan, proposed)
    expect(comparison.cursor).toBe(wait.node_id)
    expect(comparison.samples.map(s => s.scenario)).toEqual(['sample','alternate','unavailable'])
    expect(compareRepair(uncertain, plan, proposed).cursor).toBeNull()
    expect(compareRepair({...paused, loop_path: [1]}, plan, proposed).cursor).toBeNull()
    const changed = {...proposed, root: {nodes: [start, {...wait, node_id: 'before'}, wait, end]}}
    expect(compareRepair(paused, plan, changed).cursor).toBeNull()
    expect(compareRepair(paused, plan, {...proposed, budgets: {...plan.budgets, steps: 90}}).cursor).toBeNull()
    expect(() => compareRepair(paused, plan, plan)).toThrow()
    expect(() => compareRepair(paused, plan, {...proposed, plan_id: 'foreign'})).toThrow()
  })

  it('rechecks the live version after fetching both plans', async () => {
    live = {...paused, version: 8}
    await expect(reviewRepair(store, paused, 2)).rejects.toThrow('Run changed')
    expect(store.read).toHaveBeenCalledWith(plan.plan_id, 1)
    expect(store.read).toHaveBeenCalledWith(plan.plan_id, 2)
  })

  it('shows the diff and sample outcomes without changing the run', async () => {
    live = paused
    await mount()
    await click('Find saved revisions')
    await click('Compare v2')
    expect(container.textContent).toContain('Proposed v2')
    expect(container.textContent).toContain('Possible resume point')
    expect(container.textContent).toContain('Simulation only')
    await click('Close comparison')
    expect(store.setPaused).not.toHaveBeenCalled()
    expect(store.stop).not.toHaveBeenCalled()
  })
})
