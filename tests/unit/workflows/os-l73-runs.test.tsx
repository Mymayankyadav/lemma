import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {MemoryRouter} from 'react-router'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import type {PlanRevision} from '../../../src/contracts'
import type {ApprovalInboxRow} from '../../../src/data/approval-inbox'
import * as mode from '../../../src/data/mode'
import * as sessions from '../../../src/data/money/session'
import {propose} from '../../../src/features/workflows/proposal'
import * as inputApi from '../../../src/data/workflows/fileInputs'
import {receiptKey} from '../../../src/data/workflows/driveRun'
import {platformPort} from '../../../src/platform/port'
import {publishAuth} from '../../../src/data/authBoundary'
import {openDecision, type Phone} from '../../../src/data/workflows/decision'
import {
  destination, matchDecision, runPath, type Destination, type RunProjection, type RunStore,
} from '../../../src/data/workflows/runModel'
import {RunList, RunPage} from '../../../src/features/workflows/RunPage'
import {blankPlan, newStep, port, replaceRows, resource} from '../../../src/features/workflows/outline'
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

describe('OS-L91 · return to the authoritative run',()=>{
  beforeEach(()=>history.replaceState(null,'','/?flags=workflows,driveTasks,actionBar,universalSearch'))
  it('preserves one status and Stop on a pending phone, a paused tab and a finished run',async()=>{
    live={...initial,state:'pending'}
    await mount()
    expect(container.textContent).toContain('Waiting for your phone')
    expect(button('Stop')?.disabled).toBe(false)
    live={...paused,can_resume:false}
    await click('Refresh')
    expect(container.textContent).toContain('Paused — open Drive to continue')
    expect(button('Resume')).toBeUndefined()
    live={...initial,state:'done'}
    await click('Refresh')
    expect(container.textContent).toContain('Finished')
    expect(container.textContent).toContain('Run finished. Confirmed outputs · 1')
    expect(button('Stop')?.disabled).toBe(true)
    expect(button('Done')).toBeDefined()
    expect(container.querySelectorAll('.v7-badge')).toHaveLength(1)
  })
  it('resolves the same uncertain checkout after restart without replay controls',async()=>{
    live=uncertain
    await mount()
    await mount(target,'restored')
    expect(container.textContent).toContain('Checking what happened…')
    expect(container.textContent).toContain('Needs review')
    expect(button('Resume')).toBeUndefined()
    expect(button('Start one run')).toBeUndefined()
    expect(button('Stop')).toBeDefined()
    expect(store.runs).toHaveBeenLastCalledWith(target.run)
    expect(store.setPaused).not.toHaveBeenCalled()
    expect(phone.open).not.toHaveBeenCalled()
  })
})

