import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {openReaderDb} from './fixtures/reader.mjs';
import {moneyInsights} from '../../../supabase/functions/money-engine/insights.ts';
const f=await openReaderDb(process.env.NOTIF_TEST_DATABASE_URL);
try{
 const {owner}=await f.student('direction');
 const command=async(resource,operation,id,version,patch)=>{
  const r=await f.as(owner,()=>f.value('select money_command($1) value',[{schemaVersion:1,operationId:randomUUID(),resource,operation,target:{id},expectedVersion:version,patch}]));
  assert.equal(r.status,'applied',JSON.stringify(r));return r;
 };
 const day=await f.value('select lemma_money.owner_day($1)::text value',[owner]);
 const shifted=async n=>f.value("select ($1::date+$2::integer)::text value",[day,n]);
 const a=randomUUID(),income=randomUUID(),merchant='University Commons';
 await command('money_accounts','create',a,0,{label:'Student account',kind:'bank',openingOn:'2000-01-01',balanceMinor:100000});
 for(const age of [-28,-21,-14,-7,0])
  await command('money_entries','create_manual',randomUUID(),0,{accountId:a,valueOn:await shifted(age),amountMinor:-2200,merchantText:merchant,refText:'meal-'+(28+age)});
 await command('money_series','create',income,0,{kind:'income',label:merchant,amountMinor:100000,accountId:a,cadence:'monthly',nextOn:await shifted(8)});
 await f.q('select lemma_money.enqueue_insights($1)',[owner]);
 await f.q("update money_jobs set not_before=now()-interval '1 second' where user_id=$1 and kind='insights'",[owner]);
 const lease=randomUUID();let input;
 for(let i=0;i<24;i++){
  input=await f.as(null,()=>f.value('select money_insights_claim($1) value',[lease]),'service_role');
  if(input?.owner===owner)break;
 }
 assert.equal(input?.owner,owner);
 const proposed=series=>moneyInsights({...input,series}).filter(x=>x.kind==='series_confirm').map(x=>x.meta.series);
 const absent=proposed([]),same=proposed([{...input.series[0],kind:'expense'}]),different=proposed([{...input.series[0],label:'Independent income'}]);
 assert.equal(absent.length,1);assert.equal(absent[0].kind,'expense');
 assert.deepEqual(same,[],'existing same-direction expense suppresses another identical series');
 assert.deepEqual(different,absent,'unrelated series do not suppress the expense');
 assert.deepEqual(proposed(input.series),absent,'existing income at the same merchant must permit the expense');
 await command('money_series','create',randomUUID(),0,{kind:'expense',label:merchant,amountMinor:2200,accountId:a,cadence:'weekly',nextOn:await shifted(7)});
 const persisted=await f.q('select label,kind,status,cadence from public.money_series where user_id=$1 order by kind',[owner]);assert.deepEqual(persisted.map(x=>x.kind),['expense','income']);
 console.log('PASS existing income and expense at the same merchant remain distinct recurring flows');
}finally{await f.db.close()}
