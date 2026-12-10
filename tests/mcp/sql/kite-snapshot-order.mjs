import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {openReaderDb} from './fixtures/reader.mjs';
const f=await openReaderDb(process.env.NOTIF_TEST_DATABASE_URL,{connector:true});
const hash=s=>createHash('sha256').update(s).digest('hex');
try {
  const alice=await f.student('out-of-order-kite');
  const account=randomUUID();
  const created=await f.as(alice.owner,()=>f.value('select public.money_command($1::jsonb) value',[JSON.stringify({
    operationId:randomUUID(),schemaVersion:1,resource:'money_accounts',operation:'create',target:{id:account},expectedVersion:0,
    patch:{label:'Synthetic broker',kind:'investment',openingOn:'2000-01-01',balanceMinor:0},
  })]));
  assert.equal(created.status,'applied',JSON.stringify(created));
  const day=await f.value('select lemma_money.owner_day($1)::text value',[alice.owner]);
  const service=run=>f.as(null,run,'service_role');
  async function claim(label) {
    return service(async()=>{
      const state=hash(label),lease=randomUUID();
      const job=await f.value('select public.money_sync_begin_kite($1,$2,$3) value',[alice.owner,account,state]);
      assert.equal(await f.value('select public.money_sync_claim_kite($1,$2) value',[state,lease]),job);
      return {job,lease,state};
    });
  }
  const expired=await claim('expired callback');
  await f.q("update public.money_jobs set lease_until=now()-interval '1 second' where id=$1",[expired.job]);
  const reclaimed=await service(()=>f.value('select public.money_sync_claim_kite($1,$2) value',[expired.state,randomUUID()]));
  assert.equal(reclaimed,null,'this protocol only claims queued callbacks, including after an old lease expires');
  console.log('PASS an expired running callback cannot be reclaimed via the public service RPC');
  const older=await claim('older snapshot');
  const newer=await claim('newer snapshot');
  async function finish(token,quantity) {
    const rows=[{kind:'api_holding',valueOn:day,amountMinor:quantity*50000,reference:'INE009A01021',label:'Synthetic stock',units:quantity,priceMinor:50000,instrumentKind:'equity',rowHash:hash('shares '+quantity)}];
    return service(()=>f.value('select public.money_sync_finish_kite($1,$2,$3::jsonb) value',[token.job,token.lease,JSON.stringify(rows)]));
  }
  await finish(newer,12);
  const before=await f.q('select units,value_minor,grade,version from public.invest_holdings where user_id=$1 and account_id=$2',[alice.owner,account]);
  await finish(older,10);
  const after=await f.q('select units,value_minor,grade,version from public.invest_holdings where user_id=$1 and account_id=$2',[alice.owner,account]);
  assert.equal(Number(before[0].units),12);
  assert.equal(Number(after[0].units),12,'Finishing an older in-flight broker snapshot must not overwrite a newer completed snapshot');
  assert.equal(Number(after[0].value_minor),600000);
  assert.equal(after[0].version,before[0].version,'an older result should not increment the current holding version');
  assert.equal(await f.value("select count(*)::int value from public.money_observations where user_id=$1 and kind='api_holding'",[alice.owner]),2,'both distinct historical points are preserved');
  const next=await claim('fresh callback after expiry');
  await finish(next,14);
  assert.equal(Number(await f.value('select units value from public.invest_holdings where user_id=$1 and account_id=$2',[alice.owner,account])),14);
  const staleEmpty=await claim('older empty portfolio'), newerFull=await claim('newer full portfolio');
  await finish(newerFull,15);
  await service(()=>f.value("select public.money_sync_finish_kite($1,$2,'[]') value",[staleEmpty.job,staleEmpty.lease]));
  const current=()=>f.q("select units,grade from public.invest_holdings where user_id=$1 and account_id=$2",[alice.owner,account]);
  assert.equal((await current())[0].grade,'confirmed','a delayed empty result cannot downgrade the newer position');
  const staleFull=await claim('older full portfolio'), newerEmpty=await claim('newer empty portfolio');
  await service(()=>f.value("select public.money_sync_finish_kite($1,$2,'[]') value",[newerEmpty.job,newerEmpty.lease]));
  await finish(staleFull,11);
  assert.equal((await current())[0].grade,'missing','a delayed holding cannot undo the newer empty snapshot');
  assert.equal(Number((await current())[0].units),15,'the last accepted units are retained');
  console.log('PASS newer holding, value and version survive late completion while both observation rows remain');
} finally {await f.db.close();}
