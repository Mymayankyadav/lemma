import {webcrypto} from 'node:crypto'
import {afterEach,beforeEach,expect,it,vi} from 'vitest'
import {evaluateRequest} from '../../../src/widgets/calculation/evaluate'
import {agentEnabled,proposalEnabled,amount,amountTarget,choice,consultationRevision,layoutItem,moneyChoices,moneySlot,searchSlot,settingsFor,viewQuery} from '../../../src/data/widgets/moneyChoices'
import {measureRequest,readWidgetMeasures} from '../../../src/data/widgets/measures'
import {readPackage} from '../../../src/data/widgets/package'
import {deviceViews} from '../../../src/data/widgets/moneyLayout'
import {addMoneyChoice,readMoneyChoice} from '../../../src/data/widgets/moneyPlacement'
import {reviewRequest,checkedProposal,reviewWidget} from '../../../src/workflows/hosts/widgetReview'
import {readProposal} from '../../../src/workflows/hosts/proposal'
import {publishAuth} from '../../../src/data/authBoundary'

const app=vi.hoisted(()=>({approve:vi.fn(),lookup:vi.fn(),disabled:''}))
vi.mock('../../../src/flags',()=>({isFlagOn:(name:string)=>name!==app.disabled}))
vi.mock('../../../src/data/money/session',()=>({getMoneyOwnerSession:app.lookup}))
vi.mock('../../../src/data/money/measures',async()=>({
  approveMoney:app.approve,isMoneyScope:(await import('../../../src/data/money/measures/project')).isMoneyScope,
}))
beforeEach(()=>{
  vi.stubGlobal('crypto',webcrypto)
  localStorage.clear()
  publishAuth({id:'owner-one'})
  app.disabled=''
  app.approve.mockReset()
  app.lookup.mockReset()
})
afterEach(()=>{vi.useRealTimers();publishAuth(null);vi.unstubAllGlobals();localStorage.clear()})

