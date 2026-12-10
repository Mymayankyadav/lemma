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
 console.log('PASS weekly repeats, cancellation, later moved occurrence and ordinary blocks')
}finally{await f.db.close()}
