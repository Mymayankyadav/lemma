// N91 full-migration history corrections, owner evidence re-derivation, explicit review schedule replacement, undo and MCP.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readdir,readFile} from 'node:fs/promises';
import {oauthProviderSchemaSql} from '../../fixtures/oauth-consent/provider-schema.mjs';
const {PGlite}=await import(process.env.PGLITE_MODULE||'@electric-sql/pglite');
const db=new PGlite();
const q=async(s,p=[])=>(await db.query(s,p)).rows;
const owner='11111111-1111-1111-1111-111111111111';
const other='22222222-2222-2222-2222-222222222222';
const param='33333333-3333-4333-8333-333333333333';
const subject='44444444-4444-4444-8444-444444444444';
const project='55555555-5555-4555-8555-555555555555';
const checkpoint='66666666-6666-4666-8666-666666666666';
const session='77777777-7777-4777-8777-777777777777';
const noteId='88888888-8888-4888-8888-888888888888';
const card='99999999-9999-4999-8999-999999999999';
const command=(resource,operation,id,patch)=>({schemaVersion:1,resource,
 operationId:randomUUID(),operation,target:{id:String(id)},patch});
const invoke=async(name,p)=>(await q('select public.'+name+'($1::jsonb) result',[JSON.stringify(p)]))[0].result;
const as=async who=>{
 await db.exec('reset role');
 await q("select set_config('test.uid',$1,false)",[who]);
 await db.exec('set role authenticated');
};
try{
 await db.exec("create role anon; create role authenticated; create role service_role; create schema auth; create schema extensions; create table auth.users(id uuid primary key)");
 await db.exec(oauthProviderSchemaSql);
 await db.exec("create function auth.uid() returns uuid language sql as $auth$ select coalesce(nullif(coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb->>'sub','')::uuid,nullif(current_setting('test.uid',true),'')::uuid) $auth$");
 await db.exec("create function extensions.gen_random_bytes(n int) returns bytea language sql as $bytes$select decode(repeat('00',n),'hex')$bytes$");
 await db.exec("grant usage on schema auth to authenticated; grant execute on function auth.uid() to authenticated");
 const dir=new URL('../../../supabase/migrations/',import.meta.url);
 const names=(await readdir(dir)).filter(n=>n.endsWith('.sql')&&!n.includes('_storage')).sort();
 assert(names.includes('20261116010000_n91_history_correction.sql'));
 for(const name of names)await db.exec(await readFile(new URL(name,dir),'utf8'));
 await q('insert into auth.users(id) values($1),($2)',[owner,other]);
 const columns=async table=>(await q("select attname from pg_attribute where attrelid=$1::regclass and attnum>0 and not attisdropped",['public.'+table])).map(x=>x.attname);
 for(const field of ['occurred_at','superseded_by','voided_at','correction_reason','actor'])
  assert((await columns('session_events')).includes(field),'missing event field '+field);
 for(const field of ['scheduler_version','params_id','operation_id'])
  assert((await columns('reviews')).includes(field),'missing review field '+field);
 const privileges=(await q("select has_table_privilege('authenticated','public.review_parameter_sets','SELECT') read,has_table_privilege('authenticated','public.review_parameter_sets','INSERT') write,has_table_privilege('authenticated','public.review_parameter_sets','TRUNCATE') truncate"))[0];
 assert.equal(privileges.read,true);
 assert.equal(privileges.write,false);
 assert.equal(privileges.truncate,false);
 await q('insert into public.review_parameter_sets(id,user_id,scheduler_version,params) values($1,$2,$3,$4::jsonb)',[param,owner,'fsrs-v1',JSON.stringify({weights:Array(21).fill(1)})]);
 await db.exec('set role authenticated');
 await q("select set_config('test.uid',$1,false)",[other]);
 assert.equal((await q('select count(*)::int n from public.review_parameter_sets'))[0].n,0);
 await assert.rejects(q("insert into public.review_parameter_sets(scheduler_version,params) values('forged','{}')"),/permission denied|row.level security/i);
 await q("select set_config('test.uid',$1,false)",[owner]);
 assert.equal((await q('select count(*)::int n from public.review_parameter_sets'))[0].n,1);

 await db.exec('reset role');
 const registry=(await q("select count(*)::int n from public.lemma_undo_tables where table_name='review_parameter_sets'"))[0].n;
 assert.equal(registry,1);
 await q("insert into public.settings(user_id,connector_secret) values($1,$2)",[owner,'a'.repeat(48)]);
 await q("insert into public.settings(user_id,connector_secret) values($1,$2)",[other,'b'.repeat(48)]);
 await q("insert into public.subjects(id,user_id,name,glyph,hue) values($1,$2,'Math','M','cyan')",[subject,owner]);
 await q("insert into public.projects(id,user_id,subject_id,slug,title,goal) values($1,$2,$3,'proof','Proofs','Study')",[project,owner,subject]);
 await q("insert into public.checkpoints(id,user_id,project_id,code,position,title,objective,criterion,steps) values($1,$2,$3,'CP1',1,'Proof','Prove','Proof accepted',$4::jsonb)",[checkpoint,owner,project,JSON.stringify(['Explain proof'])]);
 await q("insert into public.sessions(id,user_id,project_id,number,goal,style,checkpoint_id) values($1,$2,$3,1,'Proof metric','socratic',$4)",[session,owner,project,checkpoint]);
 const originalEvent=(await q("insert into public.session_events(user_id,session_id,checkpoint_id,kind,body,outcome) values($1,$2,$3,'evidence','Original evidence','demonstrated') returning id",[owner,session,checkpoint]))[0].id;
 await as(owner);
 const eventPatch={reason:'Correct transcription',body:'Corrected proof',
  occurredAt:'2026-11-06T12:00:00Z'};
 const eventReq=command('session_event_corrections','correct',originalEvent,eventPatch);
 const eventReceipt=await invoke('correct_session_event',eventReq);
 assert.equal(eventReceipt.status,'ok');
 const repeated=await invoke('correct_session_event',eventReq);
 assert.equal(repeated.revisedEventId,eventReceipt.revisedEventId,'exact retry has one successor');
 assert.equal((await invoke('correct_session_event',{...eventReq,patch:{...eventPatch,body:'Different'}})).status,'conflict');
 assert.equal((await q('select superseded_by from public.session_events where id=$1',[originalEvent]))[0].superseded_by,
  Number(eventReceipt.revisedEventId));
 assert.equal((await q('select status from public.checkpoints where id=$1',[checkpoint]))[0].status,'demonstrated');
 const voidReq=command('session_event_corrections','void',eventReceipt.revisedEventId,{reason:'Evidence disproven'});
 const voided=await invoke('void_session_event',voidReq);
 assert.equal(voided.status,'ok');
 assert.equal((await q('select status from public.checkpoints where id=$1',[checkpoint]))[0].status,'not_started',
  'voiding sole demonstrated evidence removes demonstrated checkpoint state');
 await as(other);
 await assert.rejects(invoke('correct_session_event',
  command('session_event_corrections','void',originalEvent,{reason:'Not mine'})),/not found for owner/);
 await as(owner);
 // Undo restores the voided event and its checkpoint state atomically.
 const undid=(await q('select public.undo_action($1,$2,false) result',[owner,voided.actionNo]))[0].result;
 assert.equal(Number(undid.undone),Number(voided.actionNo));
 assert.equal((await q('select status from public.checkpoints where id=$1',[checkpoint]))[0].status,'demonstrated');
 assert.equal((await q('select voided_at from public.session_events where id=$1',
  [eventReceipt.revisedEventId]))[0].voided_at,null);

 // Ordinary notes are not evidence: correcting or voiding them cannot reset a
 // checkpoint that has progress but no evidence/recheck events.
 await db.exec('reset role');
 const noteCheckpoint='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
 await q("insert into public.checkpoints(id,user_id,project_id,code,position,title,objective,criterion,steps,status,current_step) values($1,$2,$3,'CP2',2,'In progress','Practice','Not demonstrated',$4::jsonb,'in_progress',1)",
  [noteCheckpoint,owner,project,JSON.stringify(['Read','Prove'])]);
 const noteEvent=(await q("insert into public.session_events(user_id,session_id,checkpoint_id,kind,body) values($1,$2,$3,'note','Observation') returning id",
  [owner,session,noteCheckpoint]))[0].id;
 await as(owner);
 const correctedNote=await invoke('correct_session_event',command(
  'session_event_corrections','correct',noteEvent,{reason:'Fix ordinary note',body:'Updated observation'}));
 assert.equal(correctedNote.status,'ok');
 assert.deepEqual((await q('select status,current_step from public.checkpoints where id=$1',[noteCheckpoint]))[0],
  {status:'in_progress',current_step:1},'correcting a note must preserve progress');
 const voidedNote=await invoke('void_session_event',command(
  'session_event_corrections','void',correctedNote.revisedEventId,{reason:'Remove ordinary note'}));
 assert.equal(voidedNote.status,'ok');
 assert.deepEqual((await q('select status,current_step from public.checkpoints where id=$1',[noteCheckpoint]))[0],
  {status:'in_progress',current_step:1},'voiding a note must preserve progress');

 // Explicit replacement, rather than replaying historic grades with today's
 // unrecorded weights, is stored with the precise owner-scoped parameters.
 await db.exec('reset role');
 await q("insert into public.notes(id,user_id,project_id,front,back) values($1,$2,$3,'Q','A')",[noteId,owner,project]);
 await q("insert into public.cards(id,user_id,note_id,ord,state,stability,difficulty,reps) values($1,$2,$3,1,1,2,5,1)",[card,owner,noteId]);
 const reviewId=(await q("insert into public.reviews(user_id,card_id,rating,state_before,duration_ms,prev) values($1,$2,3,0,6000,'{}'::jsonb) returning id",[owner,card]))[0].id;
 const replacement={state:2,due:'2026-12-01T00:00:00Z',stability:8,
  difficulty:4,last_review:'2026-11-06T09:00:00Z',step:0,reps:2,lapses:0};
 await as(owner);
 const gradeRequest=command('review_corrections','correct',reviewId,{reason:'Misgraded answer',
  rating:4,replacementState:replacement,schedulerParams:{method:'manual audit'}});
 const graded=await invoke('correct_review',gradeRequest);
 assert.equal(graded.status,'ok');assert.equal(graded.method,'disclosed_replacement');
 assert.equal((await q('select rating from public.reviews where id=$1',[reviewId]))[0].rating,4);
 assert.equal((await q('select stability from public.cards where id=$1',[card]))[0].stability,8);
 const snapshot=(await q('select params from public.review_parameter_sets where id=$1',
  [graded.parameterSnapshotId]))[0].params;
 assert.equal(snapshot.method,'disclosed_replacement');
 assert.equal(snapshot.reason,'Misgraded answer');
 assert.deepEqual(snapshot.replacementState,replacement);
 assert.equal((await invoke('correct_review',gradeRequest)).parameterSnapshotId,graded.parameterSnapshotId);
 const voidReview=await invoke('void_review',command('review_corrections','void',reviewId,{
  reason:'Review never occurred',replacementState:{...replacement,reps:1,stability:2}}));
 assert.equal(voidReview.status,'ok');
 assert.ok((await q('select undone_at from public.reviews where id=$1',[reviewId]))[0].undone_at);
 await q('select public.undo_action($1,$2,false)',[owner,voidReview.actionNo]);
 assert.equal((await q('select undone_at from public.reviews where id=$1',[reviewId]))[0].undone_at,null);
 assert.equal((await q('select stability from public.cards where id=$1',[card]))[0].stability,8);
 await as(other);
 await assert.rejects(invoke('correct_review',
  command('review_corrections','void',reviewId,{reason:'Foreign',replacementState:replacement})),
  /not found for owner/);
 await db.exec('reset role');
 assert.equal((await q("select count(*)::int n from public.lemma_command_resources where resource in ('session_event_corrections','review_corrections')"))[0].n,2);
 // The shared MCP bridge must execute the same owner-isolated correction
 // without trusting owner IDs or provenance fields in its user envelope.
 await q("select set_config('test.uid','',false)");
 await db.exec('set role service_role');
 const mcpRequest=command('session_event_corrections','correct',eventReceipt.revisedEventId,
  {reason:'MCP evidence clarification',body:'MCP corrected evidence'});
 const mcp=(await q('select public.mcp_command($1,$2,$3::jsonb) result',
  [owner,'chatgpt',JSON.stringify(mcpRequest)]))[0].result;
 assert.equal(mcp.status,'ok');
 assert.ok(mcp.revisedEventId);
 // PGlite's synthetic service_role has no BYPASSRLS; inspect the owner
 // action as the bootstrap administrator after the MCP call has committed.
 await db.exec('reset role');
 const act=(await q('select user_id,source from public.actions where no=$1',[mcp.actionNo]))[0];
 assert.equal(act.user_id,owner);
 assert.equal(act.source,'chatgpt');

 // BUG1820: a correction or void prepared after the first grade must not
 // overwrite the schedule committed by a second grade.
 const raceCard='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
 await q('insert into public.cards(id,user_id,note_id,ord) values($1,$2,$3,2)',[raceCard,owner,noteId]);
 const readCard=async()=>(await q('select * from public.cards where id=$1',[raceCard]))[0];
 const readReviews=()=>q('select * from public.reviews where card_id=$1 order by id',[raceCard]);
 const grade=async(rating,next)=>(await q(
  'select public.record_review($1,$2,null,1000,$3::jsonb) id',
  [raceCard,rating,JSON.stringify(next)]))[0].id;
 await as(owner);
 const initial=await readCard();
 const firstState={state:2,due:'2026-12-02T09:00:00Z',stability:3,difficulty:5,
  last_review:'2026-12-01T09:00:00Z',step:0,reps:1,lapses:0};
 const firstReview=await grade(3,{...firstState,expected_version:initial.version});
 const firstCard=await readCard();
 const prepared=command('review_corrections','correct',firstReview,{
  reason:'Misgraded first answer',rating:4,replacementState:{...firstState,stability:4}});
 const preparedVoid={...command('review_corrections','void',firstReview,{
  reason:'First answer recorded in error',replacementState:{...firstState,state:0,
   due:initial.due,stability:0,difficulty:0,last_review:null,reps:0}}),
  expectedVersion:firstCard.version};
 const secondState={...firstState,due:'2026-12-06T09:00:00Z',stability:5,
  last_review:'2026-12-02T09:00:00Z',reps:2};
 const secondReview=await grade(3,{...secondState,expected_version:firstCard.version});
 const gradedCard=await readCard();
 const gradedReviews=await readReviews();
 assert.equal(gradedCard.reps,2);
 assert.deepEqual(gradedReviews.map(row=>row.id),[firstReview,secondReview]);
 assert(gradedReviews.every(row=>row.undone_at===null));

 const legacyConflict=await invoke('correct_review',prepared);
 assert.equal(legacyConflict.status,'conflict','a legacy correction must preserve the newer grade');
 assert.match(legacyConflict.reason,/refresh/i);
 assert.equal(legacyConflict.currentVersion,gradedCard.version);
 assert.equal((await invoke('void_review',preparedVoid)).status,'conflict',
  'a stale void must preserve both active reviews');
 await db.exec('reset role; set role service_role');
 const mcpCorrect=async request=>(await q('select public.mcp_command($1,$2,$3::jsonb) result',
  [owner,'chatgpt',JSON.stringify(request)]))[0].result;
 const versionedConflict=await mcpCorrect({...prepared,operationId:randomUUID(),expectedVersion:firstCard.version});
 assert.equal(versionedConflict.status,'conflict','MCP must reject a stale card version');
 assert.equal(versionedConflict.currentVersion,gradedCard.version);
 assert.deepEqual(versionedConflict.changed,[]);
 await as(owner);
 assert.deepEqual(await readCard(),gradedCard,'conflicts must leave the complete schedule unchanged');
 assert.deepEqual(await readReviews(),gradedReviews,'conflicts must leave both review rows unchanged');

 // Refresh the schedule and version before correcting the historical grade.
 const refreshed={...prepared,operationId:randomUUID(),expectedVersion:gradedCard.version,
  patch:{...prepared.patch,replacementState:{...secondState,stability:6}}};
 const corrected=await invoke('correct_review',refreshed);
 assert.equal(corrected.status,'ok');
 const correctedCard=await readCard();
 assert.equal(correctedCard.reps,2);
 assert.equal(correctedCard.stability,6);
 assert.equal((await readReviews())[0].rating,4);
 assert.deepEqual((await readReviews())[1],gradedReviews[1]);

 await grade(3,{...secondState,due:'2026-12-10T09:00:00Z',stability:7,
  last_review:'2026-12-06T09:00:00Z',reps:3,expected_version:correctedCard.version});
 const latestCard=await readCard();
 assert.deepEqual(await invoke('correct_review',refreshed),corrected,'exact retries replay the receipt');
 assert.deepEqual(await readCard(),latestCard,'receipt replay must preserve the third grade');
 console.log('PASS N91 owner correction receipts, checkpoint re-derivation, explicit reviewed schedule, undo, MCP and isolation');
 console.log('PASS BUG1820 stale correct and void, refreshed historical correction and exact replay after a newer grade');
}finally{await db.close()}