it('uses the same three synthetic values from Ask Money and Search with no owner reads',()=>{
  const ask=moneyChoices('Daily cap for private-orchid ₹99999','money')
  const search=moneyChoices('Daily limit widget','search')
  expect(ask).toEqual(search)
  expect(ask.choices.map(c=>c.example)).toEqual(['₹40 left of ₹200','₹160','₹1,120 in seven days'])
  expect(new Set(ask.choices.map(c=>c.kind)).size).toBe(3)
  expect(JSON.stringify(ask)).not.toMatch(/private-orchid|99999/)
  expect(app.lookup).not.toHaveBeenCalled()
  expect(app.approve).not.toHaveBeenCalled()
  expect(localStorage.length).toBe(0)
})
it('offers a local named-bank draft without inventing a product, rate or person',()=>{
  const bank=moneyChoices('Show an account widget for slice','money')
  expect(bank.product).toBe('slice account')
  expect(bank.choices.map(c=>c.measure)).toEqual(['money.available','money.interest','money.maturity'])
  expect(JSON.stringify(bank)).not.toMatch(/rate|verified|%/i)
  expect(app.lookup).not.toHaveBeenCalled()
})
it('distinguishes a personal serving goal from units remaining at home',()=>{
  const stock=moneyChoices('stock goal widget','search')
  expect(stock.choices.map(c=>[c.measure,c.example])).toEqual([
    ['money.goal','1 of 2 this week'],['money.stock','2 in stock'],
  ])
  expect(stock.choices[0].calculation).toMatch(/eaten by you/)
  expect(stock.choices[1].calculation).toMatch(/waste/)
})
it('routes only explicit view queries and rejects money writes',()=>{
  for(const query of ['transfer money from my account','buy an investment','pay my bills','delete a goal','unrelated']) {
    expect(moneyChoices(query,'money').choices).toHaveLength(0)
  }
  expect(viewQuery('daily limit widget','all')).toBe(true)
  expect(viewQuery('note daily limit widget','all')).toBe(false)
  expect(viewQuery('spending widget','all')).toBe(false)
  expect(viewQuery('daily limit widget','study')).toBe(false)
  expect(searchSlot('money.expense')).not.toEqual(moneySlot('money.expense'))
})
it('validates the target in minor units and keeps it out of the layout',()=>{
  expect(amountTarget('200.01')).toBe(20001)
  expect(amount(Number.MAX_SAFE_INTEGER)).toBe('₹9,00,71,99,25,47,409.91')
  expect(amount(-1401)).toBe('Shortfall ₹14.01')
  for(const text of ['0','0.00','-5','2.001','10000000000','NaN','6e1'])expect(amountTarget(text)).toBeUndefined()
  const item=choice('left')
  const layout=layoutItem(item,{...settingsFor(item),targetMinor:20001})
  expect(JSON.stringify(layout)).not.toMatch(/20001|targetMinor/)
  expect(()=>layoutItem(item,{...settingsFor(item),days:7})).toThrow()
})
it('changes only the explicit layout on Add and restores the last accepted version on Undo',async()=>{
  const life=new AbortController(),item=choice('left')
  const save=(target:number,size:'standard'|'large')=>addMoneyChoice(item,{...settingsFor(item),size,targetMinor:target},
    deviceViews('owner-one').port(()=>true,life.signal,()=>true,{targetMinor:target}),life.signal,()=>true)
  const earlier=await save(30000,'standard')
  const latest=await save(40000,'large')
  expect(deviceViews('owner-one').items[0].size).toBe('large')
  expect(await earlier.undo()).toBe(false)
  expect(await latest.undo()).toBe(true)
  expect(await latest.undo()).toBe(false)
  const views=deviceViews('owner-one')
  expect(views.items[0].size).toBe('standard')
  expect(views.extras(views.items[0]).targetMinor).toBe(30000)
  expect(deviceViews('owner-two').items).toHaveLength(0)
  expect(app.approve).not.toHaveBeenCalled()
  expect(app.lookup).not.toHaveBeenCalled()
})
it('fails closed when another tab changes a layout, activation is revoked or the owner changes',async()=>{
  const life=new AbortController(),item=choice('trend'),settings=settingsFor(item)
  const port=deviceViews('owner-one').port(()=>true,life.signal,()=>true,{})
  const saved=await addMoneyChoice(item,settings,port,life.signal,()=>true)
  await expect(addMoneyChoice(item,settings,port,life.signal,()=>true)).rejects.toThrow()
  publishAuth({id:'owner-two'})
  expect(await saved.undo()).toBe(false)
  life.abort()
  await expect(addMoneyChoice(item,settings,port,life.signal,()=>true)).rejects.toThrow()
})
it('does not read a denied or revoked Money placement',async()=>{
  const life=new AbortController()
  const item=layoutItem(choice('trend'),settingsFor(choice('trend')))
  const host={current:()=>true,moneyVisible:()=>false,signal:life.signal,unmount:vi.fn()}
  expect(await readMoneyChoice(item,'Asia/Kolkata',host)).toBeNull()
  life.abort()
  expect(await readMoneyChoice(item,'Asia/Kolkata',{...host,moneyVisible:()=>true})).toBeNull()
  expect(app.approve).not.toHaveBeenCalled()
})
const request=()=>reviewRequest(choice('trend'),4,8,Date.now()+5000)
const shape={shape:'series',nullable:true,unit:'minor_inr'} as const
const artifact={
  id:'spending_total',revision:1,host_version:1,
  manifest:{title:'Costs',purpose:'summary',history_days:7,placements:[moneySlot('money.expense')]},
  inputs:[{alias:'total',field:'total',source:'money.expense',...shape}],
  calculation:JSON.stringify({version:1,inputs:{total:shape},expression:{op:'read',name:'total'}}),
  layout:JSON.stringify({version:1,root:{kind:'table'}}),
  fixtures:[{sample:'boundary',expect:[19999,20000,20001]},{sample:'missing',expect:[19999,null,20001]}],
  output:{field:'cost',...shape},
}
const result={schemaVersion:1,kind:'View',packageRef:'spending_total',version:1,allowedMeasureAliases:['total'],placement:'sheet'} as const
it('previews only an exact, locally tested package and rejects a failed fixture, broader scope or stale response',async()=>{
  const r=request(),reply={...r,result,source:JSON.stringify(artifact)}
  const check=(input:typeof reply)=>checkedProposal(choice('trend'),r,input,async job=>evaluateRequest(job),()=>true)
  expect((await check(reply))?.tests).toBe(2)
  expect(await check({...reply,revision:3})).toBeNull()
  expect(await check({...reply,epoch:99})).toBeNull()
  expect(await check({...reply,source:JSON.stringify({...artifact,fixtures:[{sample:'zero',expect:[1,2,3]}]})})).toBeNull()
  expect(await check({...reply,source:JSON.stringify({...artifact,manifest:{...artifact.manifest,placements:[searchSlot('money.expense')]}})})).toBeNull()
  expect(app.approve).not.toHaveBeenCalled()
})
it.each([
  ['balance','2026-12-16','2026-12-16','2026-12-20','2026-12-21'],
  ['goal','2026-12-16','2026-12-14','2026-12-20','2026-12-21'],
  ['balance','2026-12-20','2026-12-20','2026-12-20','2026-12-21'],
  ['goal','2026-12-30','2026-12-28','2027-01-03','2027-01-04'],
  ['spending','2026-12-16','2026-12-16','2026-12-16','2026-12-17'],
] as const)('discloses and rechecks the accepted %s package window on %s',async(id,day,start,last,end)=>{
  vi.useFakeTimers()
  vi.setSystemTime(new Date(day+'T01:00:00Z'))
  const item=choice(id),r=reviewRequest(item,4,8,Date.now()+5000)
  const {measure,unit,days}=r.permitted,slot=moneySlot(measure)
  const total={shape:'scalar',nullable:true,unit}
  const source=JSON.stringify({...artifact,manifest:{...artifact.manifest,history_days:days,placements:[slot]},
    inputs:[{alias:'total',field:'total',source:measure,...total}],
    calculation:JSON.stringify({version:1,inputs:{total},expression:{op:'read',name:'total'}}),
    fixtures:[{sample:'boundary',expect:unit==='count'?2:20000},{sample:'missing',expect:null}],
    output:{field:'amount',...total}})
  const checked=await checkedProposal(item,r,{...r,result,source},async job=>evaluateRequest(job),()=>true)
  expect(checked?.tests).toBe(2)
  const version={...checked!.choice.package!,artifact:readPackage(source),source,passed:2,slots:[]}
  const disclosed=measureRequest(version,slot,day,'Asia/Kolkata')!
  expect(disclosed).toMatchObject({start,last,sources:[{series:false,scopes:[{measure_id:measure,
    start_on:start,end_on:end,zone:'Asia/Kolkata',placement:'money',unit,binding:version.digest}]}]})
  const consent={signal:new AbortController().signal,current:()=>false,moneyVisible:()=>false}
  await expect(readWidgetMeasures(version,slot,disclosed,consent)).rejects.toThrow('Measure access denied.')
  await expect(readWidgetMeasures(version,slot,{...disclosed,last:end},consent)).rejects.toThrow('Scope changed.')
  expect(measureRequest(version,slot,end,'Asia/Kolkata')).toBeNull()
  expect(app.approve).not.toHaveBeenCalled()
})
it('does not offer a daily series from the single available-balance projection',async()=>{
  const item=choice('balance'),r=reviewRequest(item,4,8,Date.now()+5000)
  const slot=moneySlot(item.measure)
  const source=JSON.stringify({...artifact,manifest:{...artifact.manifest,history_days:1,placements:[slot]},
    inputs:[{...artifact.inputs[0],source:item.measure}]})
  expect(await checkedProposal(item,r,{...r,result,source},async job=>evaluateRequest(job),()=>true)).toBeNull()
  expect(app.approve).not.toHaveBeenCalled()
})
it('times out a host with no write, cancels the consultation and keeps the request intact',async()=>{
  vi.useFakeTimers()
  const r=request(),before=JSON.stringify(r),abort=vi.fn()
  const pending=reviewWidget(choice('trend'),r,{
    current:()=>true,eligible:()=>true,review:async(_,signal)=>new Promise<null>(()=>{
      signal.addEventListener('abort',abort,{once:true})
    }),
  },new AbortController().signal,()=>true)
  await vi.advanceTimersByTimeAsync(5001)
  expect(await pending).toBeNull()
  expect(abort).toHaveBeenCalledOnce()
  expect(JSON.stringify(r)).toBe(before)
  expect(localStorage.length).toBe(0)
  expect(app.lookup).not.toHaveBeenCalled()
})
it('requires the workspace and custom view flags before built-in proposals',()=>{
  expect(proposalEnabled()).toBe(true)
  for(const flag of ['moneyWidgetProposals','customViews','moneyWorkspace','money']){
    app.disabled=flag
    expect(proposalEnabled()).toBe(false)
  }
  app.disabled='actionBarAgents'
  expect(agentEnabled()).toBe(false)
  expect(proposalEnabled()).toBe(true)
})
it('uses a scoped civil week and discards a late reading immediately when visibility is lost',async()=>{
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-16T01:00:00Z'))
  const controller=new AbortController()
  const host={signal:controller.signal,current:()=>true,moneyVisible:()=>true,unmount:vi.fn()}
  const remove=vi.fn()
  const read=vi.fn(async()=>{controller.abort();return {coverage:'complete',value:1}})
  app.approve.mockResolvedValue({read,remove})
  const item=layoutItem(choice('goal'),settingsFor(choice('goal')))
  expect(await readMoneyChoice(item,'Asia/Kolkata',host,'a'.repeat(64))).toBeNull()
  expect(app.approve).toHaveBeenCalledWith(expect.objectContaining({
    measure_id:'money.goal',placement:'money',unit:'count',purpose:'widget',zone:'Asia/Kolkata',
    start_on:'2026-12-14',end_on:'2026-12-21',binding:'a'.repeat(64),
  }),Date.now()+60000,expect.any(Object))
  expect(read).toHaveBeenCalledOnce()
  expect(remove).toHaveBeenCalledOnce()
})
it('checks a still-current owner and source again before opening any approved data',async()=>{
  const life=new AbortController()
  const host={signal:life.signal,current:()=>true,moneyVisible:()=>true,unmount:vi.fn()}
  const item=layoutItem(choice('balance'),settingsFor(choice('balance')))
  const remove=vi.fn(),read=vi.fn()
  app.approve.mockImplementation(async()=>{life.abort();return {read,remove}})
  expect(await readMoneyChoice(item,'Asia/Kolkata',host,'b'.repeat(64))).toBeNull()
  expect(read).not.toHaveBeenCalled()
  expect(remove).toHaveBeenCalledOnce()
  expect(await readMoneyChoice({...item,placement:moneySlot('money.expense')},'Asia/Kolkata',
    {...host,signal:new AbortController().signal})).toBeNull()
  expect(app.approve).toHaveBeenCalledOnce()
})
it('rejects corrupt saved layouts and keeps an account selector in memory only',async()=>{
  const owner='owner-layout'
  const life=new AbortController(),item=choice('interest')
  const views=deviceViews(owner)
  await addMoneyChoice(item,{...settingsFor(item),account:'selected'},
    views.port(()=>true,life.signal,()=>true,{accountId:'secret-account'}),life.signal,()=>true)
  const key='lemma.money.views.v1.'+owner
  expect(localStorage.getItem(key)).not.toContain('secret-account')
  const before=deviceViews(owner)
  expect(before.extras(before.items[0]).accountId).toBe('secret-account')
  publishAuth({id:'replacement'})
  expect(deviceViews(owner).extras(before.items[0]).accountId).toBeUndefined()
  const corrupt=JSON.parse(localStorage.getItem(key)!)
  corrupt.items[0].placement.placement='search.result'
  localStorage.setItem(key,JSON.stringify(corrupt))
  expect(()=>deviceViews(owner)).toThrow('Check settings.')
})

