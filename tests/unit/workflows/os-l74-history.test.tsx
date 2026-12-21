import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import type {PlanRevision} from '../../../src/contracts'
import {publishAuth} from '../../../src/data/authBoundary'
import type {WorkflowRunView} from '../../../src/data/workflows'
import {draftStore} from '../../../src/data/workflows/drafts'
import WorkflowLibrary from '../../../src/features/workflows/Library'
import {blankPlan, newStep, replaceRows} from '../../../src/features/workflows/outline'
import {listWorkflowTasks} from '../../../src/workflows/hosts'

const rpc = vi.hoisted(() => vi.fn())
vi.mock('../../../src/data/mode', () => ({getMode: () => 'live'}))
vi.mock('../../../src/data/money/session', () => ({
  getMoneyOwnerSession: async () => ({owner: 'fixture-owner',sessionId: 'fixture-session',
    assertCurrent: () => {},client: {rpc}}),
}))
const task = 'fixture-task', run = '20000000-0000-4000-8000-000000000001'
const future = '2099-01-01T00:00:00Z'
const shell = blankPlan('Original')
const [start,end] = shell.root.nodes
const transform = newStep('transform',shell), wait = newStep('wait',shell)
const plan = replaceRows(shell,shell.root,[start,transform,wait,end])
let container: HTMLDivElement, root: Root, live: WorkflowRunView
let published: PlanRevision | undefined

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true)
  publishAuth({id:'fixture-owner'})
  history.replaceState(null,'','/?flags=workflows,workflowHosts')
  localStorage.clear()
  sessionStorage.clear()
  root = createRoot(container = document.createElement('div'))
  document.body.append(container)
  published = undefined
  live = {run_id:run,plan_id:plan.plan_id,revision:1,version:0,epoch:0,generation:1,
    state:'running',node_id:'start',loop_path:[],stale:false,owner_paused:false,can_resume:false,
    deadline:future,next_wake:null,events:[],effects:[],decision:null}
  rpc.mockReset()
  rpc.mockImplementation(async (name:string,fields: Record<string,unknown>) => {
    if (name === 'workflow_task_contexts') return {data:[{task_ref:task,title:'Synthetic source',
      participant_ref:'fixture-main',retention_until:future}]}
    if (name === 'workflow_saved') return {data:[{plan:fields.p_plan === published?.plan_id && published ? published : plan,
      enabled:false}]}
    if (name === 'workflow_run_views') return {data:[live]}
    if (name === 'workflow_publish') {
      published = fields.p_plan as PlanRevision
      return {data:published.revision}
    }
    if (name === 'workflow_host_status') return {data:[{
      task_ref:task,provider:'codex',mode:'manual',installation_ref:'fixture-install',
      workspace_ref:'fixture-space',host_task_ref:'fixture-host',state:'verified',
      binding_id:'10000000-0000-4000-8000-000000000001',expires_at:future,last_success:null,
      last_pickup:null,retry_at:null,deadline:null,pending:0,phone_pending:0,
    }]}
    if (name === 'workflow_start') return {data:run}
    throw new Error('Unexpected RPC')
  })
})
afterEach(async () => {
  await act(async () => root.unmount())
  vi.useRealTimers()
  container.remove()
  publishAuth(null)
  history.replaceState(null,'','/')
  localStorage.clear()
  sessionStorage.clear()
  vi.unstubAllGlobals()
})
function button(text:string) {
  const found = [...container.querySelectorAll('button')].find(b => b.textContent === text)
  expect(found,text).toBeDefined()
  return found!
}
async function click(text:string) {
  await act(async () => button(text).click())
}
async function set(label:string,value:string) {
  const element = [...container.querySelectorAll('label')].find(l => l.textContent?.startsWith(label))
    ?.querySelector('input,select')
  expect(element,label).toBeDefined()
  await act(async () => {
    const proto = element instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype
    Object.getOwnPropertyDescriptor(proto,'value')!.set!.call(element,value)
    element!.dispatchEvent(new Event('input',{bubbles:true}))
    element!.dispatchEvent(new Event('change',{bubbles:true}))
  })
}
async function mount() {
  await act(async () => root.render(<WorkflowLibrary discover={listWorkflowTasks}/>))
  await set('Publishing task',task)
  expect(rpc.mock.calls.some(([name]) => name === 'workflow_run_views')).toBe(false)
}
async function record() {
  await click('Create from history')
  await set('Session to record',run)
  await click('Record selected session')
  expect(container.textContent).toContain('Recording · 0 actions')
  const events = [transform,wait,transform,wait].map((node,i) => ({
    node_id:node.node_id, version:i+1, state:'running' as const, at:new Date().toISOString(),
  }))
  live = {...live,version:4,events}
  await click('Stop recording')
  expect(container.textContent).toContain('Trim actions')
  expect(sessionStorage.length).toBe(1)
}
async function convert() {
  await click('Propose routine')
  expect(container.textContent).toContain('Inferred loop')
  expect(container.textContent).toContain('Source actions 1–4')
  expect(button('Edit proposed draft').disabled).toBe(true)
  await set('Replace value at action 1','ready')
  await set('Routine name','Review inputs')
  await click('Test with samples')
  expect(container.textContent).toContain('Simulation · done')
  await click('Edit proposed draft')
  expect(sessionStorage.length).toBe(0)
  expect(draftStore().list()[0].plan.plan_id).toBe('Review_inputs')
  expect(JSON.stringify(localStorage)).not.toMatch(/fixture-task|Original|fixture-session|20000000|uncertain/)
}

