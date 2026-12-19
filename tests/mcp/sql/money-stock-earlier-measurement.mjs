import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {openReaderDb} from './fixtures/reader.mjs'
import {estimateLevelStock} from '../../../supabase/functions/money-engine/stock.ts'
const f=await openReaderDb(process.env.NOTIF_TEST_DATABASE_URL)
try{
 const {owner}=await f.student('backfill');const item=randomUUID();
 const day=await f.value('select lemma_money.owner_day($1)::text value',[owner])
 const date=offset=>new Date(Date.parse(day+'T12:00:00Z')-offset*86400000).toISOString().slice(0,10)
 let version=0
 async function command(op,patch){
  const result=await f.as(owner,()=>f.value('select money_command($1) value',[{resource:'supply_items',operation:op,schemaVersion:1,operationId:randomUUID(),target:{id:item},expectedVersion:version,patch}]))
  assert.equal(result.status,'applied',JSON.stringify(result));version++
 }
 async function process(phase){
  await f.q('select lemma_money.enqueue_insights($1)',[owner]);
  await f.q("update money_jobs set not_before=now()-interval '1 second' where user_id=$1 and kind='insights'",[owner]);
  const lease=randomUUID();let job;
  for(let n=0;n<135;n++){
   job=await f.as(null,()=>f.value('select money_insights_claim($1) value',[lease]),'service_role')
   if(job?.owner===owner||!job)break;
  }
  assert.equal(job?.owner,owner)
  const inputs=await f.as(null,()=>f.value('select money_supply_level_inputs($1,$2) value',[job.id,lease]),'service_role')
  const input=inputs.find(x=>x.id===item);assert(input)
  const sourceOn=await f.value('select observed_on::text value from supply_observations where id=$1',[input.sourceId])
  const estimate=estimateLevelStock(input)
  const saved=await f.as(null,()=>f.value('select money_supply_level_store($1,$2,$3,$4) value',[job.id,lease,day,JSON.stringify(estimate?[estimate]:[])]),'service_role')
  const snapshot=await f.as(owner,()=>f.value('select money_snapshot() value'))
  const visible=snapshot.supplies.find(x=>x.id===item);assert(visible)
  assert.equal(input.events.length,80,phase+' retains the bounded calculation window');
  assert(estimate&&saved===1,phase+' must produce and store a current estimate');
  if(phase==='append earlier measurement'){
    assert.equal(input.sourceOn,sourceOn,'the independent freshness marker carries its effective date');
    assert(!input.events.some(event=>event.id===input.sourceId),'the calculation keeps all 80 more recent dates');
    assert.equal(estimateLevelStock({...input,sourceOn:input.events[0].on}),null,'an absent source on the boundary day is not older than the window');
    assert.equal(estimateLevelStock({...input,sourceOn:undefined}),null,'a marker absent from history needs trusted boundary metadata');
  }
  assert(input.events.every((event,index)=>!index||input.events[index-1].on<=event.on),phase+' preserves chronological order');
  assert(estimate&&saved===1,phase+' produces and stores a current estimate');
  assert.equal(visible.grade,'estimated',phase+' retains the current stock grade');
  assert(visible.levelEstimate?.runout&&Number(visible.estimatedQuantity)>0,phase+' retains a usable runout range and stock quantity');
  await f.q("update money_jobs set status='done',lease_id=null,lease_until=null where user_id=$1 and status='running'",[owner])
 }
 await command('create',{label:'Lab notebook stock',area:'Desk',unit:'sheets',dailyRate:'1',reorderAt:'2'})
 for(let i=79;i>=0;i--)await command('observe',{kind:'level',...(i===79?{quantity:'100'}:{levelState:'enough'}),observedOn:date(i)})
 await process('80 chronological level measurements')
 await command('observe',{kind:'level',levelState:'enough',observedOn:date(80)})
 await process('append earlier measurement')
 await command('observe',{kind:'level',quantity:'40',observedOn:date(0)})
 await command('observe',{kind:'level',levelState:'enough',observedOn:date(0)})
 await process('append current measurement')
 console.log('PASS normal capped history, older backfill and current observation all produce current owner-visible stock estimates');
}finally{await f.db.close()}
