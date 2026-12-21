import {webcrypto} from 'node:crypto'
import {act} from 'react'
import {createRoot,type Root} from 'react-dom/client'
import {MemoryRouter} from 'react-router'
import {afterEach,beforeEach,expect,it,vi} from 'vitest'
import {publishAuth} from '../../../src/data/authBoundary'
import {packageDigest,type WidgetPackage} from '../../../src/data/widgets/package'
import type {RunProjection,RunStore} from '../../../src/data/workflows/runModel'
import {GoalsPage} from '../../../src/features/habits/Goals'
import {GoalBook} from '../../../src/features/habits/store'
import type {GoalServices} from '../../../src/features/habits/projection'
import {newGoalRule} from '../../../src/features/habits/model'
import {goalSummary,ResultView,runSummary,summaryInputs} from '../../../src/features/widgets/ResultView'
import {RunPage} from '../../../src/features/workflows/RunPage'
import {blankPlan} from '../../../src/features/workflows/outline'
import type {GoalResult} from '../../../src/habits/evaluate'
import {period} from '../../../src/habits/rules'
import {evaluateRequest} from '../../../src/widgets/calculation/evaluate'
import type {CalculationRequest} from '../../../src/widgets/calculation'

const rpc = vi.hoisted(()=>vi.fn())
vi.mock('../../../src/data/mode',()=>({getMode:()=> 'live'}))
vi.mock('../../../src/data/money/session',()=>({getMoneyOwnerSession:async()=>({
  owner:'fixture-owner',sessionId:'test-session',client:{rpc},assertCurrent:vi.fn(),
})}))
const sent: string[] = []
class TestWorker {
  onmessage?: (event:{data:unknown})=>void
  constructor() { queueMicrotask(()=>this.onmessage?.({data:'ready'})) }
  postMessage(request:CalculationRequest) { sent.push(request.bindings); this.onmessage?.({data:evaluateRequest(request)}) }
  terminate() {}
}
const run:RunProjection = {
  run_id:'30000000-0000-4000-8000-000000000001',plan_id:'Original',revision:1,generation:2,epoch:1,
  version:2,state:'waiting',node_id:'start',loop_path:[],deadline:'2099-01-01T00:00:00Z',next_wake:null,
  stale:false,owner_paused:false,can_resume:false,
  events:[{version:2,at:'2026-12-01T12:00:00Z',state:'waiting',node_id:'start'}],
  effects:[{node_id:'first',operation:'read',state:'received',result_ref:'private-receipt'},
    {node_id:'second',operation:'read',state:'queued',result_ref:null}],
}
const rule = newGoalRule('fixture-goal','UTC')
const goal:GoalResult = {id:rule.id,version:1,closed:true,period:period(rule,'2026-12-19'),status:'met',versions:{private:'hidden-version'}}
const flags = '/?flags=habitGoals,workflows,customViews,-workflowHosts'
let root:Root, container:HTMLDivElement
const button = (name:string) => [...container.querySelectorAll('button')].find(b=>b.textContent===name)
const resultTable = () => container.querySelector('[aria-label="Result view"] table')
const waitFor = async (read:()=>void) => {
  const deadline = performance.now()+1000
  while (performance.now() < deadline) {
    await act(async()=>{await new Promise(r=>setTimeout(r,0))})
    try { read(); return } catch { /* The package digest can finish on another turn. */ }
  }
  read()
}
async function pin(placement:'goal'|'run',extra:Partial<WidgetPackage['inputs'][number]> = {}) {
  const slot = {placement,slot:placement === 'goal' ? goal.id : run.run_id}
  const type = {shape:'scalar',unit:placement === 'goal' ? 'boolean' : 'count',nullable:false} as const
  const field = placement === 'goal' ? 'met' : 'outputs'
  const artifact: WidgetPackage = {
    id:'summary',revision:1,host_version:1,
    manifest:{title:'Approved summary',purpose:'summary',history_days:1,placements:[slot]},
    inputs:[{alias:'value',source:placement === 'goal' ? 'goal.summary' : 'run.summary',field,...type,...extra}],
    calculation:JSON.stringify({version:1,inputs:{value:type},expression:{op:'read',name:'value'}}),
    layout:JSON.stringify({version:1,root:{kind:'table'}}),
    fixtures:[{sample:'zero',expect:placement === 'goal' ? false : 0}],
    output:{field:'total',...type},
  }
  const source = JSON.stringify(artifact), digest = await packageDigest(source)
  const expires_ms = Date.now()+600000
  let removed = false
  rpc.mockImplementation(async(name:string) => {
    if (name === 'widget_versions') return {data:removed ? [] : [
      {source,digest,passed:1,slots:[{...slot,current:digest,expires_ms,revoked:false,denied:false}]},
    ]}
    if (name === 'widget_current') return {data:{source,revision:1,digest,expires_ms,enabled:true}}
    if (name === 'widget_decide') { removed = true; return {data:true} }
    throw Error('Unexpected request')
  })
  return artifact
}
beforeEach(()=>{
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true)
  vi.stubGlobal('Worker',TestWorker)
  vi.stubGlobal('crypto',webcrypto)
  vi.spyOn(document,'visibilityState','get').mockReturnValue('visible')
  vi.spyOn(document,'hidden','get').mockReturnValue(false)
  publishAuth({id:'fixture-owner'})
  history.replaceState(null,'',flags)
  root=createRoot(container=document.createElement('div'))
  document.body.append(container)
  localStorage.clear()
  sent.length=0
  rpc.mockReset()
})
afterEach(async()=>{
  await act(async()=>root.unmount())
  container.remove()
  localStorage.clear()
  publishAuth(null)
  history.replaceState(null,'','/')
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('mounts the exact approved run slot and preserves Stop, timeline and default outputs after removal',async()=>{
  await pin('run')
  const store:RunStore = {
    runs:vi.fn(async()=>[run]),read:vi.fn(async()=>({plan:blankPlan('Original'),enabled:false})),
    stop:vi.fn(),setPaused:vi.fn(),list:vi.fn(),
  }
  await act(async()=>root.render(<MemoryRouter>
    <RunPage target={{task:'fixture-task',run:run.run_id}} store={store}/>
  </MemoryRouter>))
  await waitFor(()=>expect(resultTable()?.textContent).toContain('1 count'))
  expect(sent.map(value=>JSON.parse(value))).toEqual([{value:{unit:'count',value:1}}])
  expect(container.querySelector('[aria-label="Result view"]')?.textContent).not.toContain('private-receipt')
  expect(button('Stop')).toBeDefined()
  await act(async()=>button('Remove view')!.click())
  await waitFor(()=>expect(resultTable()).toBeNull())
  expect(rpc).toHaveBeenCalledWith('widget_decide',expect.objectContaining({p_action:'revoke',p_slot:run.run_id}))
  expect(container.textContent).toContain('private-receipt')
  expect(container.textContent).toContain('Activity')
  expect(button('Stop')).toBeDefined()
  expect(button('Pause')).toBeDefined()
  expect(store.stop).not.toHaveBeenCalled()
  expect(store.setPaused).not.toHaveBeenCalled()
})

it('exposes a closed goal only as a boolean and conceals a removed, private or open result',async()=>{
  const artifact=await pin('goal')
  const host = async (result:GoalResult) => act(async()=>root.render(
    <section><h3>Evidence</h3><ResultView summary={goalSummary(result)}/></section>))
  await host(goal)
  await waitFor(()=>expect(resultTable()?.textContent).toContain('Yes'))
  expect(sent.map(value=>JSON.parse(value))).toEqual([{value:{unit:'boolean',value:true}}])
  expect(container.textContent).not.toContain('hidden-version')
  expect(summaryInputs(goalSummary(goal)!,[{...artifact.inputs[0],field:'private'}])).toBeNull()
  expect(summaryInputs(runSummary(run)!,artifact.inputs)).toBeNull()
  await act(async()=>button('Remove view')!.click())
  expect(container.textContent).toContain('Evidence')
  expect(resultTable()).toBeNull()
  expect(goal.status).toBe('met')
  for (const hidden of [{...goal,status:'hidden' as const},{...goal,closed:false},{...goal,status:'unknown' as const}]) {
    await host(hidden)
    expect(container.querySelector('[aria-label="Optional result views"]')).toBeNull()
  }
})

it('keeps the host independent from the other feature flags and withholds stale or foreign projections',async()=>{
  expect(runSummary({...run,stale:true})).toBeNull()
  await pin('run',{field:'other'})
  history.replaceState(null,'',flags+',-habitGoals')
  await act(async()=>root.render(<ResultView summary={runSummary(run)}/>))
  expect(button('Change view')).toBeDefined()
  expect(rpc).toHaveBeenCalledOnce()
  expect(sent).toEqual([])
  for (const off of ['customViews','workflows']) {
    history.replaceState(null,'',flags+',-'+off)
    await act(async()=>root.render(<ResultView summary={runSummary(run)}/>))
    expect(container.textContent).toBe('')
  }
  history.replaceState(null,'',flags+',-habitGoals')
  await act(async()=>root.render(<ResultView summary={goalSummary(goal)}/>))
  expect(container.textContent).toBe('')
  expect(sent).toEqual([])
})

it('keeps the Progress evidence, revisions and correction controls after removing an attached goal widget',async()=>{
  await pin('goal')
  const record = {...rule,version:1,effectiveOn:'2020-01-01'}
  const book = new GoalBook({owner:'fixture-owner',current:()=>true,list:async()=>[record],append:vi.fn()},localStorage)
  await book.list()
  book.preferences(rule.id,{name:'Test habit',today:false,archived:false})
  const services:GoalServices = {
    approve:async(scope,expiresAt)=>({approved:true as const,access:{scope,expiresAt,remove:async()=>true,
      read:async()=>({coverage:'complete' as const,unit:'count' as const,value:1,version:'fixture_1',as_of:Date.now()})}}),
    checkin:vi.fn(),
  }
  await act(async()=>root.render(<MemoryRouter><GoalsPage book={book} services={services}/></MemoryRouter>))
  await act(async()=>container.querySelector<HTMLButtonElement>('.habit-list button')!.click())
  await act(async()=>button('Previous period')!.click())
  expect(resultTable()).toBeNull()
  await act(async()=>button('Allow Manual check-in for this period')!.click())
  await waitFor(()=>expect(resultTable()?.textContent).toContain('Yes'))
  expect(container.textContent).toContain('source version fixture_1')
  await act(async()=>button('Remove view')!.click())
  expect(resultTable()).toBeNull()
  expect(button('Record check-in 1')).toBeDefined()
  expect(container.textContent).toContain('source version fixture_1')
  expect((await book.list()).items[0].revisions).toEqual([record])
  expect(services.checkin).not.toHaveBeenCalled()
})

async function openGoalWithExistingView() {
  await pin('goal')
  const record = {...rule,version:1,effectiveOn:'2020-01-01'}
  const book = new GoalBook({owner:'fixture-owner',current:()=>true,list:async()=>[record],append:vi.fn()},localStorage)
  await book.list()
  book.preferences(rule.id,{name:'Current period',today:true,archived:false})
  const read = vi.fn(async()=>({coverage:'complete' as const,unit:'count' as const,value:1,version:'current',as_of:Date.now()}))
  const remove = vi.fn(async()=>true)
  const services: GoalServices = {
    approve:async(scope,expiresAt)=>({approved:true,access:{scope,expiresAt,read,remove}}),
    checkin:vi.fn(),
  }
  await act(async()=>root.render(<MemoryRouter><GoalsPage book={book} services={services}/></MemoryRouter>))
  await act(async()=>container.querySelector<HTMLButtonElement>('.habit-list button')!.click())
  return {book,read,remove,services}
}

it('lets a readable open goal review proposals without projecting an outcome and closes them on source removal',async()=>{
  const {read,remove} = await openGoalWithExistingView()
  expect(button('Change view')).toBeUndefined()
  expect(read).not.toHaveBeenCalled()
  await act(async()=>button('Allow Manual check-in for this period')!.click())
  expect(read).toHaveBeenCalled()
  expect(container.textContent).toContain('source version current')
  expect(resultTable()).toBeNull()
  expect(rpc).not.toHaveBeenCalled()
  await act(async()=>button('Change view')!.click())
  await waitFor(()=>expect(button('Revoke v1')).toBeDefined())
  expect(rpc.mock.calls.map(row=>row[0])).toEqual(['widget_versions'])
  expect(sent).toEqual([])
  await act(async()=>button('Remove Manual check-in access')!.click())
  expect(remove).toHaveBeenCalledOnce()
  expect(button('Revoke v1')).toBeUndefined()
  expect(button('Change view')).toBeUndefined()
  expect(container.textContent).not.toContain('source version current')
  expect(resultTable()).toBeNull()
})

it('retains revoke-only access to a goal pin when views are off without reading the goal or editing Today',async()=>{
  history.replaceState(null,'',flags+',-customViews')
  const {book,read,remove,services} = await openGoalWithExistingView()
  const before = await book.list()
  expect(rpc).not.toHaveBeenCalled()
  expect(button('Change view')).toBeUndefined()
  await act(async()=>button('Manage existing views')!.click())
  await waitFor(()=>expect(button('Revoke v1')).toBeDefined())
  expect(button('Test and review v1')).toBeUndefined()
  expect(button('Roll back to v1')).toBeUndefined()
  await act(async()=>button('Revoke v1')!.click())
  await waitFor(()=>expect(button('Revoke v1')).toBeUndefined())
  expect(rpc).toHaveBeenCalledWith('widget_decide',expect.objectContaining({
    p_action:'revoke',p_placement:'goal',p_slot:goal.id,
  }))
  expect(rpc.mock.calls.filter(row=>row[0]==='widget_decide')).toHaveLength(1)
  expect(sent).toEqual([])
  expect(read).not.toHaveBeenCalled()
  expect(remove).not.toHaveBeenCalled()
  expect(services.checkin).not.toHaveBeenCalled()
  expect(await book.list()).toEqual(before)
})

it('retires a displayed run pin on flag withdrawal and preserves Stop, pause and the activity log during revocation',async()=>{
  await pin('run')
  const store:RunStore = {runs:vi.fn(async()=>[run]),read:vi.fn(async()=>({plan:blankPlan('Original'),enabled:false})),
    stop:vi.fn(),setPaused:vi.fn(),list:vi.fn()}
  await act(async()=>root.render(<MemoryRouter>
    <RunPage target={{task:'fixture-task',run:run.run_id}} store={store}/>
  </MemoryRouter>))
  await waitFor(()=>expect(resultTable()?.textContent).toContain('1 count'))
  await act(async()=>{
    history.replaceState(null,'',flags+',-customViews')
    window.dispatchEvent(new Event('lemma:beta-testing-changed'))
  })
  const previouslySent = sent.length
  expect(resultTable()).toBeNull()
  expect(button('Change view')).toBeUndefined()
  rpc.mockClear()
  await act(async()=>button('Manage existing views')!.click())
  await waitFor(()=>expect(button('Revoke v1')).toBeDefined())
  await act(async()=>button('Revoke v1')!.click())
  await waitFor(()=>expect(button('Revoke v1')).toBeUndefined())
  expect(rpc).toHaveBeenCalledWith('widget_decide',expect.objectContaining({
    p_action:'revoke',p_placement:'run',p_slot:run.run_id,
  }))
  expect(rpc.mock.calls.some(row=>row[0]==='widget_current')).toBe(false)
  expect(sent).toHaveLength(previouslySent)
  expect(button('Stop')).toBeDefined()
  expect(button('Pause')).toBeDefined()
  expect(container.textContent).toContain('Activity')
  expect(container.textContent).toContain('private-receipt')
  expect(store.stop).not.toHaveBeenCalled()
  expect(store.setPaused).not.toHaveBeenCalled()
})

it('keeps the standard output and resolves the loading state if the pin is withdrawn before calculation',async()=>{
  await pin('run')
  const respond = rpc.getMockImplementation()!
  let checks = 0
  rpc.mockImplementation(async(name:string)=>{
    if (name === 'widget_current' && ++checks === 2) return {data:null}
    return respond(name)
  })
  const store:RunStore = {runs:vi.fn(async()=>[run]),read:vi.fn(async()=>({plan:blankPlan('Original'),enabled:false})),
    stop:vi.fn(),setPaused:vi.fn(),list:vi.fn()}
  await act(async()=>root.render(<MemoryRouter>
    <RunPage target={{task:'fixture-task',run:run.run_id}} store={store}/>
  </MemoryRouter>))
  await waitFor(()=>expect(container.textContent).toContain('Custom view unavailable. The standard result remains above.'))
  expect(checks).toBe(2)
  expect(resultTable()).toBeNull()
  expect(container.textContent).not.toContain('Checking approved view')
  expect(sent).toEqual([])
  expect(container.textContent).toContain('private-receipt')
  expect(button('Stop')).toBeDefined()
  expect(button('Pause')).toBeDefined()
  expect(rpc.mock.calls.some(row=>row[0]==='widget_decide')).toBe(false)
})

it('withdraws a view at the run deadline before another poll, even when the package lasts longer',async()=>{
  vi.useFakeTimers({toFake:['Date','setTimeout','clearTimeout']})
  try {
    await pin('run')
    const cutoff = Date.now()+60_000
    const summary = runSummary({...run,deadline:new Date(cutoff).toISOString()})
    await act(async()=>root.render(<section>
      <h3>Activity</h3><button type="button">Stop</button><ResultView summary={summary}/>
    </section>))
    // Complete the asynchronous package checks inside React's update boundary.
    const waitingUntil = performance.now()+1000
    while (!resultTable() && performance.now()<waitingUntil) {
      await act(async()=>{await vi.advanceTimersByTimeAsync(1)})
    }
    expect(resultTable()?.textContent).toContain('1 count')
    await act(async()=>{await vi.advanceTimersByTimeAsync(cutoff-Date.now()-1)})
    expect(resultTable()?.textContent).toContain('1 count')
    await act(async()=>{await vi.advanceTimersByTimeAsync(1)})
    expect(resultTable()).toBeNull()
    expect(button('Change view')).toBeUndefined()
    expect(container.textContent).toContain('Activity')
    expect(button('Stop')).toBeDefined()
    expect(rpc.mock.calls.some(row=>row[0]==='widget_decide')).toBe(false)
  } finally { vi.useRealTimers() }
})
