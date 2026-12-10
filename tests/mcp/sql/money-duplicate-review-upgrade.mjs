import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {openReaderDb} from './fixtures/reader.mjs';
import {moneyInsights} from '../../../supabase/functions/money-engine/insights.ts';

const f=await openReaderDb(process.env.NOTIF_TEST_DATABASE_URL);
try {
  const {owner}=await f.student('review-upgrade');
  const service=run=>f.as(null,run,'service_role');
  const command=async(resource,operation,id,expectedVersion,patch)=>{
    const receipt=await f.as(owner,()=>f.value('select money_command($1) value',[{
      schemaVersion:1,operationId:randomUUID(),resource,operation,target:{id},expectedVersion,patch,
    }]));
    assert.equal(receipt.status,'applied',JSON.stringify(receipt));
  };
  const bank=randomUUID();
  await command('money_accounts','create',bank,0,{label:'Synthetic upgrade account',kind:'bank',openingOn:'2000-01-01',balanceMinor:100000});
  const [{early,late,future}]=await f.q(`select (d-2)::text early,(d-1)::text late,(d+10)::text future
    from (select lemma_money.owner_day($1) d)x`,[owner]);
  const cases=['open','snooze','complete','dismiss'];
  for(const name of cases) {
    for(const [index,on,hour] of [[0,early,'09'],[1,late,'08']]) {
      await command('money_entries','create_manual',randomUUID(),0,{
        accountId:bank,merchantText:'Upgrade '+name,valueOn:on,occurredAt:on+'T'+hour+':00:00Z',
        amountMinor:-4500,refText:name+'-receipt-'+index,
      });
    }
  }
  const legacyDetail='Two posted amounts agree on date and payee but have different references.';
  async function publish(legacy=false) {
    await f.q('select lemma_money.enqueue_insights($1)',[owner]);
    await f.q("update money_jobs set not_before=now()-interval '1 second' where user_id=$1 and kind='insights'",[owner]);
    const lease=randomUUID();let input;
    for(let i=0;i<30;i++) {
      input=await service(()=>f.value('select money_insights_claim($1) value',[lease]));
      if(input?.owner===owner&&input.status!=='superseded')break;
    }
    assert.equal(input?.owner,owner);
    // A real leased publication seeds the exact pre-fix duplicate explanation.
    // The duplicate identity and metadata are unchanged by the wording fix.
    const suggestions=moneyInsights(input).map(row=>legacy&&row.kind==='duplicate_suspect'?{...row,detail:legacyDetail}:row);
    const saved=await service(()=>f.value('select money_insights_save($1,$2,$3,$4) value',[
      input.id,lease,input.watermark,JSON.stringify(suggestions),
    ]));
    assert.equal(saved.status,'done');
    return input;
  }
  const original=await publish(true);
  const entries=new Map(original.entries.map(row=>[row.id,row]));
  const before=await f.q("select id,ref_id,version,detail from money_review_items where user_id=$1 and kind='duplicate_suspect'",[owner]);
  assert.equal(before.length,4);
  const reviews=new Map(before.map(row=>[entries.get(row.ref_id).merchant.slice('Upgrade '.length),row]));
  assert(before.every(row=>row.detail===legacyDetail));
  for(const operation of ['snooze','complete','dismiss']) {
    const row=reviews.get(operation);
    await command('money_review_items',operation,row.id,row.version,operation==='snooze'?{dueOn:future}:{});
  }
  // An ordinary unrelated entry advances the watermark and creates a fresh job.
  await command('money_entries','create_manual',randomUUID(),0,{
    accountId:bank,merchantText:'Unrelated freshness control',valueOn:late,amountMinor:-123,
  });
  await publish();
  const after=await f.q(`select id,detail,status,due_on::text,source_watermark=lemma_money.watermark(user_id) as current
    from money_review_items where user_id=$1 and kind='duplicate_suspect'`,[owner]);
  for(const name of ['open','snooze']) {
    const row=after.find(row=>row.id===reviews.get(name).id);
    assert.match(row.detail,/within 24 hours/i,'revalidation corrects a pre-fix persisted explanation');
    assert.equal(row.current,true);
    assert.equal(row.status,name==='open'?'open':'snoozed');
    assert.equal(row.due_on,name==='open'?null:future);
  }
  for(const name of ['complete','dismiss']) {
    const row=after.find(row=>row.id===reviews.get(name).id);
    assert.equal(row.status,name==='complete'?'done':'dismissed');
    assert.equal(row.detail,legacyDetail,'closed reviews remain untouched');
    assert.equal(row.current,false);
  }
  const queue=await f.as(owner,()=>f.value('select money_review_queue(5) value'));
  assert(queue.some(row=>row.id===reviews.get('open').id));
  assert(!queue.some(row=>['snooze','complete','dismiss'].some(name=>row.id===reviews.get(name).id)));
  console.log('PASS revalidated legacy duplicate wording refreshes without changing snoozes or closed reviews');
} finally {await f.db.close();}
