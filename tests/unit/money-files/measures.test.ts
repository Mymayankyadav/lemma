import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {publishAuth} from '../../../src/data/authBoundary'
import {approveMoney, listMoneyMeasures, previewMoney, type MoneyHost, type MoneyScope, type MoneySource} from '../../../src/data/money/measures'
import {project, type Aggregate} from '../../../src/data/money/measures/project'

const fake = vi.hoisted(() => ({flags:new Set<string>(), rpc:vi.fn(), session:vi.fn()}))
vi.mock('../../../src/flags',()=>({isFlagOn:(name:string)=>fake.flags.has(name)}))
vi.mock('../../../src/data/mode',()=>({getMode:()=>'live'}))
vi.mock('../../../src/data/money/session',()=>({getMoneyOwnerSession:fake.session}))

const scope: MoneyScope = {
  purpose:'widget', placement:'money', binding:'b'.repeat(64), measure_id:'money.available',
  alias:'cash',unit:'minor_inr',start_on:'2026-12-14',end_on:'2026-12-21',window:'week',zone:'Asia/Kolkata',
}
const now = Date.parse('2026-12-20T10:00:00Z')
const total = (s:MoneyScope, extra:Partial<Aggregate> = {}):Aggregate =>
  ({owner:'first',scope:s,asOf:now,coverage:'complete',revision:'r1',...extra})
const sample = (id:MoneyScope['measure_id'], fields:Partial<Aggregate>) => {
  const selected = {...scope,measure_id:id}
  return project(selected,'first','r1',total(selected,fields),now)
}

describe('Money projection vectors in minor units',()=>{
  it('keeps a debit in a later snapshot only once and omits incomplete cash',()=>{
    expect(sample('money.available',{availableMinor:1880000-950000-500000})).toMatchObject({value:430000})
    for (const availableMinor of [430000-18600,411400]) {
      expect(sample('money.available',{availableMinor})).toMatchObject({value:411400})
    }
    expect(sample('money.available',{})).toMatchObject({coverage:'partial',text:'Check inputs'})
    expect(sample('money.available',{})).not.toHaveProperty('value')
    expect(sample('money.available',{availableMinor:-1})).toMatchObject({value:-1,text:expect.stringContaining('-₹0.01')})
    expect(sample('money.available',{availableMinor:Number.MAX_SAFE_INTEGER}).text).toContain('.91 · As of')
  })
  it('distinguishes quotes, missing cost, unmatured principal and spendable cash',()=>{
    const portfolio = {marketValueMinor:8460000,costBasisMinor:8000000}
    expect(sample('money.portfolio',portfolio)).toMatchObject({value:8460000})
    expect(sample('money.unrealised',portfolio)).toMatchObject({value:460000})
    expect(sample('money.unrealised',{marketValueMinor:8460000})).toMatchObject({text:'Add cost to see this'})
    expect(sample('money.maturity',{maturityMinor:2500000})).toMatchObject({value:2500000})
    expect(sample('money.available',{maturityMinor:2500000,availableMinor:0})).toMatchObject({value:0})
  })
  it('separates recorded interest from eligible, uncredited estimates',()=>{
    expect(sample('money.estimate',{estimateMinor:100+120+120,eligible:true})).toMatchObject({value:340})
    expect(sample('money.estimate',{estimateMinor:340,eligible:false})).not.toHaveProperty('value')
    const posted = {estimateMinor:0,eligible:true,recordedInterestMinor:340}
    expect(sample('money.estimate',posted)).toMatchObject({value:0})
    expect(sample('money.interest',posted)).toMatchObject({value:340})
  })
  it('does not expose any private field on permitted readings',()=>{
    const a = {...total(scope,{availableMinor:430000,excluded:['deposits','investments']}),
      evidence:'private',handle:'native',session:'secret',entry:'private'}
    const r = project(scope,'first','r1',a,now)
    expect(r.stamp).toMatchObject({as_of:'2026-12-20T10:00:00.000Z',coverage:'complete',version:1,zone:scope.zone,
      start_on:scope.start_on,end_on:scope.end_on,unit:'minor_inr',exclusions:['investments','deposits']})
    expect(r.text).toContain('Excludes investments, deposits')
    expect(JSON.stringify(r)).not.toMatch(/private|owner|native|secret|session|binding|evidence/)
  })
  it.each([{owner:'second'},{scope:{...scope,binding:'c'.repeat(64)}},{scope:{...scope,placement:'search'}},
    {scope:{...scope,start_on:'2026-12-15'}},{revision:'r2'},{asOf:now+1},{coverage:'stale'},
    {coverage:'partial'},{availableMinor:0.25}])('withholds stale, changed and incomplete sources (%#)',fields=>{
    expect(project(scope,'first','r1',total(scope,{availableMinor:430000,...fields} as Partial<Aggregate>),now))
      .not.toHaveProperty('value')
  })
})