async function stopDuringPoll() {
  vi.useFakeTimers()
  await mount()
  await click('Create from history')
  await set('Session to record',run)
  await click('Record selected session')
  const snapshot = live
  let release!: () => void
  const delayed = new Promise(resolve => { release = () => resolve({data:[snapshot]}) })
  rpc.mockImplementationOnce(() => delayed)
  await act(async () => { vi.advanceTimersByTime(4_000) })
  expect(rpc.mock.calls.at(-1)?.[0]).toBe('workflow_run_views')
  const at = Date.now()
  vi.setSystemTime(at + 2)
  await click('Stop recording')
  vi.setSystemTime(at + 4)
  live = {...live,version:2,events:[
    {node_id:transform.node_id,version:1,state:'running',at:new Date(at + 1).toISOString()},
    {node_id:wait.node_id,version:2,state:'running',at:new Date(at + 3).toISOString()},
  ]}
  return release
}

it('preserves the final eligible action on Stop during a poll and excludes later events',async () => {
  const release = await stopDuringPoll()
  await act(async () => { release() })
  expect(container.textContent).toContain('Trim actions')
  expect(container.querySelectorAll('input[type=checkbox]')).toHaveLength(1)
  await click('Propose routine')
  expect(container.textContent).toContain('Replace value at action 1')
})

it('cancels a pending Stop without writing into a new recording',async () => {
  const release = await stopDuringPoll()
  await click('Cancel recording')
  await click('Create from history')
  await set('Session to record',run)
  await click('Record selected session')
  const calls = rpc.mock.calls.length
  await act(async () => { release() })
  expect(rpc.mock.calls).toHaveLength(calls)
  expect(container.textContent).toContain('Recording · 0 actions')
  expect(container.textContent).not.toContain('Trim actions')
  expect(sessionStorage.length).toBe(0)
})

it('keeps an active recording across a poll that sees an owner pause',async () => {
  vi.useFakeTimers()
  await mount()
  live = {...live,version:1,state:'waiting',node_id:wait.node_id}
  await click('Create from history')
  await set('Session to record',run)
  await click('Record selected session')

  live = {...live,version:2,state:'paused',owner_paused:true,can_resume:true,
    events:[{version:2,node_id:wait.node_id,state:'paused',at:new Date().toISOString()}]}
  await act(async () => { vi.advanceTimersByTime(4_000) })
  const duringPause = container.textContent

  const at = new Date().toISOString()
  live = {...live,version:4,state:'running',node_id:transform.node_id,owner_paused:false,can_resume:false,
    events:[...live.events,{version:3,node_id:wait.node_id,state:'waiting',at},
      {version:4,node_id:transform.node_id,state:'running',at}]}
  await act(async () => { vi.advanceTimersByTime(4_000) })
  expect(container.textContent).toContain('Recording · 1 action')
  expect(duringPause).toContain('Recording · 0 actions')
  await click('Stop recording')
  expect(container.querySelectorAll('input[type=checkbox]')).toHaveLength(1)
  await click('Propose routine')
  expect(container.textContent).toContain('Replace value at action 1')
  expect(container.textContent).not.toContain('Inferred loop')
})

