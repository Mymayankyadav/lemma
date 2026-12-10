import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {openReaderDb} from './fixtures/reader.mjs';
import {moneyInsights} from '../../../supabase/functions/money-engine/insights.ts';
// The shared fixture guards native database URLs and also supports local PGlite.
const f=await openReaderDb(process.env.NOTIF_TEST_DATABASE_URL);
try {
 const {owner}=await f.student('stale-money-notice');
 const cmd=async(resource,operation,id,expectedVersion,patch={})=>{
  const result=await f.as(owner,()=>f.value('select money_command($1) value',[
   {schemaVersion:1,operationId:randomUUID(),resource,operation,target:{id},expectedVersion,patch}]));
  assert.equal(result.status,'applied',JSON.stringify(result));return result;
 };
 const service=fn=>f.as(null,fn,'service_role');
 const bank=randomUUID(),entries=[randomUUID(),randomUUID()];
 await cmd('money_accounts','create',bank,0,{label:'Synthetic cash',kind:'bank',openingOn:'2000-01-01',balanceMinor:100000});
 const day=await f.value('select lemma_money.owner_day($1)::text value',[owner]);
 for(let i=0;i<2;i++)await cmd('money_entries','create_manual',entries[i],0,
  {accountId:bank,valueOn:day,amountMinor:-1000,merchantText:'Synthetic bookshop',refText:'receipt-'+i});
 async function publish(){
  await f.q('select lemma_money.enqueue_insights($1)',[owner]);
  await f.q("update money_jobs set not_before=now()-interval '1 second' where user_id=$1 and kind='insights'",[owner]);
  const lease=randomUUID();let input;
  for(let i=0;i<30;i++){input=await service(()=>f.value('select money_insights_claim($1) value',[lease]));
   if(input && input.status!=='superseded')break;}
  assert.equal(input?.owner,owner);
  const suggestions=moneyInsights(input);
  const saved=await service(()=>f.value('select money_insights_save($1,$2,$3,$4) value',
   [input.id,lease,input.watermark,JSON.stringify(suggestions)]));
  assert.equal(saved.status,'done');return suggestions;
 }
 const queue=()=>f.as(owner,()=>f.value('select money_review_queue(5) value'));
 const snapshot=()=>f.as(owner,()=>f.value('select money_snapshot() value'));
 const first=await publish();const duplicate=first.find(x=>x.kind==='duplicate_suspect');assert(duplicate,JSON.stringify(first));
 const review=(await queue()).find(x=>x.kind==='duplicate_suspect');assert(review);
 assert((await snapshot()).notices.some(x=>x.id===review.id));
 await cmd('money_entries','reverse',duplicate.refId,1,{reason:'Duplicate entry entered twice'});
 const second=await publish();assert(!second.some(x=>x.kind==='duplicate_suspect'));
 const current=await queue(),overview=(await snapshot()).notices;
 assert(!current.some(x=>x.id===review.id));
 const persistent=randomUUID();
 await f.q("insert into public.money_review_items(id,user_id,kind,ref_id,label,detail,priority) values($1,$2,'reconcile_difference',$3,'Check broker holding units','Persistent manual review',90)",[persistent,owner,randomUUID()]);
 const refreshed=(await snapshot()).notices;
 assert(refreshed.some(x=>x.id===persistent),'retain non-worker notices without a watermark');
 assert(overview.every(x=>current.some(c=>c.id===x.id)),'worker notices must reference fresh review evidence');
 assert(!overview.some(x=>x.id===review.id));
 // High-priority obsolete or ineligible rows must not consume the five-notice
 // quota. Due open/snoozed rows and durable owner notices remain eligible.
 const tomorrow=await f.value('select (lemma_money.owner_day($1)+1)::text value',[owner]);
 const addNotice=async(status,dueOn,priority,watermark=null)=>{
  const id=randomUUID();
  await f.q(`insert into public.money_review_items(id,user_id,kind,ref_id,label,detail,priority,status,due_on,source_watermark)
    values($1,$2,'reconcile_difference',$3,'Synthetic review control','Review eligibility control',$4,$5,$6,$7)`,
    [id,owner,randomUUID(),priority,status,dueOn,watermark]);
  return id;
 };
 for(let i=0;i<6;i++)await addNotice('open',null,1000+i,'obsolete-evidence');
 await addNotice('open',tomorrow,2000);
 await addNotice('snoozed',tomorrow,2001);
 await addNotice('done',day,2002);
 await addNotice('dismissed',day,2003);
 const dueOpen=await addNotice('open',day,80),dueSnooze=await addNotice('snoozed',day,70);
 const lower=await addNotice('open',null,60),lowest=await addNotice('open',null,50);
 assert.deepEqual(new Set((await snapshot()).notices.map(row=>row.id)),
  new Set([persistent,dueOpen,dueSnooze,lower,lowest]),'eligibility is applied before the five-notice limit');
 const stored=await f.q('select id,status,source_watermark=lemma_money.watermark(user_id) as current from money_review_items where id=$1',[review.id]);
 console.log(JSON.stringify({first,second,stored,queue:current,overview},null,2));
 console.log('PASS stale resolved duplicate absent from overview, fresh worker and persistent owner notices retained');
} finally {await f.db.close();}