describe('OS-L91 · A48 Drive handoff',()=>{
  beforeEach(()=>history.replaceState(null,'','/?flags=workflows,driveTasks,actionBar,universalSearch'))
  function native() {
    const state={browserDrive:true,ok:true,enabled:true,available:true}
    const phoneContext={generation:4,expires_at:future,participant_ref:'test-main',
      browser_session_ref:'aabbccdd-0000-4000-8000-000000000002'}
    const capabilities=()=>({bridgeVersion:4,ok:true,enabled:state.enabled,
      capabilities:{browserDrive:{available:state.available}}})
    const send=vi.fn(async(_plugin:string,method:string,_payload:unknown)=>
      method==='lifeCapabilities'?capabilities():{ok:state.ok})
    vi.spyOn(platformPort.life,'supports').mockImplementation(method=>method==='lifeCapabilities' ||
      (String(method)==='browserDrive' && state.browserDrive))
    vi.stubGlobal('Capacitor',{nativePromise:send})
    localStorage.setItem(receiptKey('fixture-owner'),JSON.stringify(target))
    const context=vi.fn(async()=>({...phoneContext}))
    Object.assign(store,{phoneContext:context})
    return {state,phoneContext,send,context,opens:()=>send.mock.calls.filter(c=>c[1]==='browserDrive')}
  }
  it('sends exactly one canonical pair on the deliberate tap and preserves the page and Stop',async()=>{
    const n=native()
    await mount()
    expect(n.opens()).toEqual([])
    const buttonDrive=button('Open Drive')
    expect(buttonDrive).toBeDefined()
    await act(async()=>{buttonDrive!.click();buttonDrive!.click()})
    expect(n.opens()).toEqual([['LemmaLife','browserDrive',{task,run:runId}]])
    expect(n.context.mock.calls.length).toBeGreaterThanOrEqual(2)
    expect(store.setPaused).not.toHaveBeenCalled()
    expect(phone.open).not.toHaveBeenCalled()
    expect(button('Stop')).toBeDefined()
    await mount(target,'restored')
    expect(n.opens()).toHaveLength(1)
  })
  it.each(['header','disabled','receiver','other','uppercase','old','uncertain','flag'])(
    'keeps the web page when the %s check fails',async cause=>{
      const n=native()
      const dest={...target}
      if(cause==='header') n.state.browserDrive=false
      if(cause==='disabled') n.state.enabled=false
      if(cause==='receiver') n.state.available=false
      if(cause==='other') localStorage.clear()
      if(cause==='uppercase') {
        dest.run=runId.toUpperCase()
        live={...initial,run_id:dest.run}
        localStorage.setItem(receiptKey('fixture-owner'),JSON.stringify(dest))
      }
      if(cause==='old') n.phoneContext.generation++
      if(cause==='uncertain') live=uncertain
      if(cause==='flag') history.replaceState(null,'','/?flags=workflows,driveTasks,-actionBar,universalSearch')
      await mount(dest)
      expect(button('Open Drive')).toBeUndefined()
      expect(button('Stop')).toBeDefined()
      expect(n.opens()).toEqual([])
    })
  it.each(['version','tab','decision','capability','owner','stop'])('rechecks %s before dispatch',async cause=>{
    const n=native()
    live=decision
    await mount(requested)
    if(cause==='version') live={...live,version:live.version+1}
    if(cause==='tab') n.phoneContext.browser_session_ref='aabbccdd-0000-4000-8000-000000000003'
    if(cause==='decision') live={...live,decision:{...request,digest:'e'.repeat(64)}}
    if(cause==='capability') n.state.available=false
    if(cause==='owner') n.context.mockImplementationOnce(async()=>{
      publishAuth({id:'another-owner'})
      return {...n.phoneContext}
    })
    if(cause==='stop') await act(async()=>{button('Open Drive')!.click();button('Stop')!.click()})
    else await click('Open Drive')
    expect(n.opens()).toEqual([])
    expect(phone.open).not.toHaveBeenCalled()
    if(cause==='stop') expect(store.stop).toHaveBeenCalledOnce()
  })
  it('stays on the run after a native refusal without another attempt',async()=>{
    const n=native()
    n.state.ok=false
    await mount()
    await click('Open Drive')
    expect(n.opens()).toHaveLength(1)
    expect(container.textContent).toContain('Drive unavailable')
    expect(button('Stop')).toBeDefined()
  })
})

describe('OS-F16 · one reviewed run through a denied decision',()=>{
  it('refreshes a stale version before resume and never repeats a declined operation',async()=>{
    history.replaceState(null,'','/?flags=workflows,driveTasks,actionBar,universalSearch')
    await mount()
    await click('Pause')
    live={...live,version:live.version+1}
    await click('Resume')
    expect(store.setPaused).toHaveBeenCalledExactlyOnceWith(runId,2,7,true)
    expect(container.textContent).toContain('The run changed')
    await click('Resume')
    expect(store.setPaused).toHaveBeenLastCalledWith(runId,2,9,false)
    live={...decision,version:11}
    await click('Refresh')
    await click('Open Drive on phone')
    expect(phone.open).toHaveBeenCalledOnce()
    // The native owner declined the request. Core sees only the server's
    // cancelled approval and the absence of any write or output.
    live={...paused,version:12,owner_paused:false,can_resume:false,decision:null,
      effects:[{node_id:'review',operation:'approval',state:'cancelled',result_ref:null}]}
    await mount(target,'restored-after-denial')
    expect(container.textContent).toMatch(/approval · cancelled/)
    for(const name of ['Resume','Open Drive on phone','Approve','Start one run','Checkout'])
      expect(button(name)).toBeUndefined()
    await click('Stop')
    expect(store.stop).toHaveBeenCalledExactlyOnceWith(runId)
    expect(store.setPaused).toHaveBeenCalledTimes(2)
    expect(phone.open).toHaveBeenCalledOnce()
    expect(container.textContent).toContain('Stopped')
    expect(live.effects.some(effect=>effect.operation==='write')).toBe(false)
  })
})

