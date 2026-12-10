import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {openReaderDb} from './fixtures/reader.mjs';
const f=await openReaderDb(process.env.NOTIF_TEST_DATABASE_URL,{connector:true});
const hash=s=>createHash('sha256').update(s).digest('hex');
try {
  const alice=await f.student('empty-kite-snapshot');
  const account=randomUUID();
  const created=await f.as(alice.owner,()=>f.value('select public.money_command($1::jsonb) value',[JSON.stringify({
    operationId:randomUUID(),schemaVersion:1,resource:'money_accounts',operation:'create',target:{id:account},expectedVersion:0,
    patch:{label:'Synthetic broker',kind:'investment',openingOn:'2000-01-01',balanceMinor:0},
  })]));
  assert.equal(created.status,'applied',JSON.stringify(created));
  const day=await f.value('select lemma_money.owner_day($1)::text value',[alice.owner]);
  async function sync(label,rows) {
    return f.as(null,async()=>{
      const state=hash(label),lease=randomUUID();
      const job=await f.value('select public.money_sync_begin_kite($1,$2,$3) value',[alice.owner,account,state]);
      assert.equal(await f.value('select public.money_sync_claim_kite($1,$2) value',[state,lease]),job);
      const inserted=await f.value('select public.money_sync_finish_kite($1,$2,$3::jsonb) value',[job,lease,JSON.stringify(rows)]);
      return {job,inserted};
    },'service_role');
  }
  const stock = {kind:'api_holding',valueOn:day,amountMinor:500000,reference:'INE009A01021',label:'Synthetic stock',units:10,priceMinor:50000,instrumentKind:'equity',rowHash:hash('ten shares')};
  await sync('first broker snapshot',[stock]);
  const holding = () => f.value("select to_jsonb(h) as value from public.invest_holdings h where user_id=$1 and account_id=$2",[alice.owner,account]);
  const reviews = async () => (await f.q("select status from public.money_review_items where user_id=$1 and ref_id=$2 and kind='reconcile_difference'",[alice.owner,(await holding()).id])).map(item=>item.status);
  assert.equal((await holding()).grade,'confirmed');
  await sync('complete empty portfolio',[]);
  const missing = await holding();
  assert.equal(missing.grade,'missing','a previously confirmed holding is absent from the new snapshot');
  assert.equal(Number(missing.units),10,'preserve the historical position until the owner reconciles it');
  assert.deepEqual(await reviews(),['open']);
  const total = await f.value('select lemma_money.investment_value($1) value',[alice.owner]);
  assert.equal(total.grade,'missing','the owner-facing aggregate must indicate that evidence is missing');
  const forecast = await f.value(`
    select id value from public.money_jobs
    where user_id=$1 and kind='forecast' and status='queued'
      and payload->>'watermark'=lemma_money.watermark($1)`,[alice.owner]);
  assert.ok(forecast, 'the empty snapshot queued a forecast for the downgraded holding');
  await f.q("update public.money_jobs set not_before=now()-interval '1 second' where id=$1",[forecast]);
  const claim = await f.as(null,()=>f.value('select public.money_engine_claim($1,$2) value',
    [forecast,randomUUID()]),'service_role');
  assert.equal(claim.status,'running','the downgraded holding is included in a runnable forecast');
  await sync('same missing evidence',[]);
  assert.deepEqual(await reviews(),['open'],'identical snapshots do not add another review');
  await sync('holding observed again',[stock]);
  assert.equal((await holding()).grade,'confirmed');
  assert.deepEqual(await reviews(),['done'],'valid new evidence resolves the open absence');
  console.log('PASS empty snapshot loses confirmed status, preserves historical quantity, deduplicates and resolves the review');
} finally {await f.db.close();}
