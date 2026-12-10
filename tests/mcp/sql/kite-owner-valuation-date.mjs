import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {openReaderDb} from './fixtures/reader.mjs';
const f=await openReaderDb(process.env.NOTIF_TEST_DATABASE_URL,{connector:true});
const hash=value=>createHash('sha256').update(value).digest('hex');
try {
  const {owner}=await f.student('kite-price-dates');
  const command=async(resource,operation,id,expectedVersion,patch)=>{
    const result=await f.as(owner,()=>f.value('select money_command($1::jsonb) value',[JSON.stringify({
      operationId:randomUUID(),schemaVersion:1,resource,operation,target:{id},expectedVersion,patch,
    })]));
    assert.equal(result.status,'applied',JSON.stringify(result));
  };
  await command('money_settings','update',owner,
    await f.value("select (lemma_money.settings($1)->>'version')::int value",[owner]),{timeZone:'Pacific/Honolulu'});
  const day=await f.value('select (lemma_money.owner_day($1)-1)::text value',[owner]);
  const date=offset=>f.value('select ($1::date+$2::int)::text value',[day,offset]);
  const account=async()=>{
    const id=randomUUID();
    await command('money_accounts','create',id,0,{label:'Synthetic portfolio',kind:'investment',openingOn:'2000-01-01',balanceMinor:0});
    return id;
  };
  const isin='INE009A01021';
  const instrument=await f.value("insert into invest_instruments(isin,label,kind,asset_class) values($1,'Synthetic stock','stock','equity') returning id value",[isin]);
  const id=await account();
  const sync=(accountId,on,reference,empty=false)=>f.as(null,async()=>{
    const state=hash(randomUUID()),lease=randomUUID();
    const job=await f.value('select money_sync_begin_kite($1,$2,$3) value',[owner,accountId,state]);
    assert.equal(await f.value('select money_sync_claim_kite($1,$2) value',[state,lease]),job);
    const rows=empty?[]:[{kind:'api_holding',valueOn:on,amountMinor:120000,reference,label:'Synthetic stock',
      units:10,priceMinor:12000,instrumentKind:'equity',rowHash:hash(randomUUID())}];
    await f.value('select money_sync_finish_kite($1,$2,$3::jsonb) value',[job,lease,JSON.stringify(rows)]);
  },'service_role');
  const snapshot=()=>f.as(owner,()=>f.value('select money_snapshot() value'));
  const visible=async(accountId)=>(await snapshot()).holdings.find(h=>h.account_id===accountId);
  await f.q("insert into invest_prices(instrument_id,price_on,price,source) values($1,$2,80,'exchange')",[instrument,await date(-1)]);
  await sync(id,day,isin);
  assert.equal(Number((await visible(id)).value_minor),120000,'yesterday exchange price cannot replace the later broker valuation');
  assert.equal(Number((await visible(id)).price),120);
  const total=()=>f.value('select lemma_money.investment_value($1) value',[owner]);
  assert.equal((await total()).value,120000,'the owner-facing aggregate uses the same current valuation');
  await f.q("insert into invest_prices(instrument_id,price_on,price,source) values($1,$2,130,'exchange')",[instrument,await date(1)]);
  assert.equal(Number((await visible(id)).value_minor),130000,'a genuinely newer eligible price still applies');
  await f.q("insert into invest_prices(instrument_id,price_on,price,source) values($1,$2,500,'exchange')",[instrument,await date(2)]);
  assert.equal(Number((await visible(id)).value_minor),130000,'a future owner-day price remains excluded');
  await sync(id,day,isin,true);
  assert.equal((await visible(id)).grade,'missing');
  assert.equal((await total()).grade,'missing','a price cannot confirm an absent holding');

  const boundary=await account(),stale=await account();
  await sync(boundary,await date(-6),'INE000000001');
  await sync(stale,await date(-7),'INE000000002');
  assert.equal((await visible(boundary)).grade,'confirmed','seven source days preserve the released freshness boundary');
  assert.equal((await visible(stale)).grade,'stale','eight source days are still stale');
  console.log('PASS source-day pricing floor, current/future prices, missing grade, and seven/eight-day freshness');
} finally {await f.db.close();}
