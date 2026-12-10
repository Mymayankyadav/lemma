import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {openReaderDb} from './fixtures/reader.mjs';
const f=await openReaderDb(process.env.NOTIF_TEST_DATABASE_URL,{connector:true});
const hash=value=>createHash('sha256').update(value).digest('hex');
try {
  const {owner}=await f.student('kite-doc-dates');
  const command=async(resource,operation,id,expectedVersion,patch={})=>{
    const result=await f.as(owner,()=>f.value('select money_command($1::jsonb) value',[JSON.stringify({
      operationId:randomUUID(),schemaVersion:1,resource,operation,target:{id},expectedVersion,patch,
    })]));
    assert.equal(result.status,'applied',JSON.stringify(result));return result;
  };
  const zone=timeZone=>f.value("select (lemma_money.settings($1)->>'version')::int value",[owner])
    .then(version=>command('money_settings','update',owner,version,{timeZone}));
  const account=async()=>{
    const id=randomUUID();
    await command('money_accounts','create',id,0,{label:'Synthetic broker',kind:'investment',openingOn:'2000-01-01',balanceMinor:0});
    return id;
  };
  const day=await f.value("select (least((now() at time zone 'Asia/Kolkata')::date,(now() at time zone 'Pacific/Honolulu')::date)-1)::text value");
  const date=offset=>f.value('select ($1::date+$2::int)::text value',[day,offset]);
  const isin='INE009A01021';
  const statement=async(accountId,on,units,priceMinor=10000)=>{
    const preview=await f.as(owner,()=>f.value('select money_invest_import_preview($1::jsonb) value',[JSON.stringify({
      accountId,kind:'depository',fileName:'Synthetic-statement.csv',fileHash:hash(randomUUID()),asOfOn:on,
      payload:{holdings:[{isin,label:'Synthetic stock',units,priceMinor,valueMinor:units*priceMinor}],totalMinor:units*priceMinor},
    })]));
    assert.equal(preview.status,'parsed',JSON.stringify(preview));
    await command('invest_import_batches','commit',preview.id,preview.version);
  };
  const sync=(accountId,on,units)=>f.as(null,async()=>{
    const state=hash(randomUUID()),lease=randomUUID();
    const job=await f.value('select money_sync_begin_kite($1,$2,$3) value',[owner,accountId,state]);
    assert.equal(await f.value('select money_sync_claim_kite($1,$2) value',[state,lease]),job);
    const rows=units===null?[]:[{kind:'api_holding',valueOn:on,amountMinor:units*12000,reference:isin,
      label:'Synthetic stock',units,priceMinor:12000,instrumentKind:'equity',rowHash:hash(randomUUID())}];
    await f.value('select money_sync_finish_kite($1,$2,$3::jsonb) value',[job,lease,JSON.stringify(rows)]);
  },'service_role');
  const holding=accountId=>f.value('select to_jsonb(h) value from invest_holdings h where user_id=$1 and account_id=$2',[owner,accountId]);

  await zone('Pacific/Kiritimati');
  const imported=await account();
  await statement(imported,day,9);
  assert.equal(await f.value('select count(*)::int value from invest_lots where user_id=$1',[owner]),0);
  await sync(imported,await date(-1),3);
  assert.equal(Number((await holding(imported)).units),9,'an older broker quote cannot replace a later statement date');
  assert.equal((await holding(imported)).grade,'reported');
  await sync(imported,day,10);
  assert.equal(Number((await holding(imported)).units),10,'a current broker quote can replace reported evidence');
  assert.equal((await holding(imported)).grade,'confirmed');
  await statement(imported,await date(1),12);
  assert.equal(Number((await holding(imported)).units),12);
  await sync(imported,day,3);
  assert.equal(Number((await holding(imported)).units),12,'old broker provenance cannot outrank a later document');
  await sync(imported,await date(1),13);
  assert.equal(Number((await holding(imported)).units),13);

  await zone('Pacific/Honolulu');
  const quoted=await account();
  await sync(quoted,day,9);
  await statement(quoted,day,4);
  assert.equal(Number((await holding(quoted)).units),9,'a same-day statement cannot displace confirmed broker evidence');
  assert.equal((await holding(quoted)).grade,'confirmed');
  await sync(quoted,day,null);
  assert.equal((await holding(quoted)).grade,'missing');
  await statement(quoted,await date(-1),3);
  assert.equal(Number((await holding(quoted)).units),9,'an older statement cannot change a missing broker balance');
  assert.equal((await holding(quoted)).grade,'missing');
  await statement(quoted,day,9);
  assert.equal((await holding(quoted)).grade,'reported');
  await sync(quoted,day,null);
  assert.equal((await holding(quoted)).grade,'reported','broker absence does not discard independently reported document evidence');
  await sync(quoted,day,11);
  assert.equal(Number((await holding(quoted)).units),11);
  assert.equal((await holding(quoted)).grade,'confirmed');
  console.log('PASS statement/broker date precedence in both directions, later evidence, and missing-state recovery');
} finally {await f.db.close();}
