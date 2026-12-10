import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import {openReaderDb} from './fixtures/reader.mjs';
const f=await openReaderDb(process.env.NOTIF_TEST_DATABASE_URL,{connector:true});
const hash=s=>createHash('sha256').update(s).digest('hex');
try {
  const s=await f.student('broker-review-repeat');
  const account=randomUUID(),cash=randomUUID(),holding=randomUUID();
  const day=await f.value('select lemma_money.owner_day($1)::text value',[s.owner]);
  async function command(resource,operation,id,patch) {
    const receipt=await f.as(s.owner,()=>f.value('select money_command($1::jsonb) value',[JSON.stringify({
      operationId:randomUUID(),schemaVersion:1,resource,operation,target:{id},expectedVersion:0,patch,
    })]));
    assert.equal(receipt.status,'applied',JSON.stringify(receipt));
  }
  await command('money_accounts','create',cash,{label:'Synthetic bank',kind:'bank',openingOn:'2000-01-01',balanceMinor:100000});
  await command('money_accounts','create',account,{label:'Synthetic broker',kind:'investment',openingOn:'2000-01-01',balanceMinor:0});
  await command('invest_holdings','create',holding,{label:'Synthetic stock',kind:'stock',assetClass:'equity',accountId:account,isin:'INE009A01021'});
  await command('invest_trades','record_trade',randomUUID(),{holdingId:holding,cashAccountId:cash,side:'buy',tradeOn:day,units:'5',price:'100',feeMinor:0});
  const row={kind:'api_holding',valueOn:day,amountMinor:70000,reference:'INE009A01021',label:'Synthetic stock',units:7,priceMinor:10000,instrumentKind:'equity',rowHash:hash('unchanged-seven-share-observation')};
  const counts=[];
  for(let i=0;i<4;i++) {
    if(i===3)Object.assign(row,{units:9,amountMinor:90000,rowHash:hash('changed-nine-share-observation')});
    await f.as(null,async()=>{
      const state=hash('independent refresh '+i),lease=randomUUID();
      const job=await f.value('select money_sync_begin_kite($1,$2,$3) value',[s.owner,account,state]);
      assert.equal(await f.value('select money_sync_claim_kite($1,$2) value',[state,lease]),job);
      await f.value('select money_sync_finish_kite($1,$2,$3::jsonb) value',[job,lease,JSON.stringify([row])]);
    },'service_role');
    counts.push(await f.value("select count(*)::int value from money_review_items where user_id=$1 and ref_id=$2 and kind='reconcile_difference' and status='open'",[s.owner,holding]));
  }
  const reviews=await f.q('select kind,ref_id,label,detail,status,origin_key from money_review_items where user_id=$1 and ref_id=$2',[s.owner,holding]);
  console.log(JSON.stringify({counts,reviews},null,2));
  assert.deepEqual(counts,[1,1,1,2],'Identical evidence shares one review; changed units leave a new review');
} finally {await f.db.close();}
