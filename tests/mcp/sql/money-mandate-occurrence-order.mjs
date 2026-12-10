import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {openReaderDb} from './fixtures/reader.mjs'
import {moneyInsights} from '../../../supabase/functions/money-engine/insights.ts'
const f=await openReaderDb(process.env.NOTIF_TEST_DATABASE_URL)
try{
 let sequence=0;
 for(const [scenario,highFirst,highId] of [['early high sorts last',true,'f'],['early high sorts first',true,'1'],['late high sorts first',false,'1'],['late high sorts last',false,'f']]){
  const marker=String(++sequence).padStart(12,'0');
  const {owner}=await f.student('mandate-'+[highFirst?'early':'late',highId].join('-'));
  const cmd=async(resource,operation,id,patch)=>{const x=await f.as(owner,()=>f.value('select money_command($1) value',[{schemaVersion:1,operationId:randomUUID(),resource,operation,target:{id},expectedVersion:0,patch}]));assert.equal(x.status,'applied',JSON.stringify(x));};
  const accountId=randomUUID(),merchant='Campus subscription'; await cmd('money_accounts','create',accountId,{label:'Bank',kind:'bank',openingOn:'2000-01-01',balanceMinor:100000});
  const day=await f.value('select lemma_money.owner_day($1)::text value',[owner]);
  const earlier=async days=>f.value('select ($1::date-$2::int)::text value',[day,days]);
  const pay=(id,valueOn,hour,amountMinor)=>cmd('money_entries','create_manual',id,{accountId,valueOn,occurredAt:valueOn+'T'+hour+':00:00Z',amountMinor,merchantText:merchant,method:'nach'});
  for(let j=5;j>0;j--)await pay(randomUUID(),await earlier(j*10),'08',-10000);
  const end=await earlier(1),high=highId+'0000000-0000-4000-8000-'+marker,regular=(highId==='f'?'1':'f')+'0000000-0000-4000-8000-'+marker;
  await pay(high,end,highFirst?'08':'16',-15000);await pay(regular,end,highFirst?'16':'08',-10000);
  await f.q('select lemma_money.enqueue_insights($1)',[owner]);
  await f.q("update money_jobs set not_before=now()-interval '1 second' where user_id=$1 and kind='insights'",[owner]);
  let payload;const lease=randomUUID();
  for(let n=0;n<45;n++){
   payload=await f.as(null,()=>f.value('select money_insights_claim($1) value',[lease]),'service_role');
   if(payload?.owner===owner)break;
  }
  assert.equal(payload?.owner,owner);
  const ordered=payload.entries.filter(x=>x.on===end).sort((a,b)=>a.occurredAt.localeCompare(b.occurredAt));
  const alerts=moneyInsights(payload).filter(x=>x.label==='Recurring payment amount increased');
  assert.equal(ordered.at(-1).id, highFirst?regular:high);
  assert.deepEqual(alerts.map(x=>typeof x==='string'?x:x.refId),highFirst?[]:[high],scenario);

  if(sequence===1){
   for(const mode of ['same timestamp','no timestamp']){
    const fallback=payload.entries.map(e=>e.on===end?{...e,occurredAt:mode==='same timestamp'?end+'T12:00:00Z':undefined}:e);
    const receipts=a=>moneyInsights({...payload,entries:a}).filter(x=>x.label==='Recurring payment amount increased').map(x=>x.refId);
    const first=receipts(fallback),reversed=receipts([...fallback].reverse());assert.deepEqual(first,reversed);
    console.log(JSON.stringify({control:mode,idsInNormalOrder:first,idsInReversedOrder:reversed}));
   }
  }
  await f.q("update public.money_jobs set status='done',lease_id=null,lease_until=null where user_id=$1",[owner]);
 }
 console.log('PASS latest occurrence time selects the right mandate warning in both UUID orders, with deterministic equal/missing-time controls');
}finally{await f.db.close()}
