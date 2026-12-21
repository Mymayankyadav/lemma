import { StrictMode, act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { webcrypto } from 'node:crypto'
import { beforeEach, afterEach, expect, it, vi } from 'vitest'
import { publishAuth } from '../../../src/data/authBoundary'
import { WidgetProposals, SharedView } from '../../../src/features/widgets'
import { widgetVersions, resolveWidget, prepareReview, revokeWidget, rollbackWidget,
  type WidgetAuthority, type WidgetPackage } from '../../../src/data/widgets'
import { packageDigest } from '../../../src/data/widgets/package'
import { evaluateRequest } from '../../../src/widgets/calculation/evaluate'
import type { CalculationRequest } from '../../../src/widgets/calculation'

const session = vi.hoisted(()=>({rpc:vi.fn(),owner:'owner-a'}))
vi.mock('../../../src/data/mode',()=>({getMode:()=> 'live'}))
vi.mock('../../../src/data/money/session',()=>({getMoneyOwnerSession:async()=>({
  sessionId:'owner-session',owner:session.owner,client:{rpc:session.rpc},assertCurrent:vi.fn(),
})}))
class SyntheticWorker {
  onmessage?: (event:{data:unknown})=>void
  constructor() { queueMicrotask(()=>this.onmessage?.({data:'ready'})) }
  postMessage(request:CalculationRequest) { this.onmessage?.({data:evaluateRequest(request)}) }
  terminate() {}
}
const slot = {placement:'goal' as const,slot:'goal-1'}
const type = {shape:'series',unit:'count',nullable:true} as const
const artifact: WidgetPackage = {
  id:'morning',revision:1,host_version:1,
  manifest:{title:'Counts',purpose:'summary',history_days:7,placements:[slot]},
  inputs:[{alias:'counts',source:'study.completed',field:'total',...type}],
  calculation:JSON.stringify({version:1,inputs:{counts:type},expression:{op:'read',name:'counts'}}),
  layout:JSON.stringify({version:1,root:{kind:'table'}}),
  fixtures:[{sample:'boundary',expect:[1,2,3]},{sample:'missing',expect:[1,null,3]}],
  output:{field:'count',...type},
}
const source = JSON.stringify(artifact)
const rows = async (text=source) => [{source:text,digest:await packageDigest(text),passed:2,
  slots:[{...slot,current:null,expires_ms:null,revoked:false,denied:false}]}]
const expires = Date.now()+600000
let root: Root, container: HTMLDivElement
let revoke: AbortController, authority: WidgetAuthority, digest: string
const active = () => ({source,revision:1,digest,expires_ms:expires,enabled:true})
const ref = () => ({id:'morning',revision:1,digest})
const button = (text: string) => [...container.querySelectorAll('button')].find(b=>b.textContent===text)

beforeEach(async()=>{
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true)
  vi.stubGlobal('Worker',SyntheticWorker)
  vi.stubGlobal('crypto',webcrypto)
  vi.spyOn(document,'visibilityState','get').mockReturnValue('visible')
  history.replaceState(null,'','/?flags=customViews')
  publishAuth({id:'owner-a'})
  container=document.createElement('div')
  root=createRoot(container)
  document.body.append(container)
  revoke=new AbortController()
  authority={hostVersion:1,revoked:revoke.signal,allowed:()=>true,subscribe:()=>()=>{}}
  digest=await packageDigest(source)
  session.rpc.mockReset().mockResolvedValue({data:active()})
})
afterEach(async()=>{
  await act(async()=>root.unmount())
  container.remove()
  publishAuth(null)
  history.replaceState(null,'','/')
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('requires tested exact bytes and a current account before deciding',async()=>{
  session.rpc.mockResolvedValueOnce({data:await rows()})
  const [version]=await widgetVersions()
  const prepared=await prepareReview(version,slot,expires,revoke.signal)
  expect(prepared.tests).toEqual({total:2,passed:2})
  expect(prepared.fixture.series[0].values).toEqual([1,2,3])
  await expect(prepared.choose('allow','0'.repeat(64))).rejects.toThrow()
  await expect(prepareReview({...version,digest:'a'.repeat(64)},slot,expires,revoke.signal)).rejects.toThrow()
  publishAuth({id:'owner-b'})
  await expect(prepared.choose('allow',digest)).rejects.toThrow()
  expect(session.rpc).toHaveBeenCalledTimes(1)
})

it('displays a synthetic review and submits the exact slot, digest and prior version',async()=>{
  const pending=await rows()
  session.rpc.mockImplementation(async (name:string)=>({data:name==='widget_versions'?pending:true}))
  await act(async()=>root.render(<StrictMode><WidgetProposals {...slot}/></StrictMode>))
  const wait = async (label:string) => {
    for (let i=0;i<50 && !button(label);i++) {
      await act(async()=>{await new Promise(r=>setTimeout(r,0))})
    }
    expect(button(label)).toBeDefined()
  }
  await wait('Test and review v1')
  expect(button('Allow and attach')).toBeUndefined()
  await act(async()=>button('Test and review v1')!.click())
  await wait('Allow and attach')
  expect(container.textContent).toContain('Sample data only · 2 of 2')
  expect(container.textContent).toContain('study.completed')
  expect(container.textContent).toContain('7 days')
  await act(async()=>button('Allow and attach')!.click())
  expect(session.rpc).toHaveBeenCalledWith('widget_decide',{
    p_widget:'morning',p_placement:'goal',p_slot:'goal-1',p_prior:null,p_action:'accept',p_digest:digest,
    p_expires_ms:expect.any(Number),
  })
})

it('failed fixture, missing worker and changed source cannot affect the last usable version',async()=>{
  const bad=JSON.stringify({...artifact,fixtures:[{sample:'boundary',expect:[1]},{sample:'zero',expect:[0,0,0]}]})
  session.rpc.mockResolvedValueOnce({data:[{...active(),source:bad},...await rows(bad),...await rows()]})
  const versions=await widgetVersions()
  expect(versions.length).toBe(2)
  await expect(prepareReview(versions[0],slot,expires,revoke.signal)).rejects.toBeDefined()
  vi.stubGlobal('Worker',undefined)
  await expect(prepareReview(versions[1],slot,expires,revoke.signal)).rejects.toBeDefined()
  expect(session.rpc).toHaveBeenCalledTimes(1)
})

it('authorizes every real projection and never substitutes a sample after masking',async()=>{
  let visible=true
  authority.allowed=()=>visible
  const binding=await resolveWidget(ref(),slot,authority)
  const read=vi.fn(async()=>({counts:{unit:'count' as const,value:[75,100]}}))
  const result=await binding!.calculate(read)
  expect(result).toMatchObject({series:[{field:'count',values:[75,100]}]})
  expect(JSON.stringify(result)).not.toContain('Sample')
  expect(binding!.grant.authorized({...binding!.view,calculation:'foreign'})).toBe(false)
  visible=false
  expect(await binding!.calculate(read)).toBe('unknown')
  expect(read).toHaveBeenCalledOnce()
  expect(binding!.grant.authorized(binding!.view)).toBe(false)
  revoke.abort()
  expect(binding!.grant.revoked.aborted).toBe(true)
})

it('checks the server again after a calculation and disposes the stale projection',async()=>{
  const binding=await resolveWidget(ref(),slot,authority)
  session.rpc.mockResolvedValueOnce({data:active()}).mockResolvedValueOnce({data:null})
  expect(await binding!.calculate(async()=>({counts:{unit:'count',value:[26]}}))).toBe('unknown')
  expect(binding!.grant.revoked.aborted).toBe(true)
})

it('keeps a native table for an older renderer and never runs the package there',async()=>{
  const binding=await resolveWidget(ref(),slot,{...authority,hostVersion:0})
  const read=vi.fn()
  expect(binding!.view.layout).toBe(artifact.layout)
  expect(binding!.grant.tableOnly).toBe(true)
  expect(await binding!.calculate(read)).toBe('unknown')
  expect(read).not.toHaveBeenCalled()
  const data = {source:binding!.grant.source,period:binding!.grant.period,asOf:'Now',labels:['Tuesday'],
    series:[{field:'count',unit:'count' as const,label:'Counts',values:[56]}]}
  await act(async()=>root.render(<SharedView {...slot} view={binding!.view} grant={binding!.grant} data={data} remove={()=>{}}/>))
  expect(container.querySelector('table')?.textContent).toContain('56')
  await act(async()=>revoke.abort())
  expect(container.textContent).toContain('Values hidden')
  expect(container.textContent).not.toContain('56')
})

it('rejects foreign slots and permits revoke with custom views off',async()=>{
  expect(await resolveWidget(ref(),{...slot,slot:'other'},authority)).toBeNull()
  const binding=await resolveWidget(ref(),slot,authority)
  history.replaceState(null,'','/?flags=-customViews')
  await expect(rollbackWidget(ref(),slot,digest)).rejects.toThrow()
  session.rpc.mockResolvedValueOnce({data:true})
  await revokeWidget(ref(),slot)
  expect(binding!.grant.revoked.aborted).toBe(true)
  expect(session.rpc).toHaveBeenLastCalledWith('widget_decide',expect.objectContaining({p_action:'revoke'}))
})

it('compares both definitions and withholds a broader update without losing the pinned version',async()=>{
  const current=await rows()
  const source2=JSON.stringify({...artifact,revision:2,manifest:{...artifact.manifest,history_days:14}})
  const next=await rows(source2)
  const pinned={...current[0],slots:[{...current[0].slots[0],current:digest,expires_ms:expires}]}
  const candidate={...next[0],slots:[{...next[0].slots[0],current:digest}]}
  session.rpc.mockResolvedValueOnce({data:[candidate,pinned]})
  await act(async()=>root.render(<WidgetProposals {...slot}/>))
  await vi.waitFor(async()=>{
    await act(async()=>{await new Promise(r=>setTimeout(r,0))})
    expect(container.textContent).toContain('Changed from v1 · history_days')
  })
  expect(container.querySelectorAll('.widget-version-compare section')).toHaveLength(2)
  expect(container.textContent).toContain('v1 · Pinned')
  expect(button('Test and review v2')).toBeUndefined()
  expect(button('Revoke v1')).toBeDefined()
  expect(session.rpc).toHaveBeenCalledOnce()
})

it('checks current host eligibility again at preview and consent, keeping revocation independent',async()=>{
  const pending=await rows()
  const pinned={...pending[0],slots:[{...pending[0].slots[0],current:digest,expires_ms:expires}]}
  let accepts=false
  const host=vi.fn((proposal:WidgetPackage)=>accepts && proposal.id===artifact.id)
  const render=async()=>act(async()=>root.render(<WidgetProposals {...slot} canReview={host}/>))
  const waitFor=async(text:string)=>vi.waitFor(async()=>{
    await act(async()=>{await new Promise(r=>setTimeout(r,0))})
    expect(container.textContent).toContain(text)
  })
  session.rpc.mockResolvedValueOnce({data:pending})
  await render()
  await waitFor('Review is unavailable')
  expect(button('Test and review v1')).toBeUndefined()
  accepts=true
  await render()
  await act(async()=>button('Test and review v1')!.click())
  await waitFor('Allow and attach')
  accepts=false
  await act(async()=>button('Allow and attach')!.click())
  expect(button('Allow and attach')).toBeUndefined()
  expect(session.rpc).toHaveBeenCalledOnce()
  session.rpc.mockResolvedValueOnce({data:[pinned]}).mockResolvedValueOnce({data:true}).mockResolvedValueOnce({data:[]})
  await act(async()=>root.render(<WidgetProposals {...slot} id={artifact.id} canReview={host}/>))
  await waitFor('Revoke v1')
  await act(async()=>button('Revoke v1')!.click())
  await waitFor('No widget versions have been proposed for this placement.')
  expect(session.rpc).toHaveBeenCalledWith('widget_decide',expect.objectContaining({p_action:'revoke'}))
})

it('rechecks the host before sending a rollback and never guesses a Tutor capability',async()=>{
  const current=await rows()
  const next=await rows(JSON.stringify({...artifact,revision:2}))
  const pinned=next[0].digest
  const grants=[current[0],next[0]].map(v=>({...v,slots:[{...v.slots[0],current:pinned,expires_ms:expires}]}))
  session.rpc.mockResolvedValueOnce({data:grants})
  let accepts=true
  await act(async()=>{
    root.render(<WidgetProposals {...slot} canReview={()=>accepts}/>)
  })
  for (let i=0;i<50 && !button('Roll back to v1');i++) {
    await act(async()=>{await new Promise(r=>setTimeout(r,0))})
  }
  expect(button('Roll back to v1')).toBeDefined()
  accepts=false
  await act(async()=>button('Roll back to v1')!.click())
  expect(session.rpc).toHaveBeenCalledOnce()
  const tutor={placement:'tutor' as const,slot:'checkpoint-1'}
  const candidate=await rows(JSON.stringify({...artifact,manifest:{...artifact.manifest,placements:[tutor]}}))
  session.rpc.mockResolvedValueOnce({data:[{...candidate[0],slots:[{...candidate[0].slots[0],...tutor}]}]})
  await act(async()=>root.render(<WidgetProposals {...tutor}/>))
  await vi.waitFor(async()=>{
    await act(async()=>{await new Promise(r=>setTimeout(r,0))})
    expect(container.textContent).toContain('Review is unavailable')
  })
  expect(button('Test and review v1')).toBeUndefined()
})
