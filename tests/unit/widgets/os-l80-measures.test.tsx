// @vitest-environment-options {"url":"https://localhost/lemma/"}
import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {webcrypto} from 'node:crypto'
import {beforeEach,afterEach,it,expect,vi} from 'vitest'
import {WidgetProposals} from '../../../src/features/widgets'
import {authGeneration,authOwner,publishAuth} from '../../../src/data/authBoundary'
import {publishDeviceSessionChange} from '../../../src/data/deviceSession'
import {addDays, studyDay} from '../../../src/lib/calendar'
import type {WidgetPackage,WidgetSlot} from '../../../src/data/widgets'
import {packageDigest} from '../../../src/data/widgets/package'
import {evaluateRequest} from '../../../src/widgets/calculation/evaluate'
import type {CalculationRequest} from '../../../src/widgets/calculation'

const transport=vi.hoisted(()=>({rpc:vi.fn(), key:vi.fn(), session:vi.fn()}))
vi.mock('../../../src/data/money/session',()=>({getMoneyOwnerSession:transport.session,moneySessionKey:transport.key}))
vi.mock('../../../src/data/mode',()=>({getMode:()=> 'live'}))
const calculated=vi.fn()
class CalculationWorker {
  onmessage?: (event:{data:unknown})=>void
  constructor() { queueMicrotask(()=>this.onmessage?.({data:'ready'})) }
  postMessage(request:CalculationRequest) {
    calculated(JSON.parse(request.bindings))
    this.onmessage?.({data:evaluateRequest(request)})
  }
  terminate() {}
}
const slot:WidgetSlot={placement:'goal',slot:'goal-1'}
const zone=Intl.DateTimeFormat().resolvedOptions().timeZone
const today=()=>studyDay(Date.now(),zone,0)
const sessionId='synthetic-session'
let root:Root,host:HTMLElement
const button=(label:string)=>[...host.querySelectorAll('button')].find(node=>node.textContent===label)
const table=()=>host.querySelector('table')?.textContent
const calls=(name:string)=>transport.rpc.mock.calls.filter(([method])=>method===name).map(call=>call[1])
const waitUntil=async(check:()=>boolean)=>{
  for (let i=0;i<80 && !check();i++) {
    await act(async()=>{await vi.dynamicImportSettled();await new Promise(r=>setTimeout(r,0))})
  }
  expect(check(),host.textContent || 'empty').toBe(true)
}
const click=async(label:string)=>{
  await waitUntil(()=>!!button(label))
  await act(async()=>button(label)!.click())
}
const waitText=(text:string)=>waitUntil(()=>host.textContent?.includes(text)===true)
const enable=(flags='customViews,habitGoals,workflows,money')=>history.replaceState(null,'','/lemma/?flags='+flags)
beforeEach(()=>{
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true)
  vi.stubGlobal('crypto',webcrypto)
  vi.stubGlobal('Worker',CalculationWorker)
  vi.spyOn(document,'visibilityState','get').mockReturnValue('visible')
  host=document.createElement('div')
  document.body.append(host)
  root=createRoot(host)
  publishAuth({id:'synthetic-owner'})
  enable()
  calculated.mockClear()
  transport.rpc.mockReset()
  transport.key.mockImplementation(()=>[authGeneration(),authOwner(),sessionId].join('/'))
  transport.session.mockImplementation(async()=>({owner:authOwner(),sessionId,assertCurrent:vi.fn(),client:{rpc:transport.rpc}}))
})
afterEach(async()=>{
  await act(async()=>root.unmount())
  host.remove()
  publishAuth(null)
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  enable('')
})

type Input=WidgetPackage['inputs'][number]
async function mount({target=slot,id='study.completed',unit='count',shape='scalar',days=3,tutor=false,
  response,eligible=()=>true}:{
  target?:WidgetSlot; id?:Input['source']; unit?:Input['unit']; shape?:Input['shape']; days?:number; tutor?:boolean
  response?:(name:string)=>unknown; eligible?:()=>boolean
}={}) {
  const type={unit,shape,nullable:false}
  const artifact:WidgetPackage={
    id:'practice',revision:1,host_version:1,
    manifest:{title:'Practice',purpose:'summary',history_days:days,placements:[target]},
    inputs:[{source:id,field:id==='device.location_match'?'observation':'total',alias:'entries',...type}],
    calculation:JSON.stringify({version:1,inputs:{entries:type},expression:{op:'read',name:'entries'}}),
    layout:JSON.stringify({version:1,root:{kind:'table'}}),
    fixtures:[{sample:'zero',expect:shape==='series'?[0,0,0]:unit==='boolean'?false:0}],
    output:{field:'result',...type},
  }
  const source=JSON.stringify(artifact)
  const digest=await packageDigest(source)
  const expires_ms=Date.now()+180_000
  const pin={source,digest,expires_ms,revision:1,enabled:true}
  const slots=[{...target,current:digest,expires_ms,revoked:false,denied:false}]
  let grants=0,reads=0
  transport.rpc.mockImplementation(async(name:string)=>{
    const override=response?.(name)
    if (override!==undefined) return {data:await override}
    if (name==='widget_versions') return {data:[{source,digest,passed:1,slots}]}
    if (name==='widget_current') return {data:pin}
    if (name==='habit_approve_measure') return {data:'permit-'+(++grants)}
    if (name==='habit_read_measure') return {data:{coverage:'complete',unit,value:83+(++reads),
      as_of:Date.now(),version:'v1',unprojected:'private-extra'}}
    if (name==='habit_remove_measure' || name==='widget_decide') return {data:true}
    throw Error('Unexpected method')
  })
  await act(async()=>root.render(<WidgetProposals {...target} canReview={eligible}
    allowTutorMeasures={tutor ? eligible : undefined}/>))
  await waitText('Revoke v1')
  return digest
}

