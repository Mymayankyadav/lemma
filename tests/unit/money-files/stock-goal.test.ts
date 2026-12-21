import { describe, expect, it } from 'vitest'
import { revision } from '../../../src/habits/rules'
import type { SupplyItem } from '../../../src/data/money/contract'
import { createDemoMoneyApi } from '../../../src/data/money/demo'
import { moneyId, MONEY_PERSONA_AS_OF } from '../../../src/data/money/persona'
import { applyLocalStock, localActivity, type LocalActivity, type StockCommand } from '../../../src/data/money/stockActivity'
import { correctedWeeks, servingGoal, refillDue, servings, stockForecast, stockSummary, usagePeriod,
  type UsageFact, type UsageHistory } from '../../../src/data/money/stockUsage'

const day = '2026-12-17', pack = {packQuantity: 1, servingsPerPack: 1}
const fact = (id: string, kind: UsageFact['kind'], quantity: number, patch: Partial<UsageFact> = {}): UsageFact =>
  ({on: day, id, kind, quantity, revision: 1, ...patch})
const buy = fact('a', 'purchase', 5, {entryId: 'expense_a'})
const personal = fact('b', 'personal', 1, {stockOn:day,goalId: 'servings'})
const shared = fact('c', 'household', 1)
const waste = fact('d', 'waste', 1)
const rows = [buy, personal, shared, waste]
const today = Date.parse('2026-12-26T12:00:00Z')
const rule = revision({id: 'servings', version: 1, effectiveOn: '2026-12-01', paused: false,
  cycle: {kind: 'week', startsOn: 1}, coverage: 'complete', zone: 'Asia/Kolkata', rolloverHour: 0,
  eligibleDays: [0,1,2,3,4,5,6], streak: 'off',
  bindings: [{alias: 'ate', digest: 'a'.repeat(64), measure: 'manual.checkins', mode: 'total'}],
  condition: {op: 'count', alias: 'ate', unit: 'count', compare: 'gte', target: 1}})
const goal = {rule, alias: 'ate', size: pack}
const signal = new AbortController().signal
const history = (events: readonly UsageFact[], version = '1'): UsageHistory => ({rows: events, version, asOf: today})
const milk: Pick<SupplyItem, 'dailyRate'|'reorderAt'|'expiresOn'|'unit'|'grade'> =
  {dailyRate: 300, reorderAt: 300, expiresOn: null, unit: 'ml', grade: 'reported'}

