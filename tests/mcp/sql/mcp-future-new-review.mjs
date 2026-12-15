import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto'
import {openReaderDb} from './fixtures/reader.mjs'
import {edgeModules} from './fixtures/bug2140-edge.mjs'
const {review, fakeContext} = await edgeModules()
const db=await openReaderDb(process.env.NOTIF_TEST_DATABASE_URL)
try{
 const {owner,project}=await db.student('scheduledcards')
 const results=[];
 for(const state of [0,2]){
  const [note]=await db.q("insert into notes(user_id,project_id,front,back,type) values($1,$2,$3,'A','basic') returning id,no",[owner,project,'Question '+state])
  await db.q("insert into public.cards(user_id,note_id,ord,state,due,reps) values($1,$2,1,$3,now()-interval '2 hours',$4)",[owner,note.id,state,state===0?0:3])
  const queue=()=>db.as(owner,()=>db.q("select public.review_items($1,null,null,true,false) review_items",[['project:scheduledcards']]))
  const matches=rows=>rows.map(x=>x.review_items??x).some(x=>x.noteId===note.id||Number(x.noteNo)===Number(note.no))
  const mcpEligible=async()=>{
   const notes=await db.q('select id,no,project_id,front,back,status,type from notes where id=$1',[note.id]);
   const cards=await db.q('select id,note_id,ord,state,version,due::text from cards where note_id=$1',[note.id]);
   const c=fakeContext({projects:[{id:project,slug:'scheduledcards',title:'Schedule',status:'active',system:false}],notes,cards,settings:[{time_zone:'UTC',rollover_hour:0,new_per_day:10,reviews_per_day:20,learn_ahead_minutes:10}]},[],{project:true});
   return (await review(c,{project:'scheduledcards'})).includes('N'+note.no+'.1 ');
  };
  const before=[matches(await queue()),await mcpEligible()];
  const due='2037-08-01T12:00:00Z'
  const request={schemaVersion:1,resource:'card_schedule',operation:'reschedule',operationId:randomUUID(),target:{noteNo:Number(note.no),ord:1},patch:{due}}
  const result=await db.as(owner,()=>db.value('select public.card_schedule_command($1::jsonb) value',[JSON.stringify(request)]))
  const stored=(await db.q('select state,reps,due from cards where note_id=$1',[note.id]))[0]
  const eligibleAfter=[matches(await queue()),await mcpEligible()];
  const reset={...request,operation:'reset',operationId:randomUUID(),patch:{}}
  const resetReceipt=await db.as(owner,()=>db.value('select public.card_schedule_command($1::jsonb) value',[JSON.stringify(reset)]))
  const resetCard=(await db.q('select state,reps,due from cards where note_id=$1',[note.id]))[0]
  assert.equal(result.status,'ok');assert.equal(resetReceipt.status,'ok');
  assert.equal(stored.state,state);assert.equal(resetCard.state,0);
  results.push({state,before,eligibleAfter,reset:[matches(await queue()),await mcpEligible()]});

 }
 assert.deepEqual(results,[0,2].map(state=>({state,before:[true,true],eligibleAfter:[false,false],reset:[true,true]})));
 console.log('PASS both SQL and MCP queues honor future reschedule and reset for new and review cards');
}finally{await db.db.close()}