function fixture() {
  let visible = true, rev = 'r1', invalidate = ()=>{}
  const source:MoneySource = {
    revision:()=>rev,
    read:vi.fn(async(_,s)=>total(s,{availableMinor:430000,stockServings:4,personalGoalCount:2})),
    subscribe(fn) { invalidate=fn; return ()=>{invalidate=()=>{}} },
  }
  const pin = new AbortController()
  const host:MoneyHost = {current:()=>true,moneyVisible:()=>visible,signal:pin.signal,
    unmount:vi.fn(),sources:{totals:source,stock:source,terms:source}}
  const approve = (s:MoneyScope=scope)=>approveMoney(s,Date.now()+30_000,host)
  return {source,host,pin,approve,hide:()=>{visible=false},stale:()=>{rev='r2'},notify:()=>invalidate()}
}
beforeEach(()=>{
  publishAuth({id:'first'})
  fake.flags = new Set(['habitGoals','moneyWorkspace','money','moneyTerms','moneyInvest','moneySupplies'])
  fake.session.mockResolvedValue({owner:'first',sessionId:'session',client:{rpc:fake.rpc},assertCurrent:()=>{}})
  fake.rpc.mockImplementation(async (name:string)=>({data:name==='money_widget_approve' ? 'grant' :
    name==='habit_remove_measure' ? true : {coverage:'approved'}}))
})
afterEach(()=>{publishAuth(null); vi.restoreAllMocks(); vi.clearAllMocks()})

