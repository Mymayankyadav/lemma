import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import WorkflowHosts from '../../../src/features/settings/WorkflowHosts'

const state = vi.hoisted(()=>({ enabled:true, list:vi.fn(), revoke:vi.fn(), test:vi.fn(), confirm:vi.fn() }))
vi.mock('../../../src/data/authBoundary',()=>({authGeneration:()=>1,onAccountChange:()=>()=>{}}))
vi.mock('../../../src/data/mode',()=>({getMode:()=> 'live'}))
vi.mock('../../../src/flags',()=>({isFlagOn:()=>state.enabled}))
vi.mock('../../../src/workflows/hosts',()=>({
  listWorkflowTasks:async()=>[{task_ref:'fixture-task',participant_ref:'fixture-main',title:'Morning'}],
  listWorkflowHosts:state.list,revokeHost:state.revoke,testHost:state.test,confirmHost:state.confirm,
}))

let host: HTMLDivElement, root: Root
const binding = { provider:'codex',mode:'manual',workspace_ref:'fixture-space',host_task_ref:'fixture-schedule',
  binding_id:'fixture-id',state:'verified',pending:2,phone_pending:1,expires_at:'2026-12-19T15:00:00Z',
  last_success:null,last_pickup:null,retry_at:'2026-12-19T14:00:00Z',deadline:'2026-12-19T14:01:00Z' }
const button = (text:string) => [...host.querySelectorAll('button')].find(b=>b.textContent===text)
const render = async () => { await act(async()=> root.render(<WorkflowHosts/>)) }
beforeEach(()=>{
  Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true})
  host=document.createElement('div')
  document.body.append(host)
  root=createRoot(host)
  state.enabled=true
  state.list.mockReset().mockResolvedValue([binding])
})
afterEach(async()=>{await act(async()=>root.unmount());host.remove()})

it('hides setup when disabled and no prior connections exist',async()=>{
  state.enabled=false
  state.list.mockResolvedValue([])
  await render()
  expect(host.textContent).toBe('')
})
it('uses explicit labels, status and a disabled test action until a task is chosen',async()=>{
  await render()
  expect(button('Test connection')?.disabled).toBe(true)
  expect(host.querySelectorAll('label input[required]')).toHaveLength(3)
  expect(host.textContent).toContain('Event wake is unsupported')
  expect(host.textContent).toContain('Pick up manually')
  expect(host.textContent).toContain('Claude Code')
  expect(host.textContent).toContain('Codex')
  expect(host.textContent).toContain('Quota backoff')
  expect(host.textContent).toContain('Last success')
  expect(host.textContent).toContain('Next deadline')
})
it('retains pending requests and revoke after service withdrawal',async()=>{
  state.enabled=false
  await render()
  expect(button('Test connection')).toBeUndefined()
  state.list.mockResolvedValue([{...binding,state:'revoked'}])
  await act(async()=>button('Revoke fixture-schedule')!.click())
  expect(state.revoke).toHaveBeenCalledWith(binding.binding_id)
  expect(host.textContent).toContain('Revoked')
  expect(host.textContent).toContain('2 pending · 1 waiting for phone')
  expect(button('Revoke fixture-schedule')).toBeUndefined()
})
it('reports denial without reflecting the raw server error',async()=>{
  state.list.mockRejectedValue(Error('private details'))
  await render()
  expect(host.querySelector('[role=status]')?.textContent).toContain('Could not verify')
  expect(host.textContent).not.toContain('private details')
})