describe('OS-L91 · required file checks before Resume',()=>{
  const withFile=(kind:'document'|'capture'):PlanRevision=>({...plan,
    input_schema:[port('source',kind)],resources:[{...resource('article','file'),ports:[port('input',kind)]}]})
  it.each(['document','capture'] as const)('keeps the original %s run paused with Stop after a reload',async kind=>{
    history.replaceState(null,'','/?flags=workflows,driveTasks,actionBar,universalSearch,fileIntake')
    live=paused
    vi.mocked(store.read).mockResolvedValue({plan:withFile(kind),enabled:false})
    await mount()
    await mount(target,'restored-with-input')
    expect(container.textContent).toContain('The required file could not be verified')
    expect(button('Open Drive')).toBeUndefined()
    expect(button('Resume')?.disabled).toBe(true)
    expect(store.setPaused).not.toHaveBeenCalled()
    await click('Stop')
    expect(store.stop).toHaveBeenCalledExactlyOnceWith(runId)
  })
  it('keeps the original owner control for a validated OS-L74 write without a file input',async()=>{
    const write=propose([{kind:'write',step:1,value_type:'document',unit:'none',
      delay:0,version:1,uncertain:false}],[true],undefined,plan.plan_id)
    live={...paused,node_id:'action1_stage'}
    vi.mocked(store.read).mockResolvedValue({plan:write.plan,enabled:false})
    await mount()
    await click('Resume')
    expect(store.setPaused).toHaveBeenCalledExactlyOnceWith(runId,2,7,false)
  })
  it.each(['unknown type','unsupported unit','undeclared multiplicity'])('blocks %s without ordinary Resume',async cause=>{
    live=paused
    const field=port('source','document')
    const extra=cause==='unknown type'?{value_type:'future'}:cause==='unsupported unit'?{unit:'count'}:{list:true}
    const invalid={...plan,input_schema:[{...field,...extra}]} as PlanRevision
    vi.mocked(store.read).mockResolvedValue({plan:invalid,enabled:false})
    await mount()
    expect(button('Resume')?.disabled).toBe(true)
    expect(button('Stop')).toBeDefined()
    expect(store.setPaused).not.toHaveBeenCalled()
  })
  it.each(['ready','replaced','lost'])('uses the OS-L96 store for a %s response',async cause=>{
    history.replaceState(null,'','/?flags=workflows,driveTasks,actionBar,universalSearch,fileIntake')
    live=paused
    vi.mocked(store.read).mockResolvedValue({plan:withFile('document'),enabled:false})
    const row={id:crypto.randomUUID(),task,alias:'article',port:'source',reader:'test-main',
      version:'opaque-version-1',number:1,expires:future,state:'Ready',name:'Private fixture'}
    const rpc=vi.fn(async(name:string,fields:unknown)=>{
      expect(fields).toEqual({p_task:task,p_run:runId,p_plan:plan.plan_id,p_revision:1,
        p_generation:4,p_epoch:2,p_version:7})
      if(name==='workflow_input_bound') return {data:{ready:true,rows:[{...row}]}}
      if(name!=='workflow_input_resume') throw Error('Unexpected operation')
      live={...paused,state:'waiting',owner_paused:false,can_resume:false,version:8}
      if(cause==='lost') throw Error('No response')
      return {data:true}
    })
    const controlReceipt=vi.fn(async()=>({run_id:runId,generation:4,epoch:2,from_version:7,version:8,
      checkpoint:{state:'waiting',node_id:paused.node_id,loop_path:[],steps:2,value_ref:'private-value'},
      controls:[{kind:'owner_resume',epoch:2,version:8}]}))
    Object.assign(store,{controlReceipt})
    vi.spyOn(mode,'getMode').mockReturnValue('live')
    vi.spyOn(sessions,'getMoneyOwnerSession').mockResolvedValue({
      owner:'fixture-owner',sessionId:'session',assertCurrent:vi.fn(),client:{rpc}
    } as unknown as Awaited<ReturnType<typeof sessions.getMoneyOwnerSession>>)
    await mount()
    expect(button('Resume')?.disabled).toBe(false)
    if(cause==='replaced') row.state='Replaced — review again'
    await click('Resume')
    const calls=rpc.mock.calls.map(([name])=>name)
    expect(calls.slice(0,2)).toEqual(['workflow_input_bound','workflow_input_bound'])
    expect(calls.filter(name=>name==='workflow_input_resume')).toHaveLength(cause==='replaced'?0:1)
    expect(controlReceipt).toHaveBeenCalledTimes(cause==='lost'?1:0)
    expect(store.setPaused).not.toHaveBeenCalled()
    expect(container.innerHTML).not.toMatch(/Private fixture|opaque-version/)
    if(cause==='replaced') {
      expect(button('Resume')?.disabled).toBe(true)
      expect(container.textContent).toContain('review and approve the new file version in a new run')
      expect(button('Stop')).toBeDefined()
    } else {
      expect(live.version).toBe(8)
      expect(container.textContent).not.toContain('Checking what happened')
    }
  })
  it('refuses a now unavailable pinned plan, even with the action bar disabled',async()=>{
    live=paused
    vi.mocked(store.read).mockResolvedValue(null)
    await mount()
    expect(button('Resume')?.disabled).toBe(true)
    expect(button('Stop')).toBeDefined()
    expect(store.setPaused).not.toHaveBeenCalled()
  })
  it('rechecks the original revision immediately before resume without unpausing to test a file',async()=>{
    live=paused
    await mount()
    vi.mocked(store.read).mockResolvedValue({plan:withFile('document'),enabled:false})
    await click('Resume')
    expect(store.setPaused).not.toHaveBeenCalled()
    expect(button('Resume')?.disabled).toBe(true)
    expect(button('Stop')).toBeDefined()
  })
})