describe('live Money host',()=>{
  it('uses previews without discovery reads or account lookup',()=>{
    expect(previewMoney('money.available')).toEqual({label:'Preview',text:'Preview · ₹4,300.00',value:430000,unit:'minor_inr'})
    expect(previewMoney('money.expense').value).toBe(16000)
    expect(previewMoney('money.stock').value).toBe(2)
    expect(previewMoney('money.goal').value).toBe(1)
    expect(listMoneyMeasures().map(s=>s.measure_id)).toEqual(['money.expense'])
    expect(fake.session).not.toHaveBeenCalled()
  })
  it.each(['money','moneyWorkspace','habitGoals'])('fails closed with %s off',async flag=>{
    fake.flags.delete(flag)
    expect(await fixture().approve()).toBeNull()
    expect(fake.rpc).not.toHaveBeenCalled()
  })
  it('does not use a legacy expense grant to bypass the Money widget host',async()=>{
    const {approveMeasure}=await import('../../../src/data/habits')
    const request={...scope,measure_id:'money.expense',placement:'tutor'} as const
    expect((await approveMeasure(request,Date.now()+10_000,{moneyVisible:()=>true})).approved).toBe(false)
    expect(fake.rpc).not.toHaveBeenCalled()
  })
  it('unmounts on expiry without any further user action',async()=>{
    vi.useFakeTimers()
    try {
      const f=fixture(), a=await f.approve()
      await vi.advanceTimersByTimeAsync(30_000)
      expect(f.host.unmount).toHaveBeenCalledOnce()
      expect(await a!.read()).toMatchObject({text:'Access removed'})
      expect(f.source.read).not.toHaveBeenCalled()
    } finally { vi.useRealTimers() }
  })
  it('denies future expiry, expired grants, bad units and missing capabilities',async()=>{
    const {host,approve}=fixture()
    expect(await approveMoney(scope,Date.now()-1,host)).toBeNull()
    expect(await approveMoney(scope,Date.now()+300_000,host)).toBeNull()
    expect(await approve({...scope,unit:'count'})).toBeNull()
    expect(await approveMoney(scope,Date.now()+10_000,{...host,sources:{}})).toBeNull()
    expect(fake.rpc).not.toHaveBeenCalled()
  })
  it('checks each placement before and after a provider and removes just one grant',async()=>{
    const {approve}=fixture()
    const a = await approve(), b = await approve({...scope,placement:'search'})
    expect(await a!.read()).toMatchObject({value:430000})
    expect(await b!.read()).toMatchObject({value:430000})
    expect(fake.rpc.mock.calls.filter(([n])=>n==='money_widget_read').map(([,p])=>p.p_scope.placement))
      .toEqual(['money','money','search','search'])
    expect(await a!.remove()).toBe(true)
    expect(await a!.read()).toMatchObject({coverage:'denied',text:'Access removed'})
    expect(await b!.read()).toMatchObject({value:430000})
  })
  it('unmounts when the source changes before the next read',async()=>{
    const f=fixture(), a=await f.approve()
    expect(await a!.read()).toMatchObject({value:430000})
    f.notify()
    expect(f.host.unmount).toHaveBeenCalledTimes(1)
    expect(await a!.read()).toMatchObject({text:'Access removed'})
  })
  it.each(['lock','revoke','owner','revision','flag'])('discards an in-flight response on %s loss',async change=>{
    const f=fixture(), a=await f.approve()
    vi.mocked(f.source.read).mockImplementationOnce(async()=>{
      if (change==='owner') publishAuth({id:'second'})
      if (change==='lock') f.hide()
      if (change==='revision') f.stale()
      if (change==='flag') fake.flags.delete('moneyWorkspace')
      if (change==='revoke') fake.rpc.mockResolvedValueOnce({data:{coverage:'denied'}})
      return total(scope,{availableMinor:430000})
    })
    const result=await a!.read()
    expect(result).not.toHaveProperty('value')
    expect(JSON.stringify(result)).not.toContain('430000')
    expect(f.host.unmount).toHaveBeenCalledTimes(1)
  })
  it('falls back to text if an observation cannot be read',async()=>{
    const f=fixture(), a=await f.approve()
    vi.mocked(f.source.read).mockRejectedValueOnce(new Error('private diagnostic'))
    const result=await a!.read()
    expect(result).toMatchObject({coverage:'unavailable',text:'Check inputs'})
    expect(JSON.stringify(result)).not.toMatch(/diagnostic|value/)
  })
  it('does not call a source once hidden or revoked',async()=>{
    const f=fixture(), a=await f.approve()
    f.hide()
    expect(await a!.read()).toMatchObject({text:'Amount hidden'})
    expect(f.source.read).not.toHaveBeenCalled()
    const g=fixture(), b=await g.approve()
    fake.rpc.mockResolvedValueOnce({data:{coverage:'denied'}})
    expect(await b!.read()).toMatchObject({text:'Access removed'})
    expect(g.source.read).not.toHaveBeenCalled()
  })
  it.each([[16000,18600,34600],[112000,18600,130600]])('uses the posted expense total only once',async(start,payment,expected)=>{
    const f=fixture(), a=await f.approve({...scope,measure_id:'money.expense'})
    for(let i=0;i<2;i++){
      fake.rpc.mockResolvedValueOnce({data:{coverage:'complete',value:start+payment,unit:'minor_inr',version:'v1',as_of:Date.now()}})
      expect(await a!.read()).toMatchObject({value:expected})
    }
    expect(f.source.read).not.toHaveBeenCalled()
  })
  it.each([['money.stock',4],['money.goal',2]] as const)('limits %s to the approved count',async(id,value)=>{
    const f=fixture(),a=await f.approve({...scope,measure_id:id,unit:'count'})
    expect(await a!.read()).toMatchObject({value,stamp:{unit:'count'}})
    fake.flags.delete('moneySupplies')
    expect(await a!.read()).not.toHaveProperty('value')
  })
})