it('trims a selected window and removes all trace data on cancellation and explicit discard',async () => {
  await mount()
  await click('Create from history')
  await set('Session to record',run)
  await click('Record selected session')
  await click('Cancel recording')
  expect(sessionStorage.length).toBe(0)
  await record()
  const check = container.querySelectorAll<HTMLInputElement>('input[type=checkbox]')[1]
  await act(async () => check.click())
  await click('Propose routine')
  expect(container.textContent).toContain('3 selected')
  expect(container.textContent).not.toContain('Inferred loop')
  await click('Discard history')
  expect(sessionStorage.length).toBe(0)
  expect(draftStore().list()).toEqual([])
  expect(published).toBeUndefined()
})
it('removes a converted draft and all derived traces on delete',async () => {
  await mount()
  await record()
  await convert()
  await click('Back to library')
  await click('Discard draft')
  expect(draftStore().list()).toEqual([])
  expect(sessionStorage.length).toBe(0)
  expect(published).toBeUndefined()
})
it('simulates, publishes an immutable revision, and starts by name with a fresh manual occurrence',async () => {
  await mount()
  await record()
  await convert()
  await click('Publish v1')
  expect(published).toMatchObject({plan_id:'Review_inputs',revision:1,trigger:{kind:'manual'}})
  expect(draftStore().list()).toEqual([])
  expect(rpc.mock.calls.some(([name]) => name === 'workflow_start')).toBe(false)
  await click('Run Review inputs v1')
  expect(button('Start once').disabled).toBe(true)
  await set('ready · boolean','false')
  await click('Start once')
  expect(container.textContent).toContain('Start registered')
  const call = rpc.mock.calls.find(([name]) => name === 'workflow_start')
  expect(call?.[1]).toMatchObject({p_plan:'Review_inputs',p_revision:1,p_scheduled:false,p_input_ref:expect.stringMatching(/^rt1_/)})
  expect(call?.[1]).not.toHaveProperty('ready')
  await click('Run Review inputs v1')
  expect(button('Start once').disabled).toBe(true)
})
it('clears captured metadata immediately when the signed-in owner changes',async () => {
  await mount()
  await record()
  await act(async () => publishAuth(null))
  expect(sessionStorage.length).toBe(0)
  expect(container.textContent).not.toContain('Trim actions')
})

const mobile = {browser_session_ref:'10000000-0000-4000-8000-000000000002',
  participant_ref:'fixture-main',generation:1,expires_at:future}
function withPhone() {
  const original = rpc.getMockImplementation()!
  let current = mobile
  rpc.mockImplementation(async (name:string,fields: Record<string,unknown>) => {
    if (name === 'workflow_saved') return {data:[{plan:shell,enabled:false}]}
    if (name === 'workflow_phone_context') return {data:current}
    if (name === 'workflow_start_inputs') return {data:run}
    return original(name,fields)
  })
  return () => {current = {...current,generation:current.generation+1}}
}

it('requires a deliberate phone choice, clears old values and submits a typed snapshot only once',async () => {
  history.replaceState(null,'','/?flags=workflows,-workflowHosts')
  withPhone()
  await mount()
  await click('Run Original v1')
  await set('ready · boolean','true')
  expect(button('Start once').disabled).toBe(true)
  await set('Run on','phone')
  expect(button('Send to selected phone').disabled).toBe(true)
  await set('ready · boolean','true')
  await click('Cancel start')
  expect(rpc.mock.calls.some(([name]) => name === 'workflow_start_inputs')).toBe(false)
  await click('Run Original v1')
  await set('Run on','phone')
  expect(button('Send to selected phone').disabled).toBe(true)
  await set('ready · boolean','false')
  await click('Send to selected phone')
  expect(container.textContent).toContain('Select this run on the connected phone')
  const starts = rpc.mock.calls.filter(([name]) => name === 'workflow_start_inputs')
  expect(starts).toHaveLength(1)
  expect(starts[0][1]).toMatchObject({p_plan:'Original',p_revision:1,p_task:task,p_binding:mobile.browser_session_ref,
    p_participant:mobile.participant_ref,p_inputs:{ready:false},p_input_ref:expect.stringMatching(/^rt1_/)})
  expect(starts[0][1]).not.toHaveProperty('p_scheduled')
  expect(rpc.mock.calls.filter(([name]) => name === 'workflow_phone_context')).toHaveLength(3)
  expect(rpc.mock.calls.some(([name]) => ['workflow_host_status','workflow_start'].includes(name))).toBe(false)
  expect(JSON.stringify(localStorage)+JSON.stringify(sessionStorage)).not.toContain(mobile.browser_session_ref)
})

it('forgets arguments across destinations, and never falls back to a workspace when the phone changes',async () => {
  const movePhone = withPhone()
  await mount()
  await click('Run Original v1')
  await set('Run on','10000000-0000-4000-8000-000000000001')
  await set('ready · boolean','true')
  expect(button('Start once').disabled).toBe(false)
  await set('Run on','phone')
  expect(button('Send to selected phone').disabled).toBe(true)
  await set('ready · boolean','false')
  movePhone()
  await click('Send to selected phone')
  expect(container.textContent).toContain('Start unconfirmed')
  expect(rpc.mock.calls.some(([name]) => name.startsWith('workflow_start'))).toBe(false)
})