describe('OS-L100 stock and goal observations', () => {
  it('counts one shared pack, with only confirmed personal servings reaching the goal', async () => {
    expect(stockSummary(rows, day, pack)).toMatchObject({bought: 5, personal: 1, shared: 1, wasted: 1, inStock: 2, personalServings: 1})
    const more = [...rows, {...personal, id: 'e'}]
    expect(stockSummary(more, day, pack)).toMatchObject({inStock: 1, personalServings: 2})
    expect((await usagePeriod(goal,day,today,signal,()=>history(more))).count).toBe(2)
    const undo = [...more, {...more[4], revision: 2, voided: true}]
    expect(stockSummary(undo, day, pack)).toMatchObject({inStock: 2, personalServings: 1, bought: 5})
    expect((await usagePeriod(goal,day,today,signal,()=>history(undo,'2'))).count).toBe(1)
  })
  it('deduplicates a linked expense and never infers personal use from a loss or count', async () => {
    const historyRows = [buy, {...buy, id:'again'}, fact('lost','lost',1), fact('count','count',2)]
    expect(stockSummary(historyRows,day,pack)).toMatchObject({bought: 5, inStock: 2, personalServings: 0, lost: 1})
    expect((await usagePeriod(goal,day,today,signal,()=>history(historyRows))).result.status).toBe('missed')
    expect(()=>stockSummary([buy,{...buy,id:'again',quantity:8}],day,pack)).toThrow()
  })
  it('keeps an unknown conversion and an unquantified level unknown', async () => {
    expect(stockSummary([buy], day, null).personalServings).toBeNull()
    expect(stockSummary([buy,{...buy,id:'level',entryId:undefined,kind:'level',quantity:null}],day,pack).remaining).toBeNull()
    expect(servings(150, {packQuantity: 300, servingsPerPack: 2})).toBe(1)
    expect(servings(175, {packQuantity: 300, servingsPerPack: 2})).toBeNull()
    const unknown = await usagePeriod({...goal,size:null}, day,today,signal,()=>history(rows))
    expect(unknown.count).toBeNull()
    expect(unknown.result.status).toBe('unknown')
  })
  it('keeps an unmeasured shelf unknown until another count and rejects malformed corrections', () => {
    const uncertain={...fact('level','level',0),quantity:null}
    expect(stockSummary([uncertain,buy],day,pack).remaining).toBeNull()
    expect(stockSummary([uncertain,buy,fact('stock','count',4)],day,pack).remaining).toBe(4)
    expect(stockSummary([buy,{...personal,on:'2027-01-01',stockOn:'2027-01-01'}],day,pack).personalServings).toBe(0)
    expect(()=>stockSummary([personal,{...personal,quantity:2}],day,pack)).toThrow()
    expect(()=>stockSummary([personal,{...personal,revision:2,goalId:'other'}],day,pack)).toThrow()
    expect(()=>stockSummary([{...buy,quantity:-5}],day,pack)).toThrow()
    expect(servings(0.1+0.2,{packQuantity:1,servingsPerPack:10})).toBe(3)
  })
  it('uses only a confirmed serving for the owner-selected weekly rule', async () => {
    const defined=await servingGoal('supply','Asia/Kolkata',day,pack,'lte',1)
    const selected={rule:defined,alias:'servings',size:pack}
    const unrelated=await usagePeriod(selected,day,today,signal,()=>history(rows))
    expect(unrelated.count).toBe(0)
    const matched=await usagePeriod(selected,day,today,signal,()=>history([...rows,{...personal,id:'picked',goalId:defined.id}]))
    expect(matched.count).toBe(1)
    expect(matched.result.status).toBe('met')
    await expect(servingGoal('supply','Asia/Kolkata',day,{packQuantity:1,servingsPerPack:3},'gte',1)).rejects.toThrow()
    const cancelled=new AbortController()
    cancelled.abort()
    expect((await usagePeriod(selected,day,today,cancelled.signal,()=>history(rows))).result.status).toBe('hidden')
  })
  it('keeps local corrections and the goal out of a masked read',()=>{
    const item={id:'stock',version:1,estimatedQuantity:'5'} as SupplyItem
    const journal:LocalActivity={annotations:{},goal}
    const recorded=[{id:'used',on:day,kind:'use',quantity:'1',source:'reported'}] as const
    const delta=(n:number)=>{item.estimatedQuantity=String(Number(item.estimatedQuantity)+n)}
    expect(applyLocalStock(item,journal,day,{kind:'personal',goalId:rule.id},[],()=>'used',delta)).toBe(true)
    expect(applyLocalStock(item,journal,day,{kind:'correct',servingId:'used',on:'2026-12-06'},recorded,()=>'unused',delta)).toBe(true)
    expect(localActivity(item,[...recorded],day,journal,false)).toMatchObject({goal:null,affected:[],rows:[{kind:'household',on:day}]})
    expect(localActivity(item,[...recorded],day,journal,true)).toMatchObject({affected:['2026-12-06'],rows:[{kind:'personal',on:'2026-12-06'}]})
    expect(applyLocalStock(item,journal,day,{kind:'undo',servingId:'used'},recorded,()=>'unused',delta)).toBe(true)
    expect(applyLocalStock(item,journal,day,{kind:'undo',servingId:'used'},recorded,()=>'unused',delta)).toBe(false)
    expect(item.estimatedQuantity).toBe('5')
  })
  it.each([
    {patch: {kind:'count',quantity:'0.5'}, quantity:'0.5', remaining:0.5, grade:'reported'},
    {patch: {kind:'level',levelState:'low'}, quantity:'', remaining:null, grade:'reported'},
    {patch: {kind:'waste',quantity:'0.1'}, quantity:'0.9', remaining:0.9, grade:'estimated'},
  ])('undo respects the later $patch.kind in both the demo shelf and the goal', async ({patch,quantity,remaining,grade}) => {
    const api = createDemoMoneyApi(), id = moneyId(402), observedOn = MONEY_PERSONA_AS_OF.slice(0,10)
    const activity = async () => (await api.stockActivity!(id,true))!
    const write = async (command: StockCommand) =>
      expect(await api.recordStock!(id,(await activity()).version,crypto.randomUUID(),command)).toBe(true)
    const size = {packQuantity:1,servingsPerPack:5}
    const linked = await servingGoal(id,'Asia/Kolkata',observedOn,size,'lte',2)
    const entries = (await api.snapshot()).entries
    await write({kind:'link',...size,rule:linked})
    await write({kind:'personal',goalId:linked.id})
    const logged = await activity()
    const servingId = logged.rows.find(row => row.kind === 'personal')!.id
    expect(stockSummary(logged.rows,observedOn,size)).toMatchObject({remaining:0.8,personalServings:1})
    const receipt = await api.command({schemaVersion:1,resource:'supply_items',operation:'observe',
      operationId:crypto.randomUUID(),target:{id},expectedVersion:logged.version,patch:{...patch,observedOn}})
    expect(receipt.status).toBe('applied')
    await write({kind:'undo',servingId})
    const snapshot = await api.snapshot()
    expect(snapshot.supplies.find(row => row.id === id)).toMatchObject({estimatedQuantity:quantity,grade})
    expect(stockSummary((await activity()).rows,observedOn,size)).toMatchObject({remaining,personalServings:0})
    expect(snapshot.entries).toEqual(entries)
  })
  it('moves a corrected serving between civil weeks without editing the purchase', async () => {
    const first = await usagePeriod(goal,day,today,signal,()=>history(rows))
    expect(first.result.status).toBe('met')
    const prior = '2026-12-13', after = [...rows, {...personal, revision:2, on:prior}]
    expect(correctedWeeks(rule,day,prior)).toEqual(['2026-12-07','2026-12-14'])
    const read = ()=>history(after,'2')
    expect((await usagePeriod(goal,day,today,signal,read)).result.status).toBe('missed')
    expect((await usagePeriod(goal,prior,today,signal,read)).result.status).toBe('met')
    expect(stockSummary(after, day, pack)).toMatchObject({bought:5, inStock:2})
  })
  it('drops a result if permission or revision changes between reads', async () => {
    let n = 0
    const hidden = await usagePeriod(goal,day,today,signal,()=>++n===1?history(rows):null)
    expect(hidden.count).toBeNull()
    expect(hidden.result.status).toBe('hidden')
    const changed = await usagePeriod(goal,day,today,signal,()=>history(rows,String(++n)))
    expect(changed.result.status).toBe('unknown')
    expect(changed.count).toBeNull()
  })
  it('retains daily rate, threshold and expiry independently of serving attribution', () => {
    const estimate = stockForecast(milk, day,600,1000)
    expect(estimate).toMatchObject({daysToEmpty: 2, daysToRefill: 1, text: 'About 2 days left', level:{quantity:600,full:1000,refill:300,unit:'ml'}})
    expect(stockForecast({...milk,expiresOn:'2026-12-18'},day,600,null)).toMatchObject({expiryFirst:true, expiresIn:1,level:null})
    expect(stockForecast({...milk,levelEstimate:{low:550,high:750,runout:{low:1,median:3,high:4}}},day,600,null)).toMatchObject({daysToEmpty:3,range:{low:1,high:4}})
    for (const dailyRate of [0, Number.NaN]) {
      expect(stockForecast({...milk,dailyRate},day,600,null)).toMatchObject({daysToEmpty:null,daysToRefill:null,text:'Not enough use recorded to estimate'})
    }
  })
  it('honors snooze and offers a single refill only at or below the threshold', () => {
    const item = {id:'item-1',reorderAt:300}
    expect(refillDue(item,day,301,[],null)).toBe(false)
    expect(refillDue(item,day,300,[],null)).toBe(true)
    expect(refillDue(item,day,200,[],'2026-12-18')).toBe(false)
    expect(refillDue(item,day,200,[{supplyId:item.id,status:'needed'}],null)).toBe(false)
    expect(refillDue(item,day,200,[{supplyId:item.id,status:'bought'}],day)).toBe(true)
  })
})