describe('OS-L91 · exact bound inputs and lost Resume responses',()=>{
  function setup() {
    history.replaceState(null,'','/?flags=workflows,driveTasks,actionBar,universalSearch,fileIntake')
    live=paused
    const pinned={...plan,input_schema:[port('source','document')],
      resources:[{...resource('article','file'),ports:[port('input','document')]}]}
    vi.mocked(store.read).mockResolvedValue({plan:pinned,enabled:false})
    const row={id:crypto.randomUUID(),task,alias:'article',port:'source',reader:'test-main',
      version:'opaque-version-1',number:1,expires:future,state:'Ready',name:'Private fixture'}
    const result={ready:true,rows:[row]}
    const bound=vi.fn(async()=>structuredClone(result))
    const resumeBound=vi.fn(async()=>{
      live={...live,state:'waiting',owner_paused:false,can_resume:false,version:8}
    })
    const service=inputApi.fileInputStore(task)
    vi.spyOn(inputApi,'fileInputStore').mockReturnValue({...service,bound,resumeBound} as typeof service)
    const receipt={run_id:runId,generation:4,epoch:2,from_version:7,version:8,
      checkpoint:{state:'waiting',node_id:paused.node_id,loop_path:[],steps:2,value_ref:'private-value'},
      controls:[{kind:'owner_resume',epoch:2,version:8}]}
    const controlReceipt=vi.fn(async()=>receipt)
    Object.assign(store,{controlReceipt})
    return {result,row,bound,resumeBound,receipt,controlReceipt}
  }
  it('reopens the same run, uses metadata only and sends one exact transition for two taps',async()=>{
    const f=setup()
    await mount()
    await mount(target,'restored')
    expect(f.resumeBound).not.toHaveBeenCalled()
    expect(f.controlReceipt).not.toHaveBeenCalled()
    expect(container.innerHTML).not.toMatch(/Private fixture|opaque-version/)
    expect(container.textContent).toContain('Required inputs verified · source')
    const resume=button('Resume')!
    expect(resume.disabled).toBe(false)
    await act(async()=>{resume.click();resume.click()})
    expect(f.bound).toHaveBeenCalledTimes(3)
    expect(f.resumeBound).toHaveBeenCalledExactlyOnceWith({run_id:runId,plan_id:plan.plan_id,revision:1,generation:4,epoch:2,version:7})
    expect(store.setPaused).not.toHaveBeenCalled()
    expect(button('Stop')).toBeDefined()
    expect(button('Resume')).toBeUndefined()
  })
  it.each(['empty','duplicate','alias','reader','expired','task','denied','flag'])(
    'refuses incomplete metadata before an explicit Resume · %s',async cause=>{
      const f=setup()
      if(cause==='empty') f.result.rows=[]
      if(cause==='duplicate') f.result.rows.push({...f.row})
      if(cause==='alias') f.row.alias='another'
      if(cause==='reader') f.row.reader=''
      if(cause==='expired') f.row.expires='2000-01-01T00:00:00Z'
      if(cause==='task') f.row.task='other-task'
      if(cause==='denied') f.result.ready=false
      if(cause==='flag') history.replaceState(null,'','/?flags=driveTasks,workflows,-fileIntake')
      await mount()
      expect(button('Resume')?.disabled).toBe(true)
      expect(button('Stop')).toBeDefined()
      expect(f.resumeBound).not.toHaveBeenCalled()
      expect(store.setPaused).not.toHaveBeenCalled()
    })
  it.each(['version','reader','generation','loop','owner','stop'])('rejects a changed %s during review',async cause=>{
    const f=setup()
    await mount()
    if(cause==='version') f.row.version='opaque-version-2'
    if(cause==='reader') f.row.reader='other-reader'
    if(cause==='generation') live={...paused,generation:9}
    if(cause==='loop') live={...paused,loop_path:[1]}
    if(cause==='owner') f.bound.mockImplementationOnce(async()=>{
      publishAuth({id:'other-owner'})
      return f.result
    })
    if(cause==='stop') await act(async()=>{button('Resume')!.click();button('Stop')!.click()})
    else await click('Resume')
    expect(f.resumeBound).not.toHaveBeenCalled()
    expect(store.setPaused).not.toHaveBeenCalled()
    if(cause==='stop') expect(store.stop).toHaveBeenCalledExactlyOnceWith(runId)
  })
  it('does not accept a malformed completion or issue a second transition',async()=>{
    const f=setup()
    f.resumeBound.mockImplementationOnce(async()=>({ok:false}) as unknown as void)
    f.controlReceipt.mockRejectedValueOnce(Error('No receipt'))
    await mount()
    await click('Resume')
    expect(button('Resume')?.disabled).toBe(true)
    expect(f.resumeBound).toHaveBeenCalledOnce()
    expect(store.setPaused).not.toHaveBeenCalled()
  })
  it.each(['match','epoch','intervening','worker','node','loop','null','none'])(
    'reconciles a lost response once without resending · %s',async cause=>{
      const f=setup()
      f.resumeBound.mockImplementationOnce(async()=>{
        if(cause!=='none') live={...live,state:'waiting',owner_paused:false,can_resume:false,version:cause==='worker'?9:8}
        throw Error('No reply')
      })
      if(cause==='epoch') f.receipt.epoch++
      if(cause==='intervening') f.receipt.controls.push({...f.receipt.controls[0]})
      if(cause==='node') f.receipt.checkpoint.node_id='different'
      if(cause==='loop') Object.assign(f.receipt.checkpoint,{loop_path:[1]})
      if(cause==='null') Object.assign(store,{controlReceipt:vi.fn(async()=>null)})
      await mount()
      await click('Resume')
      expect(f.resumeBound).toHaveBeenCalledOnce()
      expect(store.setPaused).not.toHaveBeenCalled()
      if(cause!=='null') expect(f.controlReceipt).toHaveBeenCalledExactlyOnceWith(runId,7)
      if(cause==='match') expect(container.textContent).not.toContain('Checking what happened')
      else expect(container.textContent).toContain('Checking what happened')
      if(cause==='none') expect(button('Resume')?.disabled).toBe(true)
      await click('Refresh')
      expect(f.resumeBound).toHaveBeenCalledOnce()
      expect(button('Stop')).toBeDefined()
    })
})
