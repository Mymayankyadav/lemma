import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {openReaderDb} from './fixtures/reader.mjs';
const f=await openReaderDb(process.env.NOTIF_TEST_DATABASE_URL,{connector:true});
const hash=s=>createHash('sha256').update(s).digest('hex');
try {
  const s=await f.student('kite-forecast');
  const account=randomUUID();
  const created=await f.as(s.owner,()=>f.value('select money_command($1::jsonb) value',[JSON.stringify({
    operationId:randomUUID(),schemaVersion:1,resource:'money_accounts',operation:'create',target:{id:account},expectedVersion:0,
    patch:{label:'Synthetic broker',kind:'investment',openingOn:'2000-01-01',balanceMinor:0},
  })]));
  assert.equal(created.status,'applied');
  await f.q("update money_jobs set status='done' where user_id=$1 and kind='forecast'",[s.owner]);
  const day=await f.value('select lemma_money.owner_day($1)::text value',[s.owner]);
  await f.as(null,async()=>{
    const state=hash('broker-observation'),lease=randomUUID();
    const job=await f.value('select money_sync_begin_kite($1,$2,$3) value',[s.owner,account,state]);
    assert.equal(await f.value('select money_sync_claim_kite($1,$2) value',[state,lease]),job);
    const row={kind:'api_holding',valueOn:day,amountMinor:70000,reference:'INE009A01021',label:'Synthetic stock',units:7,priceMinor:10000,instrumentKind:'equity',rowHash:hash('seven-share-observation')};
    assert.equal(await f.value('select money_sync_finish_kite($1,$2,$3::jsonb) value',[job,lease,JSON.stringify([row])]),1);
  },'service_role');
  const pending=await f.q("select id,payload,idempotency_key from money_jobs where user_id=$1 and kind='forecast' and status='queued'",[s.owner]);
  assert.equal(pending.length,1,'The new broker observation queued a forecast');
  // Make the one-minute debounce eligible without waiting in the test.
  await f.q("update money_jobs set not_before=now()-interval '1 second' where id=$1",[pending[0].id]);
  const claim=await f.as(null,()=>f.value('select money_engine_claim($1,$2) value',[pending[0].id,randomUUID()]),'service_role');
  assert.equal(claim.status,'running','A current broker forecast must be runnable');
  assert.ok(claim.payload?.watermark);
  for(const [watermark,expected] of [[claim.payload.watermark,'running'],['wm:'+'0'.repeat(64),'superseded']]){
    const legacy=await f.value("insert into money_jobs(user_id,kind,idempotency_key,not_before) values($1,'forecast',$2,now()-interval '1 second') returning id value",[s.owner,'forecast:'+watermark]);
    const received=await f.as(null,()=>f.value('select money_engine_claim($1,$2) value',[legacy,randomUUID()]),'service_role');
    assert.equal(received.status,expected,'historically queued jobs use their captured watermark');
  }
  console.log('PASS new broker forecast and already queued current legacy job run; obsolete legacy job stays superseded');
} finally {await f.db.close();}
