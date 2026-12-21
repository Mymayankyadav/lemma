import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {MemoryRouter} from 'react-router'
import {QueryClient, QueryClientProvider} from '@tanstack/react-query'
import {expect, it, vi} from 'vitest'
import {publishAuth} from '../../../src/data/authBoundary'
import {runPath} from '../../../src/data/workflows/runModel'
import Life from '../../../src/features/life/Page'
import {blankPlan} from '../../../src/features/workflows/outline'

const rpc = vi.hoisted(() => vi.fn())
vi.mock('../../../src/data/money/session', () => ({
  getMoneyOwnerSession: async () => ({owner: 'fixture-owner', sessionId: 'fixture-auth',
    assertCurrent: () => {}, client: {rpc}}),
}))
vi.mock('../../../src/data/mode', async original => ({
  ...await original<typeof import('../../../src/data/mode')>(), getMode: () => 'live',
}))

it('OS-L73 resolves Life links via the owner store and keeps Stop available after flag rollback', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true)
  vi.spyOn(document,'hidden','get').mockReturnValue(false)
  const rootElement = document.createElement('div')
  document.body.append(rootElement)
  const root = createRoot(rootElement)
  const client = new QueryClient({defaultOptions: {queries: {retry: false}}})
  const task = 'fixture-task', run = '20000000-0000-4000-8000-000000000001'
  const path = runPath(task, run)
  const plan = blankPlan('Owner_visible')
  const projection = {
    run_id: run, plan_id: plan.plan_id, revision: 1, epoch: 0, generation: 3, version: 0,
    state: 'running', node_id: 'start', loop_path: [], deadline: '2099-01-01T00:00:00Z',
    next_wake: null, stale: false, owner_paused: false, can_resume: false,
    events: [], effects: [], decision: null,
  }
  rpc.mockImplementation(async (name: string) => {
    if (name === 'workflow_run_views') return {data: [{...projection}]}
    if (name === 'workflow_saved') return {data: [{plan, enabled: false}]}
    if (name === 'workflow_stop') {
      projection.state = 'stopped'
      return {data: ++projection.epoch}
    }
    throw new Error('Unexpected RPC')
  })
  async function show(link: string, on: boolean) {
    history.replaceState(null, '', '/?flags=life,v8Look,v12Look,' + (on ? '' : '-') + 'workflows')
    await act(async () => root.render(<MemoryRouter key={link + on} initialEntries={[link]}>
      <QueryClientProvider client={client}><Life/></QueryClientProvider>
    </MemoryRouter>))
  }
  try {
    await import('../../../src/features/workflows/Page')
    publishAuth({id:'fixture-owner'})
    await show(path + '&run=other', true)
    expect(rootElement.textContent).toContain('Invalid run link')
    expect(rpc).not.toHaveBeenCalled()
    await show(path, true)
    expect(rpc).toHaveBeenCalledWith('workflow_run_views',{p_task:task,p_run:run})
    expect(rpc).toHaveBeenCalledWith('workflow_saved',{p_task:task,p_plan:plan.plan_id,p_revision:1})
    expect(rootElement.textContent).toContain('Owner visible')
    rpc.mockClear()
    await show(path, false)
    expect(rootElement.textContent).toContain('Stop is still available')
    expect(rootElement.textContent).not.toContain('Owner visible')
    expect(rpc).toHaveBeenCalledOnce()
    const stop = [...rootElement.querySelectorAll('button')].find(b => b.textContent === 'Stop')
    expect(stop).toBeDefined()
    await act(async () => stop!.click())
    expect(rpc).toHaveBeenCalledWith('workflow_stop',{p_task:task,p_run:run})
    expect(rootElement.textContent).toContain('Stop acknowledged')
    await act(async () => publishAuth(null))
    expect(rootElement.textContent).toContain('Sign in')
  } finally {
    await act(async () => root.unmount())
    rootElement.remove()
    client.clear()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    publishAuth(null)
    history.replaceState(null,'','/')
  }
})
