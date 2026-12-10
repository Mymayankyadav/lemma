import assert from 'node:assert/strict'
import {openReaderDb} from './fixtures/reader.mjs'
import {readCalendarOverlaps} from '../../../supabase/functions/mcp/tools/calendar-read.ts'
import {randomUUID} from 'node:crypto'
const f=await openReaderDb(process.env.NOTIF_TEST_DATABASE_URL)
try{
 const {owner}=await f.student('calendar-week')
 const create=async(title,start,end,extra={})=>{
  const c={schemaVersion:1,operationId:randomUUID(),resource:'calendar_blocks',operation:'create',patch:{title,kind:'busy',time_zone:'UTC',starts_at:start,ends_at:end,...extra}}
  const r=await f.as(owner,()=>f.value('select public.study_command($1) value',[JSON.stringify(c)]))
  if(r.status!=='ok')throw Error(JSON.stringify(r));return r.changed[0].id
 }
 const rule={firstDate:'2026-12-07',lastDate:'2026-12-21',weekdays:[1],start:{time:'12:00'},end:{time:'13:00'}}
 const series=await create('Weekly seminar','2026-12-07T12:00Z','2026-12-07T13:00Z',{weekly_rule:rule})
 const dates=['2026-12-07','2026-12-14']
 for(const date of dates)await create('One-off study '+date,date+'T12:30Z',date+'T13:30Z')
 const tables=new Set(['calendar_blocks','study_intervals','overlap_acknowledgements'])
 const columns=new Set('id title kind status starts_at ends_at version entry_id started_at ended_at user_id participants disposition weekly_rule'.split(' '))
 const db={rpc:async(name,args)=>{
  assert.equal(name,'mcp_recurring_overlap_blocks')
  const data=await f.as(null,()=>f.q('select * from public.mcp_recurring_overlap_blocks($1,$2,$3)',[args.p_user,args.p_start,args.p_end]),'service_role')
  return {data,error:null}
 },from:t=>{
  if(!tables.has(t))throw Error(t);let select,order,filters=[],vals=[]
  const test=(k,op,v)=>{if(!columns.has(k))throw Error(k);vals.push(v);filters.push(k+' '+op+' $'+vals.length);return chain}
  const chain={is:(k,v)=>{assert.equal(k,'weekly_rule');assert.equal(v,null);filters.push('weekly_rule is null');return chain},select:s=>{select=s.split(',');if(!select.every(k=>columns.has(k)))throw Error(s);return chain},eq:(k,v)=>test(k,'=',v),neq:(k,v)=>test(k,'<>',v),lt:(k,v)=>test(k,'<',v),gt:(k,v)=>test(k,'>',v),order:k=>{if(!columns.has(k))throw Error(k);order=k;return chain},limit:async n=>({data:await f.q('select '+select.join(',')+' from '+t+' where '+filters.join(' and ')+(order?' order by '+order:'')+' limit $'+(vals.length+1),[...vals,n]),error:null})}
  return chain
 }}
 const overlaps=async(date)=>JSON.parse(await readCalendarOverlaps({db,userId:owner},{start:date+'T12:00:00Z',end:date+'T14:00:00Z'}))
 for(const date of dates){
  const read=await overlaps(date)
  console.log(date,read.blocks.map(x=>x.title),read.overlaps.map(x=>x.minutes))
  assert.deepEqual(read.overlaps.map(x=>x.minutes),[30],date)
  assert.equal(read.unacknowledged,1)
 }
 await f.q("insert into calendar_occurrence_changes(user_id,series_id,original_date,original_zone,revision,kind) values($1,$2,'2026-12-14','UTC',1,'cancel')",[owner,series])
 assert.equal((await overlaps('2026-12-14')).overlaps.length,0)
 await f.q("insert into calendar_occurrence_changes(user_id,series_id,original_date,original_zone,revision,kind,starts_local,ends_local) values($1,$2,'2026-12-14','UTC',2,'move','2026-12-15 12:00','2026-12-15 13:00')",[owner,series])
 await create('Make-up study','2026-12-15T12:10Z','2026-12-15T12:40Z')
 assert.equal((await overlaps('2026-12-14')).overlaps.length,0)
 assert.deepEqual((await overlaps('2026-12-15')).overlaps.map(x=>x.minutes),[30])

 const readRange=async(start,end)=>JSON.parse(await readCalendarOverlaps({db,userId:owner},{start,end}))
 const dstRule={firstDate:'2026-03-01',lastDate:'2026-03-15',weekdays:[0],start:{time:'02:30'},end:{time:'03:30'}}
 const dst=await create('Sunday across DST','2026-03-01T07:30Z','2026-03-01T08:30Z',
  {time_zone:'America/New_York',weekly_rule:dstRule})
 await create('Tuesday A','2026-03-10T16:00Z','2026-03-10T17:00Z')
 await create('Tuesday B','2026-03-10T16:30Z','2026-03-10T17:30Z')
 const tuesday=await readRange('2026-03-10T16:00:00Z','2026-03-10T18:00:00Z')
 assert.deepEqual(tuesday.overlaps.map(x=>x.minutes),[30],
  'an unrelated nonexistent Sunday time must not suppress the Tuesday conflict')
 await assert.rejects(()=>readRange('2026-03-08T06:00:00Z','2026-03-08T09:00:00Z'),
  /Unresolvable recurring calendar block/,'an unresolved occurrence in the requested range remains explicit')
 await f.q("insert into calendar_occurrence_changes(user_id,series_id,original_date,original_zone,revision,kind,starts_local,ends_local) values($1,$2,'2026-03-08','America/New_York',1,'move','2026-03-10 12:15','2026-03-10 12:45')",[owner,dst])
 const repaired=await readRange('2026-03-10T16:00:00Z','2026-03-10T18:00:00Z')
 assert.deepEqual(repaired.overlaps.filter(x=>x.between.some(y=>y.id===dst)).map(x=>x.minutes).sort((a,b)=>a-b),[15,30],
  'moving the original gap occurrence into the range preserves its two actual conflicts')
 await f.q("insert into calendar_occurrence_changes(user_id,series_id,original_date,original_zone,revision,kind,starts_local,ends_local) values($1,$2,'2026-03-01','America/New_York',1,'move','2026-03-10 13:00','2026-03-10 13:15')",[owner,dst])
 const moved=await readRange('2026-03-10T16:00:00Z','2026-03-10T18:00:00Z')
 assert.equal(moved.blocks.filter(x=>x.id===dst).length,2,
  'a moved occurrence is retained even when its original date is outside the lookback')
 const overnight=await create('Saturday overnight','2026-03-15T03:30Z','2026-03-15T04:30Z',
  {time_zone:'America/New_York',weekly_rule:{firstDate:'2026-03-14',lastDate:'2026-03-21',weekdays:[6],start:{time:'23:30'},end:{time:'00:30'}}})
 await create('Sunday early','2026-03-15T04:00Z','2026-03-15T04:15Z')
 const morning=await readRange('2026-03-15T04:00:00Z','2026-03-15T05:00:00Z')
 assert(morning.blocks.some(x=>x.id===overnight),'overnight starts on the previous original date')
 assert.deepEqual(morning.overlaps.map(x=>x.minutes),[15])


 const ackSeries=await create('Acknowledged recurring class','2026-04-06T12:00Z','2026-04-06T13:00Z',
  {weekly_rule:{firstDate:'2026-04-06',lastDate:'2026-04-13',weekdays:[1],start:{time:'12:00'},end:{time:'13:00'}}})
 const ackBlock=await create('Acknowledged one-off','2026-04-06T12:00Z','2026-04-06T13:00Z')
 await f.q("insert into overlap_acknowledgements(user_id,participants,starts_at,ends_at,disposition) values($1,$2,'2026-04-06T12:00Z','2026-04-06T13:00Z','keep_both')",
  [owner,JSON.stringify([{kind:'block',id:ackSeries,version:1},{kind:'block',id:ackBlock,version:1}])])
 const acknowledged=await readRange('2026-04-06T12:00:00Z','2026-04-06T14:00:00Z')
 assert.equal(acknowledged.overlaps.length,1)
 assert.equal(acknowledged.overlaps[0].acknowledged,true,'the saved series/one-off acknowledgement remains valid')
 await f.q("insert into calendar_occurrence_changes(user_id,series_id,original_date,original_zone,revision,kind,starts_local,ends_local) values($1,$2,'2026-04-13','UTC',1,'move','2026-04-06 12:15','2026-04-06 12:45')",[owner,ackSeries])
 const selfCollision=await readRange('2026-04-06T12:00:00Z','2026-04-06T14:00:00Z')
 const sameSeries=selfCollision.overlaps.find(x=>x.between.every(p=>p.id===ackSeries))
 assert(sameSeries,'moving another occurrence onto the original exposes a same-series collision')
 assert.equal(sameSeries.acknowledged,false,'one acknowledgement participant cannot satisfy both overlapping occurrences')
 assert.equal(selfCollision.unacknowledged,1)
 assert(selfCollision.overlaps.filter(x=>x.between.some(p=>p.id===ackBlock)).every(x=>x.acknowledged),
  'distinct series/one-off participant matches remain acknowledged')

 console.log('PASS weekly repeats, moves, cancellation, DST relevance and overnight overlaps')
}finally{await f.db.close()}
