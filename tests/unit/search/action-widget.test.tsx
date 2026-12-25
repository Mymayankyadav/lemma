import {act, type ReactNode} from 'react'
import {createRoot,type Root} from 'react-dom/client'
import {afterEach,beforeEach,expect,it,vi} from 'vitest'
import {authGeneration,publishAuth} from '../../../src/data/authBoundary'
import * as broker from '../../../src/data/widgets'
import * as placement from '../../../src/data/widgets/searchPlacement'
import {SharedView,type ViewGrant,type ViewPackage,type Projection} from '../../../src/features/widgets'
import {SearchSlot} from '../../../src/features/widgets/SearchSlot'
import {ActionWidget,widgetTopic} from '../../../src/features/search/ActionWidget'

vi.mock('../../../src/data/mode',async original=>({
  ...await original<typeof import('../../../src/data/mode')>(),getMode:()=> 'live'
}))
const digest='a'.repeat(64),slot='study.week'
const data:Projection={
  source:'Study',asOf:'2026-12-15',period:'This week',labels:Array(7).fill(['Topology','Analysis']).flat(),
  series:[{field:'minutes',label:'Minutes',unit:'minutes',values:[90,0,60,0,45,0,0,90,0,0,0,0,0,0]}],
}
const view:ViewPackage={id:'Study',revision:1,digest,calculation:'Approved weekly minutes',
  layout:JSON.stringify({version:1,root:{kind:'plot',field:'minutes'}})}
const expected='4h 45m studied this week'
let host:HTMLDivElement,root:Root,signal:AbortController,grant:ViewGrant
const open=vi.fn(),remove=vi.fn(),retry=vi.fn()
const show=(node:ReactNode)=>act(async()=>root.render(node))
const slotProps=()=>({grant,view,data,slot,open,remove,retry})
const button=(name:string)=>[...host.querySelectorAll('button')].find(b=>b.textContent===name)!
const click=(name:string)=>act(async()=>button(name).click())

beforeEach(()=>{
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true)
  vi.spyOn(document,'visibilityState','get').mockReturnValue('visible')
  history.replaceState(null,'','/?demo=0&flags=actionBar,universalSearch,customViews')
  publishAuth({id:'first'})
  signal=new AbortController()
  grant={slot,placement:'search.result',owner:'first',generation:authGeneration(),digest,
    source:data.source,period:data.period,fields:[{field:'minutes',unit:'minutes'}],
    purpose:'summary',expiresAt:Date.now()+60000,revoked:signal.signal,authorized:v=>v.digest===digest,subscribe:()=>()=>{}}
  host=document.createElement('div')
  document.body.append(host)
  root=createRoot(host)
})
afterEach(async()=>{
  await act(async()=>root.unmount())
  host.remove()
  publishAuth(null)
  history.replaceState(null,'','/')
  vi.restoreAllMocks()
  vi.clearAllMocks()
  vi.unstubAllGlobals()
})

it('puts the answer first with a matching accessible name, labels and totals',async()=>{
  await show(<SearchSlot {...slotProps()}/>)
  expect(host.querySelector('section')?.getAttribute('aria-label')).toBe(expected)
  expect(host.querySelector('h2')?.textContent).toBe(expected)
  expect(host.textContent).toContain('Topology 3h 15m · Analysis 1h 30m')
  expect(host.textContent).toContain('4 of 7 days recorded')
  const first=host.querySelector<HTMLElement>('[data-chart-point]')!
  expect(first).toBeTruthy()
  await act(async()=>{first.focus();first.dispatchEvent(new MouseEvent('click',{bubbles:true}))})
  expect(host.textContent).toContain('Mon: Topology 1h 30m')
  expect(open).not.toHaveBeenCalled()
  await click('View as table')
  const totals=host.querySelector('tfoot')!
  expect([...totals.querySelectorAll('th,td')].map(el=>el.textContent)).toEqual(['Total','3h 15m','1h 30m','4h 45m'])
  const cell=host.querySelector<HTMLButtonElement>('tbody button')!
  await act(async()=>{cell.focus();cell.click()})
  expect(document.activeElement).toBe(cell)
  expect(host.textContent).toContain('Mon · Topology 1h 30m')
  expect(open).not.toHaveBeenCalled()
  expect(remove).not.toHaveBeenCalled()
  for(const name of ['Open','Inspect','Remove']) expect(button(name).closest('.shared-widget')).toBeNull()
  await click('Inspect')
  expect(host.textContent).toContain('minutes (minutes)')
  await click('Open')
  expect(open).toHaveBeenCalledTimes(1)
  await click('Remove')
  expect(remove).toHaveBeenCalledTimes(1)
  expect(host.textContent).toBe('')
})

it('renders the fixture through existing hosts without sharing placement authority',async()=>{
  for(const target of ['run','goal','tutor'] as const) {
    await show(<SharedView {...slotProps()} placement={target} grant={{...grant,placement:target}}/>)
    expect(host.textContent).toContain('Topology')
    await show(<SearchSlot {...slotProps()} grant={{...grant,placement:target}}/>)
    expect(host.textContent).toBe('')
  }
  await show(<SearchSlot {...slotProps()} grant={{...grant,placement:'money.widget'}}/>)
  expect(host.textContent).toBe('')
})

