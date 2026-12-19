import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {openReaderDb} from './fixtures/reader.mjs'
import {moneyInsights} from '../../../supabase/functions/money-engine/insights.ts'
const f=await openReaderDb(process.env.NOTIF_TEST_DATABASE_URL)
try{
 const {owner}=await f.student('night-trips');
 const cmd=async(resource,id,patch)=>{const op=resource==='money_accounts'?'create':'create_manual';const r=await f.as(owner,()=>f.value('select money_command($1) value',[{schemaVersion:1,operationId:randomUUID(),resource,operation:op,target:{id},expectedVersion:0,patch}]));assert.equal(r.status,'applied',JSON.stringify(r))};
 const bank=randomUUID();
 await cmd('money_accounts',bank,{label:'Commute bank',kind:'bank',openingOn:'2000-01-01',balanceMinor:100000});
 const days=await f.q("select (d-2)::text early,(d-1)::text late,d::text today from (select lemma_money.owner_day($1) d)x",[owner]);const {early,late}=days[0];
 // These daytime UTC times are separated by 23h, and dates differ in both UTC and the owner's India zone.
 for(const [merchant,records] of [['Campus transit',[[early,'09'],[late,'08']]],['Train duplicate',[[late,'08'],[late,'10']]],['Bus days apart',[[early,'06'],[late,'09']]]]){
  for(const [index,[on,hour]] of records.entries())await cmd('money_entries',randomUUID(),{accountId:bank,merchantText:merchant,amountMinor:-4500,refText:'Ref'+index,valueOn:on,occurredAt:on+'T'+hour+':00:00Z'});
 }
 await f.q('select lemma_money.enqueue_insights($1)',[owner]);
 await f.q("update money_jobs set not_before=now()-interval '1 second' where user_id=$1 and kind='insights'",[owner]);
 const lease=randomUUID();let input;
 for(let n=0;n<20;n++){input=await f.as(null,()=>f.value('select money_insights_claim($1) value',[lease]),'service_role');if(input?.owner===owner)break}
 assert.equal(input?.owner,owner);const suggestions=moneyInsights(input);
 const stored=await f.as(null,()=>f.value('select money_insights_save($1,$2,$3,$4) value',[input.id,lease,input.watermark,JSON.stringify(suggestions)]),'service_role');assert.equal(stored.status,'done');
 const queue=await f.as(owner,()=>f.value('select money_review_queue(5) value'));
 const byId=new Map(input.entries.map(e=>[e.id,e]));
 const duplicate=queue.filter(row=>row.kind==='duplicate_suspect');
 const pairs=duplicate.map(row=>({detail:row.detail, entries:row.meta.entryIds.map(id=>byId.get(id))}));
 const overnight=pairs.find(pair=>pair.entries[0].merchant==='Campus transit');
 const sameDay=pairs.find(pair=>pair.entries[0].merchant==='Train duplicate');
 assert(overnight&&sameDay,'both genuine 24-hour candidate pairs remain eligible');
 assert.equal(pairs.length,2,'the more distant control is excluded');
 assert.notEqual(overnight.entries[0].on,overnight.entries[1].on);
 for(const match of [overnight,sameDay]){
   assert.match(match.detail,/24 hours|one day/i,'the stored reason states the actual temporal window');
   assert.match(match.detail,/different references/i);
 }
 console.log('PASS persisted duplicate explanations describe a 24-hour window on equal and different dates');
}finally{await f.db.close()}