it('accepts the actual L89 View envelope and rejects a changed epoch before testing the package',async()=>{
  const r=request()
  const scope={request_id:r.requestId,revision:r.revision,epoch:r.epoch,purpose:'view' as const,
    candidate_ref:crypto.randomUUID(),text:'Suggest a spending view.',expires:new Date(r.expiresAt).toISOString()}
  const envelope={protocol_version:3,request_id:r.requestId,revision:r.revision,epoch:r.epoch,
    candidate_ref:scope.candidate_ref,kind:'View',result_ref:artifact.id}
  const reply=readProposal({envelope,result},scope)
  expect(reply?.result).toEqual(result)
  expect(readProposal({envelope,result},{...scope,epoch:r.epoch+1})).toBeNull()
  expect(readProposal({envelope,result},{...scope,purpose:'plan'})).toBeNull()
  if(!reply||reply.result.kind!=='View')throw Error('Expected a typed view.')
  const valid=await checkedProposal(choice('trend'),r,{...r,result:reply.result,source:JSON.stringify(artifact)},
    async job=>evaluateRequest(job),()=>true)
  expect(valid?.choice.package?.id).toBe(artifact.id)
  expect(app.approve).not.toHaveBeenCalled()
})

it('uses different L89 revisions for two requests of the same kind after reopening Search',()=>{
  const first=consultationRevision(),second=consultationRevision()
  expect(first).toBeGreaterThan(0)
  expect(second).toBeGreaterThan(0)
  expect(second).toBeLessThanOrEqual(2147483647)
  expect(first).not.toBe(second)
})