it('uses native cells for unsupported layouts and offers retry for an exhausted calculation',async()=>{
  await show(<SearchSlot {...slotProps()} view={{...view,layout:'{"version":8}'}}/>)
  expect(host.querySelector('tfoot')?.textContent).toContain('4h 45m')
  expect(host.querySelector('svg')).toBeNull()
  await show(<SearchSlot {...slotProps()} data="unknown"/>)
  expect(host.textContent).toContain('Unknown')
  expect(host.textContent).not.toContain('Topology')
  await click('Try again')
  expect(retry).toHaveBeenCalledOnce()
})

it('clears derived labels, cells and accessible values when masked, revoked or switched',async()=>{
  await show(<SearchSlot {...slotProps()}/>)
  await show(<SearchSlot {...slotProps()} masked/>)
  expect(host.textContent).toBe('Amount hidden')
  expect(host.innerHTML).not.toContain('Topology')
  await show(<SearchSlot {...slotProps()}/>)
  await act(async()=>signal.abort())
  expect(host.children).toHaveLength(0)
  await show(<SearchSlot {...slotProps()} grant={{...grant,revoked:new AbortController().signal}}/>)
  expect(host.textContent).toContain(expected)
  await act(async()=>publishAuth({id:'second'}))
  expect(host.children).toHaveLength(0)
})

it('does not infer a source or echo any query to an approved view',async()=>{
  expect(widgetTopic('how much did I study this week?','study',false)).toBe(slot)
  expect(widgetTopic('study time','all',true)).toBeNull()
  expect(widgetTopic('note my study time','all',false)).toBeNull()
  expect(widgetTopic('spending widget','money',true)).toBe('money.expense')
  const approved={id:'Study',revision:1,digest,source:'checked',passed:1,
    artifact:{id:'Study',revision:1,host_version:1,manifest:{placements:[{placement:'search.result',slot}]},
      inputs:[{source:'study.week'}],fixtures:[{}]},
    slots:[{placement:'search.result',slot,current:digest,expires_ms:Date.now()+60000,denied:false,revoked:false}]}
  const versions=vi.spyOn(broker,'widgetVersions').mockResolvedValue([approved as unknown as broker.Version])
  const obtain=vi.spyOn(placement,'openStudyResult').mockResolvedValue({pin:{grant,view,dispose:vi.fn(),
    compatible:true,revalidate:async()=>true,calculate:async()=>data},data})
  await show(<ActionWidget topic="study.week" masked={false} navigate={open}/>)
  expect(versions).toHaveBeenCalledWith()
  expect(obtain).toHaveBeenCalledWith(approved,expect.any(AbortSignal))
  expect(host.innerHTML).not.toContain('how much did I study')
  expect(host.textContent).toContain(expected)
  const lifetime=obtain.mock.calls[0][1]
  await show(<ActionWidget key="next" topic="money.expense" masked navigate={open}/>)
  expect(lifetime.aborted).toBe(true)
  expect(host.textContent).not.toContain('Topology')
  expect(host.textContent).toContain('Amount hidden')
  expect(host.textContent).toContain('Open spending')
})

it('keeps Spending available without offering a widget read before a visit reveal',async()=>{
  const versions=vi.spyOn(broker,'widgetVersions').mockResolvedValue([])
  await show(<ActionWidget topic="money.expense" masked={false} navigate={open}/>)
  expect(host.querySelector('[role="status"]')?.textContent).toBe('Amount hidden')
  expect(versions).not.toHaveBeenCalled()
  expect(host.textContent).not.toContain('Allow reading')
  await click('Open spending')
  expect(open).toHaveBeenCalledWith('/money/spend','Spending')
})

it('keeps a destination when off, signed out or without a matching grant',async()=>{
  const versions=vi.spyOn(broker,'widgetVersions').mockResolvedValue([])
  await show(<ActionWidget topic="study.week" masked={false} navigate={open}/>)
  expect(host.textContent).toContain('Open study time')
  expect(host.textContent).not.toContain('Topology')
  await act(async()=>publishAuth(null))
  expect(host.textContent).toBe('Open study time')
  history.replaceState(null,'','/?flags=-customViews,actionBar,universalSearch')
  await show(<ActionWidget key="off" topic="study.week" masked={false} navigate={open}/>)
  expect(versions).toHaveBeenCalledTimes(1)
})

it('shows source dates and exclusions only for a complete authorized Money result',async()=>{
  const stamp={protocol_version:3,version:1,measure_id:'money.expense',alias:'spend',unit:'minor_inr',
    start_on:'2026-12-14',end_on:'2026-12-15',zone:'UTC',as_of:'2026-12-15T00:00:00.000Z',
    coverage:'complete',exclusions:['pending','expected_income']} as const
  const spending:Projection={...data,labels:['Mon'],series:[{field:'spend',unit:'minor_inr',values:[16000],label:'Spending'}]}
  const approved:ViewGrant={...grant,slot:'money.expense',fields:[{field:'spend',unit:'minor_inr'}]}
  const props={...slotProps(),slot:approved.slot,grant:approved,data:spending,stamps:[stamp]}
  await show(<SearchSlot {...props}/>)
  expect(host.querySelector('time')?.dateTime).toBe(stamp.as_of)
  expect(host.textContent).toContain('Excludes pending, expected income')
  await show(<SearchSlot {...props} masked/>)
  expect(host.textContent).toBe('Amount hidden')
  expect(host.querySelector('time')).toBeNull()
  await show(<SearchSlot {...props} stamps={[{...stamp,coverage:'partial'}]}/>)
  expect(host.textContent).toBe('Check inputs')
  expect(host.querySelector('table')).toBeNull()
})
