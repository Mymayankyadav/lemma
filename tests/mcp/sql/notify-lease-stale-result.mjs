import assert from 'node:assert/strict';
import {openReaderDb} from './fixtures/reader.mjs';
import {tsImport} from 'tsx/esm/api';

const {createNoticeAdapters} = await tsImport('../../../supabase/functions/push/tick.ts', import.meta.url);
const f=await openReaderDb(process.env.NOTIF_TEST_DATABASE_URL,{connector:true});
try {
  const {owner}=await f.student('expired-delivery');
  const service=fn=>f.as(null,fn,'service_role');
  const hasGeneration=await f.value("select to_regprocedure('public.notify_claim_delivery(uuid,integer)') is not null value");
  const key='due:lease-test';
  await service(()=>f.value('select public.notify_queue($1,$2) value',[owner,JSON.stringify([{
    kind:'due',key,title:'Algebra',body:'Review cards',url:'#/review',facts:{actions:[]},
  }])]));
  const state=()=>f.q('select id,status,delivery_attempts as attempts,delivery_claimed_at is not null as claimed,sent_at is not null as sent from public.notifications where user_id=$1 and key=$2',[owner,key]).then(rows=>rows[0]);
  const db={
    claim:async(user,limit)=>service(async()=>hasGeneration
      ?(await f.q('select x as value from public.notify_claim_delivery($1,$2) x',[user,limit])).map(row=>row.value)
      :f.q('select * from public.money_claim_notices($1,$2)',[user,limit])),
    record:(user,id,reason,generation)=>service(()=>generation===undefined
      ?f.q('select public.notify_record($1,$2,$3)',[user,id,reason])
      :f.q('select public.notify_record_attempt($1,$2,$3,$4)',[user,id,reason,generation])),
    tokens:async()=>[{id:'local-device',token:'local-token'}],
  };
  const delayed=()=>{
    const started=Promise.withResolvers(), answer=Promise.withResolvers();
    const worker=createNoticeAdapters(db,{send:async()=>{started.resolve();return answer.promise;}});
    return {started:started.promise,finish:answer.resolve,deliver:()=>worker.deliver(owner,1,new AbortController().signal)};
  };
  const first=delayed(),second=delayed();
  const pendingA=first.deliver();await first.started;
  assert.equal((await state()).attempts,1);
  await f.q("update public.notifications set delivery_claimed_at=now()-interval '3 minutes' where user_id=$1 and key=$2",[owner,key]);
  const pendingB=second.deliver();await second.started;
  assert.equal((await state()).attempts,2);
  first.finish('retry');await pendingA;
  const afterStale=await state();
  second.finish('sent');await pendingB;
  const afterSuccess=await state();
  // A delayed legacy response during rollout also cannot replace a recorded success.
  await service(()=>f.q('select public.notify_record($1,$2,$3)',[owner,afterSuccess.id,'push_error']));
  console.log({afterStale,afterSuccess});
  assert.equal(afterStale.claimed,true,"Worker A's late failure must preserve worker B's lease");
  assert.equal(afterSuccess.status,'sent');
  assert.equal(afterSuccess.sent,true);
  await f.q("update public.notifications set due_at=now()-interval '1 second' where id=$1",[afterSuccess.id]);
  assert.equal((await db.claim(owner,1)).length,0,'no third delivery after worker B succeeded');
} finally {await f.db.close();}
