import {QueryClient, QueryClientProvider} from '@tanstack/react-query'
import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {MemoryRouter} from 'react-router'
import {expect, it, vi} from 'vitest'
import {v12HubSections, v12SectionSelected} from '../../../src/app/v12/Navigation'
import {publishAuth} from '../../../src/data/authBoundary'
import Life from '../../../src/features/life/Page'
import * as hosts from '../../../src/workflows/hosts'

it('OS-L72 mounts the owner task selector in Life without requiring host wake, hides it when off', async () => {
  const old = location.href
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  const client = new QueryClient({defaultOptions: {queries: {retry: false}}})
  const task = {task_ref: 'test-task', title: 'Demo workspace', participant_ref: 'main-ref',
    retention_until: '2099-01-01T00:00:00Z'}
  const discover = vi.spyOn(hosts, 'listWorkflowTasks').mockResolvedValue([
    task, {...task, participant_ref: null, title: 'Not a member'},
    {...task, retention_until: '2000-01-01T00:00:00Z', title: 'Expired'},
  ])
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const path = '/life?section=workflows'
  const show = async (on: boolean) => {
    history.replaceState(null, '', '/?flags=life,v8Look,v12Look,-workflowHosts,' + (on ? '' : '-') + 'workflows')
    await act(async () => root.render(<MemoryRouter initialEntries={[path]}>
      <QueryClientProvider client={client}><Life/></QueryClientProvider>
    </MemoryRouter>))
  }
  try {
    publishAuth({id: 'fixture-owner'})
    await show(false)
    expect(v12HubSections('Life').some(s => s.to === path)).toBe(false)
    expect(discover).not.toHaveBeenCalled()
    expect(container.textContent).toContain('turned off')
    await import('../../../src/features/workflows/Page')
    await show(true)
    expect(v12HubSections('Life')).toContainEqual({to: path, label: 'Workflows'})
    expect(v12SectionSelected(path, '/life', '?section=workflows')).toBe(true)
    expect(discover).toHaveBeenCalledOnce()
    expect(container.textContent).toContain('Demo workspace')
    expect(container.textContent).not.toMatch(/test-task|Expired|Not a member/)
    expect(container.querySelector('[aria-label="Workflows"]')).not.toBeNull()
    await show(false)
    expect(container.textContent).not.toContain('Demo workspace')
  } finally {
    await act(async () => root.unmount())
    client.clear()
    container.remove()
    discover.mockRestore()
    vi.unstubAllGlobals()
    publishAuth(null)
    history.replaceState(null, '', old)
  }
})