it('reads a three-day aggregate only after explicit consent and passes just its value to the worker',async()=>{
  const digest=await mount()
  expect(transport.rpc).toHaveBeenCalledOnce()
  await click('Review measure access')
  await waitText('Allow these measures once')
  expect(transport.rpc).toHaveBeenCalledOnce()
  expect(host.textContent).toContain('one total for the period')
  await click('Allow these measures once')
  await waitUntil(()=>!!table())
  expect(table()).toContain('84')
  expect(host.textContent).not.toContain('private-extra')
  const scope={measure_id:'study.completed',unit:'count',placement:'goal',purpose:'widget',binding:digest,
    alias:'entries',window:'rolling',zone,start_on:addDays(today(),-2),end_on:addDays(today(),1)}
  expect(calls('habit_approve_measure')).toEqual([{p_scope:scope,p_expires_at:expect.any(String)}])
  expect(calls('habit_read_measure')).toEqual([{p_scope:scope,p_grant:'permit-1'}])
  expect(calculated.mock.calls).toEqual([[{entries:{unit:'count',value:84}}]])
  expect(calls('widget_current').every(row=>row.p_slot===slot.slot && row.p_digest===digest)).toBe(true)
  await click('Stop measure access')
  expect(table()).toBeUndefined()
  expect(calls('habit_remove_measure')).toEqual([{p_grant:'permit-1',p_erase:false}])
})
it('uses separate daily scopes for a series and removes each permit when the owner removes the view',async()=>{
  const digest=await mount({target:{placement:'run',slot:'run-2'},shape:'series'})
  await click('Review measure access')
  await waitText('3 daily totals')
  await click('Allow these measures once')
  await waitUntil(()=>!!table())
  expect(calculated.mock.calls).toEqual([[{entries:{unit:'count',value:[84,85,86]}}]])
  expect(calls('habit_read_measure').map(row=>row.p_scope)).toEqual([-2,-1,0].map(day=>({
    measure_id:'study.completed',unit:'count',placement:'run',purpose:'widget',binding:digest,
    alias:'entries',window:'day',zone,start_on:addDays(today(),day),end_on:addDays(today(),day+1),
  })))
  await click('Remove view')
  expect(table()).toBeUndefined()
  expect(calls('habit_remove_measure')).toHaveLength(3)
  expect(calls('widget_decide')).toEqual([expect.objectContaining({p_action:'revoke',p_slot:'run-2',p_digest:digest})])
  await waitText('Widget decision saved.')
})
it.each(['partial','denied','hidden','stale'])('never calculates for a %s reading',async coverage=>{
  await mount({response:name=>name==='habit_read_measure'?{coverage,value:99}:undefined})
  await click('Review measure access')
  await click('Allow these measures once')
  await waitText(coverage==='denied'?'Measure access denied.':coverage==='hidden'?'Values hidden.':'A complete reading is unavailable.')
  expect(calculated).not.toHaveBeenCalled()
  expect(calls('habit_remove_measure')).toHaveLength(1)
  expect(table()).toBeUndefined()
})
it('drops a changed pin before any source permit',async()=>{
  await mount({response:name=>name==='widget_current'?null:undefined})
  await click('Review measure access')
  await click('Allow these measures once')
  await waitText('A complete reading is unavailable.')
  expect(calls('habit_approve_measure')).toHaveLength(0)
  expect(calculated).not.toHaveBeenCalled()
})
it('clears the projection and releases its scope on a same-owner device-session notification',async()=>{
  await mount()
  await click('Review measure access')
  await click('Allow these measures once')
  await waitUntil(()=>!!table())
  await act(async()=>publishDeviceSessionChange())
  expect(table()).toBeUndefined()
  expect(calls('habit_remove_measure')).toEqual([{p_grant:'permit-1',p_erase:false}])
})
it('stops while a permit is pending and releases a late approval without using it',async()=>{
  let resolve!:(token:string)=>void
  const pending=new Promise<string>(accept=>{resolve=accept})
  await mount({response:name=>name==='habit_approve_measure'?pending:undefined})
  await click('Review measure access')
  await click('Allow these measures once')
  await waitUntil(()=>calls('habit_approve_measure').length===1)
  await click('Stop measure access')
  await act(async()=>resolve('late'))
  expect(calls('habit_read_measure')).toHaveLength(0)
  expect(calls('habit_remove_measure')).toEqual([{p_grant:'late',p_erase:false}])
})
it('refuses hidden Money and leaves the owner revoke action available',async()=>{
  await mount({id:'money.expense',unit:'minor_inr'})
  await click('Review measure access')
  await waitText('Values hidden.')
  expect(button('Allow these measures once')).toBeUndefined()
  expect(button('Revoke v1')).toBeDefined()
  expect(transport.rpc).toHaveBeenCalledOnce()
})
it('retains revoke with both flags off and does not request a source',async()=>{
  enable('-customViews,-habitGoals')
  await mount()
  expect(button('Review measure access')).toBeUndefined()
  await click('Revoke v1')
  await waitText('Widget decision saved.')
  expect(calls('widget_decide')[0].p_action).toBe('revoke')
  expect(calls('habit_approve_measure')).toHaveLength(0)
})
it.each(['goal','run'] as const)('never substitutes a %s grant for an unsupported native widget placement',async placement=>{
  await mount({target:{placement,slot:'target'},id:'site.visits'})
  await click('Review measure access')
  await waitText('unavailable for the selected placement')
  expect(button('Allow these measures once')).toBeUndefined()
  expect(transport.rpc).toHaveBeenCalledOnce()
})
it('does not offer a source card for Tutor without a separate host permission',async()=>{
  await mount({target:{placement:'tutor',slot:'checkpoint'},id:'site.visits'})
  expect(button('Review measure access')).toBeUndefined()
  expect(transport.rpc).toHaveBeenCalledOnce()
})
it('requires explicit Share in an opt-in host and projects a single native site total locally',async()=>{
  const native=vi.fn(async(_plugin:string,_method:string,args:Record<string,unknown>)=>{
    const reply={owner:authOwner(),sessionId,protocol_version:1,ok:true}
    if (args.action==='availability') return {...reply,measures:['site.visits']}
    if (args.action==='approve') return {...reply,grant:'native-permit'}
    if (args.action==='read') return {...reply,reading:{coverage:'complete',unit:'count',value:42,
      as_of:Date.now(),version:'native',privateField:'local-extra'}}
    return {...reply,removed:true}
  })
  vi.stubGlobal('Capacitor',{isNativePlatform:()=>true,getPlatform:()=>'android',
    PluginHeaders:[{name:'LemmaNative',methods:[]},{name:'LemmaLife',methods:[{name:'localMeasure',rtype:'promise'}]}],
    Plugins:{},nativePromise:native})
  vi.stubGlobal('androidBridge',{postMessage:vi.fn()})
  const digest=await mount({target:{placement:'tutor',slot:'checkpoint'},id:'site.visits',tutor:true,days:1})
  await click('Review measure access')
  await waitText('Choose site and review Share')
  expect(native).not.toHaveBeenCalled()
  await click('Choose site and review Share')
  await waitUntil(()=>!!table())
  expect(table()).toContain('42')
  expect(calculated.mock.calls).toEqual([[{entries:{unit:'count',value:42}}]])
  expect(native.mock.calls.map(([, ,args])=>args.action)).toEqual(['availability','approve','read'])
  expect(native.mock.calls[1]).toEqual(['LemmaLife','localMeasure',expect.objectContaining({scope:{
    measure_id:'site.visits',unit:'count',alias:'entries',purpose:'widget',placement:'tutor',binding:digest,
    start_on:today(),end_on:addDays(today(),1),zone,window:'day',
  }})])
  expect(transport.rpc.mock.calls.every(([name])=>['widget_versions','widget_current'].includes(name))).toBe(true)
  expect(JSON.stringify(transport.rpc.mock.calls)).not.toMatch(/site\.visits|native-permit|local-extra/)
  await click('Close measure access')
  expect(table()).toBeUndefined()
})

it('suppresses a result withdrawn between the last read and the worker reply',async()=>{
  let withdrawn=false
  await mount({response:name=>{
    if (name==='habit_read_measure') withdrawn=true
    if (withdrawn && name==='widget_current') return null
  }})
  await click('Review measure access')
  await click('Allow these measures once')
  await waitText('A complete reading is unavailable.')
  expect(calls('habit_read_measure')).toHaveLength(1)
  expect(calls('habit_remove_measure')).toHaveLength(1)
  expect(table()).toBeUndefined()
})

it('keeps an unsupported device input unavailable on a goal widget',async()=>{
  await mount({id:'device.app_seconds',unit:'seconds'})
  await click('Review measure access')
  await waitText('unavailable for the selected placement')
  expect(button('Allow these measures once')).toBeUndefined()
  expect(transport.rpc).toHaveBeenCalledOnce()
})
