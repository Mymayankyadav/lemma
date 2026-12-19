// @vitest-environment-options {"url":"https://localhost/lemma/"}
import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {MemoryRouter} from 'react-router'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {authGeneration, authOwner, publishAuth} from '../../../src/data/authBoundary'
import {workflowMeasureWindow} from '../../../src/data/habits/native'
import {workflowStore} from '../../../src/data/workflows'
import {RunPage} from '../../../src/features/workflows/RunPage'

const owner = 'fixture-owner', sessionId = 'fixture-auth'
const task = 'fixture-task', run = '20000000-0000-4000-8000-000000000001'
const wire = ['LemmaLife', 'localMeasure', {protocol_version: 1, owner, sessionId, action: 'stop_workflow'}]
const api = vi.hoisted(() => ({session: vi.fn(), key: vi.fn(), send: vi.fn(), rpc: vi.fn()}))
vi.mock('../../../src/data/money/session', () => ({getMoneyOwnerSession: api.session, moneySessionKey: api.key}))

let root: Root | undefined
let container: HTMLDivElement
beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  history.replaceState(null, '', '/lemma/?flags=-workflows,-habitGoals')
  publishAuth({id: owner})
  const generation = authGeneration()
  api.key.mockReset().mockImplementation(() => generation + '/' + owner + '/' + sessionId)
  api.session.mockReset().mockResolvedValue({owner, generation, sessionId, client: {rpc: api.rpc}, assertCurrent() {
    if (owner !== authOwner() || generation !== authGeneration()) throw Error('Account changed')
  }})
  api.rpc.mockReset()
  api.send.mockReset()
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false)
  vi.stubGlobal('Capacitor', {
    isNativePlatform: () => true, getPlatform: () => 'android', nativePromise: api.send, Plugins: {},
    PluginHeaders: [{name: 'LemmaNative', methods: []},
      {name: 'LemmaLife', methods: [{name: 'localMeasure', rtype: 'promise'}]}],
  })
  vi.stubGlobal('androidBridge', {postMessage: vi.fn()})
  container = document.createElement('div')
  document.body.append(container)
})
afterEach(async () => {
  if (root) await act(async () => root?.unmount())
  root = undefined
  container.remove()
  publishAuth(null)
  localStorage.clear()
  history.replaceState(null, '', '/lemma/')
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

async function click(label: string) {
  const button = [...container.querySelectorAll('button')].find(node => node.textContent === label)
  expect(button, label).toBeDefined()
  await act(async () => button!.click())
}

describe('OS-L73 owner Stop and the local workflow reader', () => {
  it('attempts local withdrawal before the RPC and keeps retry and confirmation independent of a pending host', async () => {
    const calls: string[] = []
    const projection = {
      run_id: run, plan_id: 'fixture', revision: 1, epoch: 0, generation: 3, version: 0,
      state: 'running', node_id: 'start', loop_path: [], deadline: '2099-01-01T00:00:00Z',
      next_wake: null, stale: false, owner_paused: false, can_resume: false, events: [], effects: [], decision: null,
    }
    api.send.mockImplementation(() => {
      calls.push('local')
      return new Promise(() => {})
    })
    let online = false
    api.rpc.mockImplementation(async (name: string) => {
      if (name === 'workflow_run_views') return {data: [{...projection}]}
      if (name !== 'workflow_stop') throw Error('Unexpected request')
      calls.push('server')
      if (!online) throw Error('Offline')
      projection.state = 'stopped'
      return {data: ++projection.epoch}
    })
    root = createRoot(container)
    const store = workflowStore(task)
    await act(async () => root!.render(<MemoryRouter><RunPage target={{task, run}} store={store}/></MemoryRouter>))
    expect(container.textContent).toContain('Stop is still available')
    expect(calls).toEqual([])
    await click('Stop')
    expect(calls).toEqual(['local', 'server'])
    expect(api.send.mock.calls).toEqual([wire])
    expect(container.textContent).toContain('Stop pending')
    online = true
    await click('Retry Stop')
    expect(calls).toEqual(['local', 'server', 'local', 'server'])
    expect(api.send.mock.calls).toEqual([wire, wire])
    expect(api.rpc).toHaveBeenCalledWith('workflow_stop', {p_task: task, p_run: run})
    expect(container.textContent).toContain('Stop acknowledged')
  })

  it.each(['absent', 'failed', 'refused'])('still stops on the server when the host is %s', async state => {
    if (state === 'absent') vi.stubGlobal('Capacitor', undefined)
    if (state === 'failed') api.send.mockRejectedValue(Error('Host unavailable'))
    if (state === 'refused') api.send.mockResolvedValue({protocol_version: 1, owner, sessionId, ok: false, reason: 'unavailable'})
    api.rpc.mockResolvedValue({data: 4})
    const active = workflowMeasureWindow()
    const pending = workflowStore(task).stop(run)
    expect(active()).toBe(false)
    expect(await pending).toBe(4)
    expect(api.rpc.mock.calls).toEqual([['workflow_stop', {p_task: task, p_run: run}]])
    expect(api.send.mock.calls).toEqual(state === 'absent' ? [] : [wire])
  })

  it('never accepts a successful native receipt as server confirmation', async () => {
    api.send.mockResolvedValue({protocol_version: 1, owner, sessionId, ok: true, stopped: true})
    api.rpc.mockResolvedValue({error: 'unavailable'})
    await expect(workflowStore(task).stop(run)).rejects.toThrow('Workflow operation refused')
    expect(api.send.mock.calls).toEqual([wire])
    expect(api.rpc.mock.calls).toEqual([['workflow_stop', {p_task: task, p_run: run}]])
  })

  it('keeps Pause and Resume separate from withdrawal', async () => {
    history.replaceState(null, '', '/lemma/?flags=workflows')
    api.rpc.mockResolvedValue({data: true})
    const store = workflowStore(task)
    const active = workflowMeasureWindow()
    await store.setPaused(run, 2, 7, true)
    expect(active()).toBe(true)
    await store.setPaused(run, 2, 8, false)
    expect(active()).toBe(true)
    expect(api.rpc.mock.calls).toEqual([
      ['workflow_set_paused', {p_task: task, p_run: run, p_epoch: 2, p_version: 7, p_paused: true}],
      ['workflow_set_paused', {p_task: task, p_run: run, p_epoch: 2, p_version: 8, p_paused: false}],
    ])
    expect(api.send).not.toHaveBeenCalled()
  })

  it('rechecks the account after the pending owner session lookup', async () => {
    const pending = workflowStore(task).stop(run)
    publishAuth({id: 'different-owner'})
    await expect(pending).rejects.toThrow()
    expect(api.send).not.toHaveBeenCalled()
    expect(api.rpc).not.toHaveBeenCalled()
  })

  it('refuses an invalid run or a stale owner before either withdrawal', async () => {
    const store = workflowStore(task)
    const active = workflowMeasureWindow()
    await expect(store.stop('invalid')).rejects.toThrow()
    expect(active()).toBe(true)
    publishAuth({id: 'different-owner'})
    const newOwner = workflowMeasureWindow()
    await expect(store.stop(run)).rejects.toThrow()
    expect(newOwner()).toBe(true)
    expect(api.session).not.toHaveBeenCalled()
    expect(api.send).not.toHaveBeenCalled()
    expect(api.rpc).not.toHaveBeenCalled()
  })
})
