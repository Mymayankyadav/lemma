process.on('uncaughtException',e=>{console.error(e.message);if(e.where)console.error(e.where);process.exit(1)});
// N239: all migrations, disposable synthetic owners, real mcp_commit transactions.
import assert from 'node:assert/strict';
import {readdir,readFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import {oauthProviderSchemaSql} from '../../fixtures/oauth-consent/provider-schema.mjs';
import {quote,readerCommand,readerVersion,section} from './fixtures/reader.mjs';
const {PGlite}=await import(process.env.PGLITE_MODULE||'@electric-sql/pglite');
const db=new PGlite(),q=async(sql,args=[])=>(await db.query(sql,args)).rows;
const owner=randomUUID(),other=randomUUID(),project=randomUUID(),cp=randomUUID(),session=randomUUID(),source=randomUUID();
const service=async fn=>{await db.exec('set role service_role');try{return await fn();}finally{await db.exec('reset role')}};
const authenticated=async fn=>{
 await q("select set_config('test.uid',$1,false)",[owner]);
 await db.exec('set role authenticated');
 try{return await fn();}finally{await db.exec('reset role')}
};
const commit=(tool,commands)=>service(async()=>(await q('select public.mcp_commit($1,$2,$3,$4,$5::jsonb) r',[owner,tool,'chatgpt','N239 test',JSON.stringify(commands)]))[0].r);
const preview=(table,key,user=owner)=>service(async()=>(await q('select public.n239_mcp_delete_scope($1,$2,$3::jsonb,false) r',[user,table,JSON.stringify(key)]))[0].r);
const deleteRow=(table,id,token)=>commit('delete',[{op:'delete',table,where:{id},expectedScope:token}]);

async function readerUndoCompletionGuards(){
 const createBook=async short=>(await q("insert into public.sources(user_id,project_id,title,short,status,page_count) values($1,$2,'Reader history',$3,'ready',3) returning id",[owner,project,short]))[0].id;
 const write=(book,resource,operation,version,target,patch)=>authenticated(async()=>
  (await q('select public.reader_command($1::jsonb) r',[JSON.stringify(readerCommand(resource,operation,book,version,target,patch))]))[0].r);
 const undo=no=>authenticated(async()=>(await q('select public.undo_action($1,$2,false) r',[owner,no]))[0].r);
 const state=async book=>({
  sections:await q('select * from public.reader_sections where source_id=$1 order by id,structure_version',[book]),
  layers:await q('select * from public.reader_layers where source_id=$1 order by section_id,layer',[book]),
  positions:await q('select * from public.reader_positions where source_id=$1',[book]),
  progress:await q('select * from public.reader_progress where source_id=$1 order by section_id,layer',[book]),
  actions:await q('select * from public.actions where user_id=$1 order by no',[owner]),
  changes:await q('select c.* from public.action_changes c join public.actions a on a.no=c.action_no where a.user_id=$1 order by c.action_no,c.seq',[owner]),
 });
 const book=await createBook('rdr-audit'),s=section();
 await write(book,'reader_sections','replace',0,{}, {sections:[s]});
 for(const [resource,target,patch] of [
  ['reader_positions',{}, {section_id:s.id,layer:'original',anchor:quote}],
  ['reader_progress',{section_id:s.id,layer:'original'}, {status:'skimmed',seconds_read:60}],
 ]){
  const receipt=await write(book,resource,'set',0,target,patch);
  assert.equal(receipt.status,'ok');
  const before=await state(book);
  await assert.rejects(undo(receipt.actionNo),{code:'0A000',message:/audit-only/},resource+' remains audit-only when the inverse link is inserted before its changes');
  assert.deepEqual(await state(book),before,'rejected '+resource+' Undo rolls back rows, the inverse journal and original undone_by');
 }
 const scope=await preview('sources',{id:book});
 assert.deepEqual(Object.fromEntries(Object.entries(scope.counts).filter(([,count])=>count>0)),
  {sources:1,reader_sections:1,reader_positions:1,reader_progress:1},'dynamic deletion consent includes newly registered Reader descendants');
 const removed=await deleteRow('sources',book,scope.token);
 await undo(removed.action);
 assert.equal((await q('select count(*)::int n from public.reader_positions where source_id=$1',[book]))[0].n,1,'source-cascade Undo may restore audited reading data with the book');
 assert.equal((await q('select seconds_read from public.reader_progress where source_id=$1',[book]))[0].seconds_read,60);

 const layerBook=await createBook('rdr-redo'),passage=section();
 const outline=await write(layerBook,'reader_sections','replace',0,{}, {sections:[passage]});
 const explanation=await write(layerBook,'reader_layers','set',0,{section_id:passage.id,layer:'explained'},
  {body:'Explains the original passage',refs:[{kind:'page',page:1}],structure_version:readerVersion(outline)});
 const inverse=await undo(explanation.actionNo);
 const changed=await write(layerBook,'reader_sections','replace',readerVersion(outline),{}, {sections:[{...passage,body:'A different passage'}]});
 const before=await state(layerBook);
 await assert.rejects(undo(inverse.as),{code:'40001',message:/previous reader outline/},'the guard sees the complete inverse journal before a layer redo commits');
 assert.deepEqual(await state(layerBook),before,'rejected layer redo rolls back its row and inverse journal');
 await assert.rejects(async()=>{
  await db.exec('begin; set constraints all immediate');
  try{await undo(inverse.as);await db.exec('commit');}finally{await db.exec('rollback');}
 },{code:'40001',message:/previous reader outline/},'a caller choosing immediate constraints cannot run the inserted-link guard before inverse rows exist');
 assert.deepEqual(await state(layerBook),before,'the immediate-constraint transaction also rolls back the entire rejected redo');
 await undo(changed.actionNo);
 await undo(inverse.as);
 assert.deepEqual(await q('select body,stale from public.reader_layers where source_id=$1',[layerBook]),
  [{body:'Explains the original passage',stale:false}],'a legitimate redo succeeds after the matching outline is restored');
}

async function restoreCardEdit(legacy){
 const [note]=await q("insert into public.notes(user_id,project_id,front,back) values($1,$2,'Original recall','Initial proof') returning id,no,version",[owner,project]);
 const payload={note_no:note.no,type:'basic',front:'Earlier proposed wording'};
 const [proposal]=await q("insert into public.proposals(user_id,project_id,kind,origin,payload) values($1,$2,'card_edit','chatgpt',$3::jsonb) returning id,base_target_versions",
  [owner,project,JSON.stringify(payload)]);
 assert.deepEqual(proposal.base_target_versions,{notes:{[note.id]:note.version}});
 // Seed the format of a pending card edit created before snapshots existed.
 if(legacy)await q("update public.proposals set base_target_versions='{}' where id=$1",[proposal.id]);
 await q("update public.notes set type='cloze',front='{{c1::New}} and {{c2::Proof}}' where id=$1",[note.id]);
 await q('select public.lemma_reconcile_cards($1,$2)',[owner,note.id]);
 const [sibling]=await q('select id,reps,due from public.cards where note_id=$1 and ord=2',[note.id]);
 const grade=await commit('grade',[{op:'rpc',fn:'record_review',args:{p_card:sibling.id,p_rating:3,
  expected:{reps:sibling.reps,due:sibling.due},p_next:{state:2,due:'2030-01-01T00:00:00Z',stability:2,difficulty:5,
   last_review:'2026-12-05T00:00:00Z',step:0,reps:sibling.reps+1,lapses:0}}}]);
 const gradedProof=()=>q('select to_jsonb(n) note,to_jsonb(c) card,to_jsonb(r) grade from public.notes n join public.cards c on c.note_id=n.id join public.reviews r on r.card_id=c.id where n.id=$1 and c.id=$2 and r.id=$3',
  [note.id,sibling.id,grade.result]);
 const before=await gradedProof();
 assert.equal(before.length,1);
 const savedProposal=()=>q('select to_jsonb(p) snapshot from public.proposals p where id=$1',[proposal.id]);
 const [original]=await savedProposal();
 const deleted=await deleteRow('proposals',proposal.id,(await preview('proposals',{id:proposal.id})).token);
 assert.deepEqual(await savedProposal(),[]);

 const undone=legacy
  ? await authenticated(async()=>{
   await q("select set_config('lemma.source','claude',false)");
   try{return (await q('select public.undo_action($1,$2) result',[owner,deleted.action]))[0].result;}
   finally{await q("select set_config('lemma.source','',false)");}
  })
  : (await commit('undo',[{op:'rpc',fn:'undo_action',args:{p_no:deleted.action}}])).result;
 assert.equal(undone.undone,deleted.action);
 const restored=await savedProposal();
 // Check approval first on legacy rows to expose an incorrectly re-snapshotted
 // proposal, which would become executable and consume the newer review card.
 await assert.rejects(commit('decide',[{op:'rpc',fn:'approve_proposal',args:{p_id:proposal.id}}]),
  legacy?/old card edit has no target version/:/target changed/);
 assert.deepEqual(restored,[original],'Undo restores the exact pending proposal, including its historical version snapshot');
 assert.deepEqual(await savedProposal(),[original]);
 assert.deepEqual(await gradedProof(),before,'failed approval preserves the newer cloze card, its grade and its schedule');
 assert.deepEqual(await q('select undoes,source from public.actions where user_id=$1 and no=$2',[owner,undone.as]),
  [{undoes:deleted.action,source:legacy?'app':'chatgpt'}],'only the service-role Undo retains configured provenance');
}

async function rejectsSpoofedProposalUndo(){
 const [note]=await q("insert into public.notes(user_id,project_id,front,back) values($1,$2,'Current statement','Current proof') returning id,no,version",[owner,project]);
 const payload={note_no:note.no,back:'An ordinary edit'};
 const [ordinary]=await authenticated(async()=>{
  await q("select set_config('lemma.tool','undo',false)");
  try{return await q("insert into public.proposals(user_id,project_id,kind,origin,payload) values($1,$2,'card_edit','chatgpt',$3::jsonb) returning base_target_versions",
   [owner,project,JSON.stringify(payload)]);}
  finally{await q("select set_config('lemma.tool','',false)");}
 });
 assert.deepEqual(ordinary.base_target_versions,{notes:{[note.id]:note.version}},'setting an Undo label cannot bypass the ordinary insert guard');
 await assert.rejects(commit('undo',[{op:'insert',table:'proposals',values:{project_id:project,kind:'card_edit',origin:'chatgpt',
  payload,base_target_versions:{notes:{[note.id]:note.version+1}}}}]),/target changed/,
  'even an owner-bound dispatcher batch labeled Undo needs a real inverse action');
}

async function tutorDeleteRestriction(){
 const path=randomUUID(),checkpoint=randomUUID(),empty=randomUUID();
 await q("insert into public.projects(id,user_id,slug,title,goal,status) values($1,$2,'n239-tutor-delete','Tutor and deletion','Proof','active')",[path,owner]);
 await q("insert into public.checkpoints(id,user_id,project_id,code,position,title,objective,criterion,steps) values($1,$2,$3,'CP1',1,'Tutor question','Learn','Proof','[\"Read\"]'),($4,$2,$3,'CP2',2,'Empty thread','Read','Proof','[\"Read\"]')",
  [checkpoint,owner,path,empty]);
 await q('insert into public.tutor_threads(user_id,project_id,checkpoint_id) values($1,$2,$3)',[owner,path,empty]);
 const emptyPreview=await preview('checkpoints',{id:empty});
 assert.equal(emptyPreview.counts.tutor_threads,1);
 await deleteRow('checkpoints',empty,emptyPreview.token);
 const beforeCheckpoint=await preview('checkpoints',{id:checkpoint});
 const beforePath=await preview('projects',{id:path});
 await db.exec("insert into public.tutor_release_controls(capability,enabled) values('manual',true) on conflict(capability) do update set enabled=true");
 // Release the public tutor commands inside the disposable database.
 await db.exec("create or replace function public.lemma_plan_released() returns boolean language sql stable security invoker set search_path='' as 'select true'");
 await authenticated(async()=>{
  const tutor=async p=>(await q('select public.tutor_owner_command($1,$2,$3,$4::jsonb) result',[owner,'n239-tutor-delete',checkpoint,JSON.stringify(p)]))[0].result;
  const started=await tutor({operation:'start',operationId:randomUUID(),expectedVersion:0,question:'Why does the conclusion hold?'});
  assert.equal(started.status,'submitted');
  assert.equal((await tutor({operation:'manual',operationId:randomUUID(),turnId:started.turnId,
   expectedVersion:1,messageId:randomUUID(),body:'A saved tutor explanation.'})).status,'completed');
 });
 const [untouched]=await q('select status from public.checkpoints where id=$1',[checkpoint]);
 const [saved]=await q('select turn_id,body from public.tutor_replies where user_id=$1',[owner]);
 assert.equal(untouched.status,'not_started','the transcript is the only reason ordinary deletion must refuse');
 assert.equal(saved.body,'A saved tutor explanation.');
 const protectedTutor=/saved tutor conversation/;
 await assert.rejects(preview('checkpoints',{id:checkpoint}),protectedTutor,'the checkpoint preview must not issue a token');
 await assert.rejects(preview('projects',{id:path}),protectedTutor,'the containing Path preview must not issue a token');
 await assert.rejects(deleteRow('checkpoints',checkpoint,beforeCheckpoint.token),protectedTutor,'existing consent cannot remove a newly saved conversation');
 await assert.rejects(deleteRow('projects',path,beforePath.token),protectedTutor);
 await authenticated(async()=>{
  await assert.rejects(q('delete from public.checkpoints where id=$1',[checkpoint]),protectedTutor);
  await assert.rejects(q('delete from public.projects where id=$1',[path]),protectedTutor);
 });
 assert.deepEqual(await q('select turn_id,body from public.tutor_replies where turn_id=$1',[saved.turn_id]),[saved]);
 await authenticated(async()=>{
  await q("select public.lemma_trash_project($1,'Tutor and deletion')",[path]);
  await q('select public.lemma_purge_project($1)',[path]);
 });
 assert.deepEqual(await q('select id from public.projects where id=$1',[path]),[]);
 assert.deepEqual(await q('select turn_id from public.tutor_replies where turn_id=$1',[saved.turn_id]),[],
  'the explicitly confirmed permanent Path purge removes the conversation');
}

async function atlasDeleteRestriction(kind){
 const subject=randomUUID(),concept=randomUUID(),peer=randomUUID();
 await q("insert into public.subjects(id,user_id,name,glyph,hue) values($1,$2,$3,'P','cyan')",[subject,owner,'Protected ideas '+kind]);
 await q("insert into public.concepts(id,user_id,subject_id,slug,name) values($1,$3,$4,'protected','Protected idea'),($2,$3,$4,'peer','Peer idea')",[concept,peer,owner,subject]);
 const original=await preview('concepts',{id:concept});
 if(kind==='instruction')await q("insert into public.instruction_events(user_id,concept_id,origin) values($1,$2,'tutor')",[owner,concept]);
 if(kind==='cued')await q('insert into public.attempts(user_id,cued) values($1,array[$2]::uuid[])',[owner,concept]);
 if(kind==='semantic')await q("insert into public.atlas_links(user_id,from_id,to_id,kind,status,origin) values($1,$2,$3,'analogous','approved','tutor')",[owner,concept,peer]);
 const snapshot=()=>q(`select
  (select to_jsonb(c) from public.concepts c where id=$1) concept,
  (select jsonb_agg(to_jsonb(e) order by id) from public.instruction_events e where concept_id=$1) instruction,
  (select jsonb_agg(to_jsonb(a) order by id) from public.attempts a where $1=any(cued)) cued,
  (select jsonb_agg(to_jsonb(l) order by id) from public.atlas_links l where from_id=$1 or to_id=$1) links`,[concept]);
 const before=await snapshot();
 await assert.rejects(preview('concepts',{id:concept}),/learning evidence|semantic links/i,
  'a protected idea must not receive a deletion token for an operation its evidence guard refuses');
 await assert.rejects(deleteRow('concepts',concept,original.token),/learning evidence|semantic links/i,
  'evidence added after preview is rechecked under the confirmation locks');
 assert.deepEqual(await snapshot(),before,'refusal preserves the concept and every protected record');
 await assert.rejects(preview('concepts',{id:concept},other),/changed or not found/,'preview remains owner-bound');
}

try{
 await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;
 create schema auth;create schema extensions;create table auth.users(id uuid primary key);
 create function auth.uid() returns uuid language sql as $a$select coalesce(nullif(coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb->>'sub','')::uuid,nullif(current_setting('test.uid',true),'')::uuid)$a$;
 create function extensions.gen_random_bytes(n int) returns bytea language sql as $b$select decode(repeat('00',n),'hex')$b$;
 grant usage on schema auth to authenticated,service_role;grant execute on function auth.uid() to authenticated,service_role;`);
 await db.exec(oauthProviderSchemaSql);
 const dir=new URL('../../../supabase/migrations/',import.meta.url);
 const sorted=(await readdir(dir)).filter(n=>n.endsWith('.sql')&&!n.includes('_storage')).sort();
 const isN239=name=>name.includes('_n239_');
 const mainFirst=process.env.N239_MAIN_FIRST==='1';
 const files=mainFirst?[...sorted.filter(name=>!isN239(name)),...sorted.filter(isN239)]:sorted;
 console.log(`Testing ${files.length} migrations in ${mainFirst?'main-first upgrade':'fresh timestamp'} order`);
 for(const file of files){
  if(process.env.N239_WITHOUT_MCP_FIX==='1'&&file.includes('_n239_mcp_integrity'))continue;
  try{await db.exec(await readFile(new URL(file,dir),'utf8'));}catch(e){throw Error(file+': '+e.message)}
 }
 const canExecute=async fn=>(await q("select has_function_privilege('anon',$1,'EXECUTE') anon,has_function_privilege('authenticated',$1,'EXECUTE') authenticated,has_function_privilege('service_role',$1,'EXECUTE') service",[fn]))[0];
 assert.deepEqual(await canExecute('public.mcp_commit(uuid,text,text,text,jsonb)'),{anon:false,authenticated:false,service:true},'replacement preserves service-role-only commit authority');
 assert.deepEqual(await canExecute('public.undo_action(uuid,bigint,boolean)'),{anon:false,authenticated:true,service:true},'replacement preserves Undo authority');
 assert.deepEqual(await canExecute('public.n239_mcp_delete_scope(uuid,text,jsonb,boolean)'),{anon:false,authenticated:false,service:true},'the replaced deletion preview remains service-role-only');
 assert.deepEqual(await canExecute('public.n239_checkpoint_has_saved_tutor(uuid,uuid)'),{anon:false,authenticated:false,service:false},'the shared preview/trigger predicate remains private');
 await q('insert into auth.users(id) values($1),($2)',[owner,other]);
 for(const [id,secret] of [[owner,'a'.repeat(48)],[other,'b'.repeat(48)]])await q("insert into public.settings(user_id,connector_secret) values($1,$2)",[id,secret]);
 await q("insert into public.projects(id,user_id,slug,title,goal,status,prompt) values($1,$2,'n239-mcp','MCP','Proof','active','Base')",[project,owner]);
 await q("insert into public.checkpoints(id,user_id,project_id,code,position,title,objective,criterion,steps,status,recheck_level,recheck_due) values($1,$2,$3,'CP1',1,'Proof','Prove','Proof accepted','[\"Proof\"]','demonstrated',2,current_date+30)",[cp,owner,project]);
 await q("insert into public.sessions(id,user_id,project_id,number,goal,style,checkpoint_id) values($1,$2,$3,1,'Proof','socratic',$4)",[session,owner,project,cp]);
 const progress=[{op:'rpc',fn:'save_progress',args:{p_user_id:owner,p_project_id:project,p_session_id:session,p_payload:{events:[{kind:'recheck',text:'One clean delayed proof',outcome:'demonstrated'}]}}}];
 const legacy=structuredClone(progress),legacyOperation=randomUUID();
 legacy[0].args.operation_id=legacyOperation;
 await q("insert into public.command_receipts(user_id,operation_id,resource,result) values($1,$2,'mcp_save_progress',$3::jsonb)",
  [owner,legacyOperation,JSON.stringify({request:progress[0].args,receipt:{action:12345}})]);
 await assert.rejects(commit('save_progress',legacy),/Operation ID reused/,
  'a pre-cutover receipt from an untrusted writer cannot acknowledge a progress command');
 const receipt=await commit('save_progress',progress),retry=await commit('save_progress',progress);
 assert.deepEqual(retry,receipt,'lost acknowledgement replays exact action/receipt');
 const saved=(await q("select trusted_writer_version,result from public.command_receipts where user_id=$1 and resource='mcp_save_progress' and operation_id<>$2",
  [owner,legacyOperation]))[0];
 assert.equal(saved.trusted_writer_version,1);
 assert.match(saved.result._request_sha256,/^[0-9a-f]{64}$/);
 assert.equal(saved.result.request,undefined,'the receipt stores only a digest of the submitted proof');
 assert.equal((await q('select count(*)::int n from public.session_events where session_id=$1',[session]))[0].n,1,'one learner answer creates one event');
 const checkpoint=(await q('select recheck_level,recheck_due from public.checkpoints where id=$1',[cp]))[0];
 assert.equal(checkpoint.recheck_level,3);assert.ok(checkpoint.recheck_due,'retry cannot retire scheduled recheck');
 const intentional=structuredClone(progress);intentional[0].args.operation_id=randomUUID();
 await commit('save_progress',intentional);
 assert.equal((await q('select count(*)::int n from public.session_events where session_id=$1',[session]))[0].n,2,'explicit different operation records a second real observation');
 intentional[0].args.p_payload.events[0].text='Different retry';
 await assert.rejects(commit('save_progress',intentional),/Operation ID reused/);
 console.log('PASS #1819 owner-scoped replay, intentional repeat and changed-payload conflict');

 await q("insert into public.sources(id,user_id,project_id,title,short,filename,status) values($1,$2,$3,'Scan','scan','scan.pdf','ready')",[source,owner,project]);
 await q("insert into public.source_pages(user_id,source_id,page,body,label,confidence) select $1,$2,n,'','00'||n,'check' from generate_series(1,10)n",[owner,source]);
 const pages=who=>Array.from({length:10},(_,i)=>({op:'update',table:'source_pages',where:{source_id:source,page:i+1},expected:{body:''},values:{body:who+' '+(i+1)}}));
 await commit('save_pages',pages('First'));
 await assert.rejects(commit('save_pages',pages('Second')),/Row changed/);
 assert.equal((await q("select count(*)::int n from public.source_pages where source_id=$1 and body like 'First %'",[source]))[0].n,10);
 console.log('PASS #1818 all ten first-committed page bodies survive a conflicting batch');

 const prompt=text=>[{op:'update',table:'projects',where:{id:project},expected:{prompt:'Base'},values:{prompt:'Base\n'+text}}];
 await commit('set_prompt',prompt('First'));
 await assert.rejects(commit('set_prompt',prompt('Second')),/Row changed/);
 assert.equal((await q('select prompt from public.projects where id=$1',[project]))[0].prompt,'Base\nFirst');
 console.log('PASS #1809 stale prompt append reports conflict and preserves committed instruction');

 const note=(await q("insert into public.notes(user_id,project_id,type,front,back) values($1,$2,'basic','Original','Proof') returning *",[owner,project]))[0];
 const proposal=(await q("insert into public.proposals(user_id,project_id,kind,origin,payload) values($1,$2,'card_edit','chatgpt',$3::jsonb) returning *",[owner,project,JSON.stringify({note_no:note.no,front:'Older suggestion'})]))[0];
 assert.equal(proposal.base_target_versions.notes[note.id],note.version,'old clients receive target snapshot at insertion');
 await q("update public.notes set type='cloze',front='{{c1::A}} and {{c2::B}}' where id=$1",[note.id]);
 await q('select public.lemma_reconcile_cards($1,$2)',[owner,note.id]);
 const second=(await q('select * from public.cards where note_id=$1 and ord=2',[note.id]))[0];
 await q("insert into public.reviews(user_id,card_id,rating,reviewed_at,state_before,duration_ms,prev) values($1,$2,3,now(),0,0,'{}')",[owner,second.id]);
 await assert.rejects(commit('decide',[{op:'rpc',fn:'approve_proposal',args:{p_id:proposal.id}}]),/target changed/);
 assert.equal((await q('select count(*)::int n from public.reviews where card_id=$1',[second.id]))[0].n,1);
 assert.equal((await q('select count(*)::int n from public.cards where id=$1',[second.id]))[0].n,1);
 assert.equal((await q('select status from public.proposals where id=$1',[proposal.id]))[0].status,'pending');
 await q("update public.proposals set base_target_versions='{}' where id=$1",[proposal.id]);
 await assert.rejects(commit('decide',[{op:'rpc',fn:'approve_proposal',args:{p_id:proposal.id}}]),/old card edit has no target version/);
 assert.equal((await q('select count(*)::int n from public.reviews where card_id=$1',[second.id]))[0].n,1,'pre-upgrade versionless proposal refuses rather than destroying the later grade');
 console.log('PASS #1814 stale proposal preserves cloze sibling, grade and pending approval');

 const [firstTarget,secondTarget]=await q(
  "insert into public.notes(user_id,project_id,front,back) values($1,$2,'First target','First proof'),($1,$2,'Second target','Second proof') returning id,no,version",
  [owner,project]);
 const originalPayload={note_no:firstTarget.no,back:'Proposed edit'};
 const retargetedPayload={...originalPayload,note_no:secondTarget.no};
 const retargetId=(await q(
  "insert into public.proposals(user_id,project_id,kind,origin,payload) values($1,$2,'card_edit','chatgpt',$3::jsonb) returning id",
  [owner,project,JSON.stringify(originalPayload)]))[0].id;
 const updateTarget=()=>q('update public.proposals set payload=$2::jsonb where id=$1',[retargetId,JSON.stringify(retargetedPayload)]);
 await q("select set_config('test.uid',$1,false)",[owner]);
 await db.exec('set role authenticated');
 await assert.rejects(updateTarget(),/Proposal target changed/,'legacy updates cannot reuse a pending proposal for another note');
 await q("update public.proposals set payload=payload||'{\"back\":\"Edited suggestion\"}'::jsonb where id=$1",[retargetId]);
 await db.exec('reset role');

 // Recreate a pending row retargeted before the fix, with only the first note's snapshot.
 await db.exec('alter table public.proposals disable trigger zz_n239_mcp_proposal_version_guard');
 await updateTarget();
 await db.exec('alter table public.proposals enable trigger zz_n239_mcp_proposal_version_guard');
 const currentSecond=(await q("update public.notes set back='New proof from another device' where id=$1 returning front,back,version",
  [secondTarget.id]))[0];
 const decide=id=>commit('decide',[{op:'rpc',fn:'approve_proposal',args:{p_id:id}}]);
 await assert.rejects(decide(retargetId),/no target version/,'approval cannot use the first note version to edit the second note');
 assert.deepEqual((await q('select front,back,version from public.notes where id=$1',[secondTarget.id]))[0],currentSecond);
 assert.equal((await q('select status from public.proposals where id=$1',[retargetId]))[0].status,'pending');

 await db.exec('set role authenticated');
 const successor=(await q('select public.revise_proposal($1,$2::jsonb,null,$3::jsonb) r',
  [retargetId,JSON.stringify(retargetedPayload),JSON.stringify({notes:{[secondTarget.id]:currentSecond.version}})]))[0].r;
 await db.exec('reset role');
 assert.equal((await decide(successor.id)).result.note_no,secondTarget.no);
 assert.equal((await q('select back from public.notes where id=$1',[secondTarget.id]))[0].back,retargetedPayload.back);
 console.log('PASS #1814 same-row retargeting is blocked and a revision with the new target version can be approved');

 const empty=randomUUID();await q("insert into public.projects(id,user_id,slug,title,goal,status) values($1,$2,'n239-delete','Delete','Proof','active')",[empty,owner]);
 const initial=await preview('projects',{id:empty});
 assert.equal(initial.counts.projects,1);assert.equal(initial.counts.notes,0);
 await q("insert into public.notes(user_id,project_id,type,front,back) select $1,$2,'basic','Proof '||n,'Proof' from generate_series(1,25)n",[owner,empty]);
 await assert.rejects(commit('delete',[{op:'delete',table:'projects',where:{id:empty},expectedScope:initial.token}]),/scope changed/);
 assert.equal((await q('select count(*)::int n from public.notes where project_id=$1',[empty]))[0].n,25);
 await assert.rejects(preview('projects',{id:empty},other),/not found/);
 const current=await preview('projects',{id:empty});assert.equal(current.counts.notes,25);
 const deleted=await commit('delete',[{op:'delete',table:'projects',where:{id:empty},expectedScope:current.token}]);
 assert.equal((await q('select count(*)::int n from public.notes where project_id=$1',[empty]))[0].n,0);
 await service(()=>q('select public.undo_action($1,$2,false)',[owner,deleted.action]));
 assert.equal((await q('select count(*)::int n from public.notes where project_id=$1',[empty]))[0].n,25,'confirmed cascade remains undoable');
 const modified=await preview('projects',{id:empty});
 await q("update public.notes set back='Updated proof' where project_id=$1",[empty]);
 await assert.rejects(commit('delete',[{op:'delete',table:'projects',where:{id:empty},expectedScope:modified.token}]),/scope changed/);
 await q("insert into public.styles(user_id,key,name,instructions,icon) values($1,'ncritical','Critical test','Ask one proof','sparkles')",[owner]);
 const stylePreview=await preview('styles',{user_id:owner,key:'ncritical'});
 await q("update public.projects set style='ncritical' where id=$1",[empty]);
 await assert.rejects(commit('delete',[{op:'delete',table:'styles',where:{user_id:owner,key:'ncritical'},expectedScope:stylePreview.token}]),/Style is used/);
 await assert.rejects(preview('styles',{user_id:owner,key:'ncritical'}),/Style is used/);
 assert.equal((await q("select count(*)::int n from public.styles where user_id=$1 and key='ncritical'",[owner]))[0].n,1,'logical style references survive even without an FK');
 await db.exec('set role authenticated');
 await assert.rejects(q('select public.n239_mcp_delete_scope($1,$2,$3::jsonb,false)',[owner,'projects',JSON.stringify({id:empty})]),/permission denied/);
 await db.exec('reset role');
 console.log('PASS #1817 changed children/content refuse stale consent; exact preview/delete/Undo and owner ACL pass');

 // Incident #1514's cascade-count coverage belongs at the actual database
 // reader now. Populate every original link plus unrelated and foreign graphs.
 const pageBody='N239_PAGE_SECRET_'.repeat(1250).slice(0,20000);
 const transcript='N239_TRANSCRIPT_SECRET_'.repeat(30).slice(0,600);
 const graph=async(user,slug)=>{
  const g=Object.fromEntries(['subject','project','source','first','second','concept','related','session','note','comment'].map(key=>[key,randomUUID()]));
  await q("insert into public.subjects(id,user_id,name,glyph,hue) values($1,$2,$3,'M','cyan')",[g.subject,user,slug]);
  await q("insert into public.projects(id,user_id,subject_id,slug,title,goal,status) values($1,$2,$3,$4,'Graph','Count the dependency scope','active')",[g.project,user,g.subject,slug]);
  await q("insert into public.sources(id,user_id,project_id,title,short,filename,status) values($1,$2,$3,'Scan','scan','scan.pdf','ready')",[g.source,user,g.project]);
  await q("insert into public.source_pages(user_id,source_id,page,body) values($1,$2,1,$3),($1,$2,2,$3)",[user,g.source,pageBody]);
  await q("insert into public.concepts(id,user_id,subject_id,slug,name) values($1,$2,$3,'first','First'),($4,$2,$3,'second','Second')",[g.concept,user,g.subject,g.related]);
  await q("insert into public.concept_links(user_id,from_id,to_id,kind) values($1,$2,$3,'related')",[user,g.concept,g.related]);
  await q("insert into public.checkpoints(id,user_id,project_id,code,position,title,objective,criterion,steps,source_id) values($1,$2,$3,'CP1',1,'First','Prove','Proof accepted','[\"Proof\"]',$4),($5,$2,$3,'CP2',2,'Second','Prove','Proof accepted','[\"Proof\"]',$4)",[g.first,user,g.project,g.source,g.second]);
  await q('insert into public.checkpoint_prereqs(user_id,checkpoint_id,prereq_id) values($1,$2,$3)',[user,g.second,g.first]);
  await q('insert into public.checkpoint_concepts(user_id,checkpoint_id,concept_id) values($1,$2,$3),($1,$4,$5)',[user,g.first,g.concept,g.second,g.related]);
  await q("insert into public.sessions(id,user_id,project_id,number,goal,style,checkpoint_id) values($1,$2,$3,1,'Proof','socratic',$4)",[g.session,user,g.project,g.first]);
  await q("insert into public.session_events(user_id,session_id,checkpoint_id,kind,body) values($1,$2,$3,'note',$4),($1,$2,$3,'note',$4)",[user,g.session,g.first,transcript]);
  await q("insert into public.misconceptions(user_id,project_id,concept_id,label) values($1,$2,$3,'Check the converse')",[user,g.project,g.concept]);
  await q("insert into public.notes(id,user_id,project_id,checkpoint_id,session_id,concept_id,source_id,type,front,back) values($1,$2,$3,$4,$5,$6,$7,'reverse','A statement','Its converse')",[g.note,user,g.project,g.first,g.session,g.concept,g.source]);
  await q('select public.lemma_reconcile_cards($1,$2)',[user,g.note]);
  await q("insert into public.card_comments(id,user_id,note_id,body) values($1,$2,$3,'Please explain the converse')",[g.comment,user,g.note]);
  await q("insert into public.reviews(user_id,card_id,rating,state_before,duration_ms,prev) select $1,id,3,0,0,'{}' from public.cards where user_id=$1 and note_id=$2",[user,g.note]);
  return g;
 };
 const targetGraph=await graph(owner,'n239-count-target');
 const unrelatedGraph=await graph(owner,'n239-count-unrelated');
 const foreignGraph=await graph(other,'n239-count-target');
 // Both FK endpoints matter: an outside checkpoint depending on the target
 // contributes the edge, without pulling the outside checkpoint into deletion.
 await q('insert into public.checkpoint_prereqs(user_id,checkpoint_id,prereq_id) values($1,$2,$3)',[owner,unrelatedGraph.first,targetGraph.first]);
 await q("insert into public.concept_links(user_id,from_id,to_id,kind) values($1,$2,$3,'related')",[owner,unrelatedGraph.concept,targetGraph.concept]);
 const nonempty=counts=>Object.fromEntries(Object.entries(counts).filter(([,count])=>count>0));
 const bookScope=await preview('sources',{id:targetGraph.source});
 assert.deepEqual(nonempty(bookScope.counts),{sources:1,source_pages:2,checkpoint_sources:2},
  'a book preview must not count unlinked notes, checkpoints or the cards and grades that survive unchanged as deletions');
 assert.deepEqual(bookScope.unlinked,{checkpoints:2,notes:1},'only actual SET NULL recipients are counted as unlinked');
 await assert.rejects(preview('subjects',{id:targetGraph.subject}),/Cannot delete.*projects/,
  'a project using the subject prevents a usable preview token');

 const graphScope=await preview('projects',{id:targetGraph.project});
 assert.deepEqual(nonempty(graphScope.counts),{
  projects:1,sources:1,source_pages:2,checkpoints:2,checkpoint_prereqs:2,
  checkpoint_concepts:2,checkpoint_sources:2,sessions:1,session_events:2,misconceptions:1,
  notes:1,cards:2,card_comments:1,reviews:2
 },'project scope follows every dependency once and excludes unrelated/foreign rows');
 assert.deepEqual(graphScope.unlinked,{},'rows reached by both CASCADE and SET NULL are counted only as deleted');
 const conceptScope=await preview('concepts',{id:targetGraph.concept});
 assert.deepEqual(nonempty(conceptScope.counts),{
  concepts:1,concept_links:2,checkpoint_concepts:1
 },'concept scope includes incoming and outgoing links without following links back to unrelated parents');
 assert.deepEqual(conceptScope.unlinked,{misconceptions:1,notes:1});
 for(const result of [bookScope,graphScope,conceptScope]){
  assert.deepEqual(Object.keys(result).sort(),['counts','token','unlinked']);
  assert.match(result.token,/^[0-9a-f]{64}$/);
  const serialized=JSON.stringify(result);
  assert.ok(serialized.length<4096,'the database returns compact counts and a hash');
  assert.ok(!serialized.includes('N239_PAGE_SECRET_')&&!serialized.includes('N239_TRANSCRIPT_SECRET_'),'page and transcript bodies never enter the preview response');
 }
 for(const g of [unrelatedGraph,foreignGraph]){
  await q("update public.source_pages set body='Outside edit' where source_id=$1",[g.source]);
  await q("update public.session_events set body='Outside observation' where session_id=$1",[g.session]);
  await q("update public.notes set back='Outside proof' where id=$1",[g.note]);
 }
 assert.deepEqual(await preview('projects',{id:targetGraph.project}),graphScope,'unrelated and foreign data changes cannot alter the consent scope');
 assert.equal((await q('select count(*)::int n from public.source_pages where source_id=$1 and body=$2',[targetGraph.source,pageBody]))[0].n,2,'read-only preview retains both full source pages');
 assert.equal((await q('select count(*)::int n from public.session_events where session_id=$1 and body=$2',[targetGraph.session,transcript]))[0].n,2,'read-only preview retains both full transcript rows');

 const [linkedLater]=await q("insert into public.notes(user_id,project_id,source_id,front,back) values($1,$2,$3,'New citation','Keep this link') returning id",
  [owner,targetGraph.project,targetGraph.source]);
 const deleteBook=(id,token)=>commit('delete',[{op:'delete',table:'sources',where:{id},expectedScope:token}]);
 await assert.rejects(deleteBook(targetGraph.source,bookScope.token),/scope changed/,
  'a new link from a surviving note requires fresh consent');
 assert.equal((await q('select source_id from public.notes where id=$1',[linkedLater.id]))[0].source_id,targetGraph.source);
 await q('update public.notes set source_id=null where id=$1',[linkedLater.id]);

 const [card]=await q('select id,reps,due from public.cards where note_id=$1 and ord=1',[targetGraph.note]);
 const grade=await commit('grade',[{op:'rpc',fn:'record_review',args:{p_card:card.id,p_rating:3,
  expected:{reps:card.reps,due:card.due},p_next:{state:2,due:'2030-01-01T00:00:00Z',stability:2,difficulty:5,
   last_review:'2026-12-05T00:00:00Z',step:0,reps:card.reps+1,lapses:0}}}]);
 assert.deepEqual(await preview('sources',{id:targetGraph.source}),bookScope,'a grade on a retained card does not expand the book deletion scope');
 const citationsBefore=await q('select to_jsonb(c) row from public.checkpoint_sources c where source_id=$1 order by to_jsonb(c)::text',[targetGraph.source]);
 const pagesBefore=await q('select to_jsonb(p) row from public.source_pages p where source_id=$1 order by to_jsonb(p)::text',[targetGraph.source]);
 const bookDeletion=await deleteBook(targetGraph.source,bookScope.token);
 const effects=await q('select op,table_name,count(distinct row_pk)::int n from public.action_changes where action_no=$1 group by op,table_name',
  [bookDeletion.action]);
 const countsFor=op=>Object.fromEntries(effects.filter(effect=>effect.op===op).map(effect=>[effect.table_name,effect.n]));
 assert.deepEqual(countsFor('delete'),nonempty(bookScope.counts),'book preview deletion counts match the committed journal');
 assert.deepEqual(countsFor('update'),bookScope.unlinked,'book preview unlink counts match the committed journal');
 assert.equal((await q('select source_id from public.notes where id=$1',[targetGraph.note]))[0].source_id,null);
 assert.deepEqual((await q('select id,card_id from public.reviews where id=$1',[grade.result]))[0],{id:grade.result,card_id:card.id});

 await q('begin');
 try {
  await db.exec('set local role service_role');
  await q('select public.undo_action($1,$2,false)',[owner,bookDeletion.action]);
  await q('update public.sources set project_id=$2 where id=$1',[targetGraph.source,unrelatedGraph.project]);
  await assert.rejects(q('set constraints bug2103_checkpoint_source_project_complete immediate'),/same project and owner/,
   'BUG2103 the completed inverse still enforces citation project ownership');
 } finally {await q('rollback');}
 assert.equal((await q('select count(*)::int n from public.sources where id=$1',[targetGraph.source]))[0].n,0,
  'BUG2103 an invalid completion rolls the entire inverse back');
 assert.equal((await q('select undone_by from public.actions where no=$1',[bookDeletion.action]))[0].undone_by,null);
 await service(()=>q('select public.undo_action($1,$2,false)',[owner,bookDeletion.action]));
 assert.deepEqual(await q('select to_jsonb(c) row from public.checkpoint_sources c where source_id=$1 order by to_jsonb(c)::text',[targetGraph.source]),
  citationsBefore,'BUG2103 cited-book Undo restores every checkpoint citation');
 assert.deepEqual(await q('select to_jsonb(p) row from public.source_pages p where source_id=$1 order by to_jsonb(p)::text',[targetGraph.source]),
  pagesBefore,'BUG2103 cited-book Undo restores the exact source pages');
 assert.equal((await q('select source_id from public.notes where id=$1',[targetGraph.note]))[0].source_id,targetGraph.source);
 assert.equal((await q('select count(*)::int n from public.reviews where id=$1',[grade.result]))[0].n,1,
  'BUG2103 cited-book Undo preserves the retained grade');
 await q('begin');
 try {
  await q("select set_config('lemma.tool','undo',true)");
  await db.exec('set local role authenticated');
  await assert.rejects(q('insert into public.checkpoint_sources(user_id,checkpoint_id,source_id) values($1,$2,$3)',
   [owner,targetGraph.first,unrelatedGraph.source]),/same project and owner/,
   'BUG2103 a caller-set tool label cannot attest to a historical citation');
 } finally {await q('rollback');}

 const [noteSource]=await q("insert into public.sources(user_id,project_id,title,short,filename,status) values($1,$2,'Note source','note-source','notes.pdf','ready') returning id",
  [owner,targetGraph.project]);
 await q('update public.notes set source_id=$2 where id=$1',[targetGraph.note,noteSource.id]);
 const noteScope=await preview('sources',{id:noteSource.id});
 assert.deepEqual(noteScope.unlinked,{notes:1});
 const deletionToUndo=await deleteBook(noteSource.id,noteScope.token);
 await service(()=>q('select public.undo_action($1,$2,false)',[owner,deletionToUndo.action]));
 assert.equal((await q('select source_id from public.notes where id=$1',[targetGraph.note]))[0].source_id,noteSource.id,
  'Undo restores the book link without reverting the retained grade');
 assert.equal((await q('select count(*)::int n from public.reviews where id=$1',[grade.result]))[0].n,1);
 console.log('PASS #1514 migrated full dependency counts, both link endpoints, owner isolation and compact body-free preview');
 console.log('PASS #1817 book preview matches deletion and unlink effects; retained grades preserve consent and survive Undo');

 const blocked=[];
 for(const [name,check] of [
  ['Undo restores stale versioned card edits',()=>restoreCardEdit(false)],
  ['Undo preserves unversioned legacy card edits',()=>restoreCardEdit(true)],
  ['ordinary proposal inserts cannot impersonate Undo',rejectsSpoofedProposalUndo],
  ['Reader Undo completion guards retain telemetry and reject mismatched layer redo',readerUndoCompletionGuards],
  ['checkpoint and Path previews report saved Tutor conversations',tutorDeleteRestriction],
  ...['instruction','cued','semantic'].map(kind=>['concept preview reports protected '+kind,()=>atlasDeleteRestriction(kind)]),
 ]){
  try{await check();console.log('PASS '+name)}catch(error){blocked.push(name);console.error('FAIL '+name+': '+error.message)}
 }
 assert.deepEqual(blocked,[],'N239 rework regressions');
}finally{await db.close()}