const stockApi = vi.hoisted(()=>({stockActivity:vi.fn()}))
vi.mock('../../../src/data/money/api',()=>({getMoneyApi:()=>stockApi}))
it('adapts L100 confirmed servings, excludes shared and wasted use from the personal total',async()=>{
  const {stockSource}=await import('../../../src/data/money/measures/stock')
  const {servingGoal}=await import('../../../src/data/money/stockUsage')
  const pack={packQuantity:1,servingsPerPack:1}
  const rule=await servingGoal('item',scope.zone,'2026-12-17',pack,'gte',1)
  const selected={owner:'first',itemId:'item',itemVersion:2,goalId:rule.id,goalVersion:1,binding:scope.binding}
  const stock=stockSource({selected:()=>selected,subscribe:()=>()=>{}})
  const rows=['purchase','personal','household','waste'].map((kind,i)=>({
    id:'fact'+i,revision:1,on:'2026-12-17',kind,quantity:i ? 1 : 5,
    ...(i===1 ? {goalId:rule.id} : {}),
  }))
  stockApi.stockActivity.mockResolvedValue({version:2,rows,snooze:null,goal:{rule,alias:'servings',size:pack},affected:[]})
  const host={...fixture().host,sources:{stock}}
  const read=async(id:'money.goal'|'money.stock', window:MoneyScope=scope)=>{
    const a=await approveMoney({...window,measure_id:id,unit:'count'},Date.now()+30_000,host)
    return a!.read()
  }
  expect(await read('money.stock')).toMatchObject({value:2})
  expect(await read('money.goal')).toMatchObject({value:1})
  expect(await read('money.goal',{...scope,window:'day',start_on:'2026-12-20'})).not.toHaveProperty('value')
  selected.itemVersion=3
  expect(await read('money.stock')).not.toHaveProperty('value')
})

it('uses trusted L99 cash, asset and maturity projections, with exact civil coverage',async()=>{
  const {workspaceSource}=await import('../../../src/data/money/measures/workspace')
  const {emptyMoneySnapshot}=await import('../../../src/data/money/persona')
  const today='2026-12-16',at=today+'T03:50:00Z'
  const snapshot=emptyMoneySnapshot('live',at)
  snapshot.settings.timeZone=scope.zone
  snapshot.settings.reserveMinor=500_000
  const account={id:'cash-account',label:'Private bank',version:1,mask:'0042',kind:'bank',currency:'INR',
    balanceMinor:1_880_000,availableMinor:1_880_000,includeInAvailable:true,liquidity:'instant',grade:'confirmed',
    archived:false,balanceSource:'statement',balanceIncludesEntries:false,coverage:'statement',asOf:at} as const
  snapshot.accounts=[account,{...account,id:'fd',kind:'fd',balanceMinor:2_500_000,availableMinor:2_500_000,liquidity:'locked'}]
  const asset={id:'fund',accountId:'broker',version:1,instrumentId:'index',label:'Index fund',kind:'mutual_fund',
    assetClass:'equity',units:'1',price:'84600',valueMinor:8_460_000,costMinor:8_000_000,grade:'confirmed',asOf:at} as const
  snapshot.holdings=[asset,{...asset,id:'deposit',kind:'fd',accountId:'fd',costMinor:2_500_000,
    valueMinor:2_500_000,lockedUntil:'2026-12-15'}]
  // Entries of a live snapshot start with the month, so the server says what a deposit has repaid.
  snapshot.totals={holds:[],deposits:[snapshot.holdings[1]],repaid:[{accountId:'fd',amountMinor:0}],
    portfolio:{holdings:1,valueMinor:8_460_000,costMinor:8_000_000,asOf:at,stale:false}}
  const bill={id:'bill',version:1,accountId:'cash-account',amountMinor:950_000,dueOn:'2026-12-20',
    kind:'bill',label:'Rent',grade:'confirmed',status:'scheduled',autopay:true,seriesId:null} as const
  const state={owner:'first',binding:scope.binding,snapshot,today,zone:scope.zone,
    commitments:{needs:[bill],other:[],incomplete:false},hidden:false,locked:false}
  const totals=workspaceSource({current:()=>state,subscribe:()=>()=>{}})
  const host={...fixture().host,sources:{totals}}
  const read=async(measure_id:MoneyScope['measure_id'],start_on=today)=>{
    const cash=measure_id==='money.available'
    const access=await approveMoney({...scope,measure_id,start_on,window:cash?'rolling':'day',
      end_on:cash?'2026-12-21':'2026-12-17'},Date.now()+30_000,host)
    return access!.read()
  }
  expect(await read('money.available')).toMatchObject({value:430000})
  expect(await read('money.available','2026-12-15')).not.toHaveProperty('value')
  expect(await read('money.portfolio')).toMatchObject({value:8460000})
  expect(await read('money.unrealised')).toMatchObject({value:460000})
  expect(await read('money.maturity')).toMatchObject({value:0})
  const {totals:complete}=snapshot
  delete snapshot.totals
  expect(await read('money.maturity')).toMatchObject({text:'Check inputs'})
  snapshot.totals=complete
  expect(JSON.stringify(await read('money.available'))).not.toMatch(/Private bank|Rent|cash-account|0042|live:0/)
  state.commitments.incomplete=true
  expect(await read('money.available')).not.toHaveProperty('value')
  const a=await approveMoney({...scope,window:'rolling',start_on:today},Date.now()+30_000,host)
  state.locked=true
  expect(await a!.read()).toMatchObject({text:'Amount hidden'})
})

