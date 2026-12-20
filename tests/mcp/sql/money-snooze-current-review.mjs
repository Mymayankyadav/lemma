import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {openReaderDb} from './fixtures/reader.mjs';
// The shared fixture guards native database URLs and also supports local PGlite.
const f=await openReaderDb(process.env.NOTIF_TEST_DATABASE_URL);
try {
 const {owner}=await f.student('snoozed-money');
 const cmd=async(resource,operation,id,expectedVersion,patch={})=>{
  const result=await f.as(owner,()=>f.value('select public.money_command($1) value',[
   {schemaVersion:1,operationId:randomUUID(),resource,operation,target:{id},expectedVersion,patch}]));
  assert.equal(result.status,'applied',JSON.stringify(result));return result;
 };
 const service=fn=>f.as(null,fn,'service_role');
 const bank=randomUUID();
 await cmd('money_accounts','create',bank,0,{label:'Synthetic cash',kind:'bank',openingOn:'2000-01-01',balanceMinor:100000});
 const zone=async timeZone=>cmd('money_settings','update',owner,
  await f.value("select (lemma_money.settings($1)->>'version')::int value",[owner]),{timeZone});
 await zone('Etc/GMT+12');
 const day=await f.value('select lemma_money.owner_day($1)::text value',[owner]);
 const due=await f.value('select (lemma_money.owner_day($1)+1)::text value',[owner]);
 const entries=Array.from({length:5},()=>randomUUID());
 for(let i=0;i<entries.length;i++)await cmd('money_entries','create_manual',entries[i],0,
  {accountId:bank,valueOn:day,amountMinor:-1000,merchantText:'Synthetic shop '+i});
 const suggestions=entries.map((refId,i)=>({kind:'duplicate_suspect',refId,label:'Check synthetic receipt '+i,
  detail:'Same unchanged review evidence',priority:8,meta:{}}));
 async function publish(){
  await f.q('select lemma_money.enqueue_insights($1)',[owner]);
  // Only bypass the queue debounce; no owner data, lease identity or review status is changed.
  await f.q("update money_jobs set not_before=now()-interval '1 second' where user_id=$1 and kind='insights'",[owner]);
  const lease=randomUUID();let job;
  for(let i=0;i<30;i++){job=await service(()=>f.value('select money_insights_claim($1) value',[lease]));
   if(job && job.status!=='superseded')break;}
  assert.equal(job?.owner,owner);
  const result=await service(()=>f.value('select money_insights_save($1,$2,$3,$4) value',
   [job.id,lease,job.watermark,JSON.stringify(suggestions)]));
  assert.equal(result.status,'done');return result;
 }
 const queue=()=>f.as(owner,()=>f.value('select money_review_queue(5) value'));
 await publish();const before=await queue();assert.equal(before.length,5);
 const snoozed=before.find(x=>x.refId===entries[1]);
 await cmd('money_review_items','snooze',snoozed.id,snoozed.version,{dueOn:due});
 const future=before.find(x=>x.refId===entries[2]),dismissed=before.find(x=>x.refId===entries[3]),done=before.find(x=>x.refId===entries[4]);
 const later=await f.value('select (lemma_money.owner_day($1)+10)::text value',[owner]);
 await cmd('money_review_items','snooze',future.id,future.version,{dueOn:later});
 await cmd('money_review_items','dismiss',dismissed.id,dismissed.version,{});
 await cmd('money_review_items','complete',done.id,done.version,{});
 assert(!(await queue()).some(x=>x.id===snoozed.id));
 // A supported timezone change advances the owner's real civil date without altering the clock.
 await zone('Pacific/Kiritimati');
 const nextDay=await f.value('select lemma_money.owner_day($1)::text value',[owner]);
 assert(nextDay>=due);
 const saved=await publish(),after=await queue();
 const records=await f.q("select id,status,due_on::text,source_watermark=lemma_money.watermark(user_id) as current from money_review_items where user_id=$1 order by id",[owner]);
 console.log(JSON.stringify({day,due,nextDay,saved,records,visible:after.map(x=>({id:x.id,status:x.status}))},null,2));
 assert(after.some(x=>x.refId===entries[0]));
 assert(after.some(x=>x.id===snoozed.id),'same current suggestion must return when its snooze becomes due');
 assert.equal(records.find(x=>x.id===snoozed.id).due_on,due);
 assert.equal(records.find(x=>x.id===snoozed.id).current,true);
 assert.equal(records.find(x=>x.id===future.id).due_on,later);
 assert.equal(records.find(x=>x.id===future.id).status,'snoozed');
 assert.equal(records.find(x=>x.id===done.id).status,'done');
 assert.equal(records.find(x=>x.id===dismissed.id).status,'dismissed');
 assert(!after.some(x=>[future.id,done.id,dismissed.id].includes(x.id)));
 console.log('PASS due snooze returns, future snooze stays hidden, completed and dismissed remain closed');
} finally {await f.db.close();}