it('adapts the exact L101 dated product inputs, withholding gaps and consumed estimates',async()=>{
  const {termsSource}=await import('../../../src/data/money/measures/terms')
  const make=(n:number,from:string,ratePpm:number)=>({
    id:String(n),revision:n,accountId:'savings',approvedAt:'2026-12-16T00:00:00Z',
    rule:{issuer:'River',product:'Personal savings',page:3,documentOn:'2026-12-01',retrievedOn:'2026-12-03',
      from,until:null,validThrough:null,eligibility:'closing' as const,method:'whole' as const,
      cadence:'quarterly' as const,dayCount:'actual/365' as const,rounding:'daily' as const,
      slabs:[{lowerMinor:0,ratePpm}],replaces:n===1?[]:['1']},
  })
  const state={owner:'first',binding:scope.binding,zone:scope.zone,currency:'INR' as const,version:1,asOf:now,
    input:{accountId:'savings',asOf:'2026-12-16',closedOn:null,credits:[] as {on:string;amountMinor:number}[],
      days:[14,15,16].map(n=>({on:'2026-12-'+n,closingMinor:1_000_000 as number|null,principalMinor:null}))},
    history:[make(1,'2026-12-01',36500),make(2,'2026-12-15',43800)],creditsComplete:true}
  const terms=termsSource({current:()=>state,subscribe:()=>()=>{}})
  const host={...fixture().host,sources:{terms}}
  const read=async(measure_id:MoneyScope['measure_id'])=>{
    const access=await approveMoney({...scope,measure_id,window:'rolling',end_on:'2026-12-17'},Date.now()+30_000,host)
    return access!.read()
  }
  expect(await read('money.estimate')).toMatchObject({value:340})
  expect(JSON.stringify(await read('money.estimate'))).not.toMatch(/River|savings|closing|ratePpm|accountId/)
  state.input.credits.push({on:'2026-12-16',amountMinor:340})
  state.version++
  expect(await read('money.interest')).toMatchObject({value:340})
  expect(await read('money.estimate')).toMatchObject({value:0})
  state.input.days[1].closingMinor=null
  state.version++
  expect(await read('money.estimate')).not.toHaveProperty('value')
  state.creditsComplete=false
  expect(await read('money.interest')).not.toHaveProperty('value')
})
