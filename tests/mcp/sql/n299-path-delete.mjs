// N299: deleting a path (Deleted for 7 days, restore, Delete now, expiry) erases every row about it, its concepts with
// their links in other paths, and its journal entries, and touches nothing of another path or another account.
import assert from 'node:assert/strict';
import {readdir,readFile} from 'node:fs/promises';
import {oauthProviderSchemaSql} from '../../fixtures/oauth-consent/provider-schema.mjs';
const {PGlite}=await import(process.env.PGLITE_MODULE||'@electric-sql/pglite');
const db=new PGlite();
const q=async(s,p=[])=>(await db.query(s,p)).rows;
const one=async(s,p=[])=>(await q(s,p))[0];
const owner='11111111-1111-1111-1111-111111111111';
const undo=async no=>one('select public.undo_action($1,$2) r',[owner,no]);
const lastAction=async tool=>(await one("select max(no)::int n from public.actions where user_id=$1 and tool=$2",[owner,tool])).n;
const other='22222222-2222-2222-2222-222222222222';
const u=n=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0');
const as=async who=>{
 await db.exec('reset role');
 await q("select set_config('test.uid',$1,false)",[who]);
 await db.exec('set role authenticated');
};
const root=()=>db.exec('reset role');
/** Every base table with a project_id column, and the number of rows each holds for a project. */
const projectRows=async project=>{
 const tables=(await q("select c.table_name t from information_schema.columns c join information_schema.tables t on t.table_schema=c.table_schema and t.table_name=c.table_name where c.table_schema='public' and c.column_name='project_id' and t.table_type='BASE TABLE' order by 1")).map(r=>r.t);
 const out={};
 for(const t of tables){const n=(await one(`select count(*)::int n from public.${t} where project_id=$1`,[project])).n;if(n)out[t]=n;}
 return out;
};
/** A fingerprint of everything one account owns, to prove another account is untouched. */
const accountRows=async who=>{
 const tables=(await q("select c.table_name t from information_schema.columns c join information_schema.tables t on t.table_schema=c.table_schema and t.table_name=c.table_name where c.table_schema='public' and c.column_name='user_id' and t.table_type='BASE TABLE' order by 1")).map(r=>r.t);
 const out={};
 for(const t of tables)out[t]=(await one(`select count(*)::int n from public.${t} where user_id=$1`,[who])).n;
 return out;
};

/** One account's two paths: A (to delete) and B, sharing concept `shared`; B also has its own concept `kept`. */
async function seed(who,base){
 const ids={subject:u(base+1),a:u(base+2),b:u(base+3),cpA1:u(base+4),cpA2:u(base+5),cpB:u(base+6),sessionA:u(base+7),sessionB:u(base+8),
  shared:u(base+9),onlyA:u(base+10),kept:u(base+11),sourceA:u(base+12),itemA:u(base+13),itemB:u(base+14),taskA:u(base+15),blockA:u(base+16),
  entryA:u(base+17),deadlineA:u(base+18),threadA:u(base+19),turnA:u(base+20),inkA:u(base+21)};
 await q("insert into public.settings(user_id,connector_secret) values($1,$2)",[who,(who===owner?'a':'b').repeat(48)]);
 await q("insert into public.subjects(id,user_id,name,glyph,hue) values($1,$2,'Analysis','∫','cyan')",[ids.subject,who]);
 await q("insert into public.projects(id,user_id,subject_id,slug,title,goal,status) values($1,$2,$3,'analysis-1','Analysis 1 Probability','Study','active')",[ids.a,who,ids.subject]);
 await q("insert into public.projects(id,user_id,subject_id,slug,title,goal,status) values($1,$2,$3,'complex','Complex Analysis','Study','active')",[ids.b,who,ids.subject]);
 const steps=JSON.stringify(['Explain']);
 await q("insert into public.checkpoints(id,user_id,project_id,code,position,title,objective,criterion,steps) values($1,$2,$3,'CP1',1,'Sets','Know sets','Proof',$4::jsonb)",[ids.cpA1,who,ids.a,steps]);
 await q("insert into public.checkpoints(id,user_id,project_id,code,position,title,objective,criterion,steps) values($1,$2,$3,'CP2',2,'Maps','Know maps','Proof',$4::jsonb)",[ids.cpA2,who,ids.a,steps]);
 await q("insert into public.checkpoints(id,user_id,project_id,code,position,title,objective,criterion,steps) values($1,$2,$3,'CP1',1,'Plane','Know the plane','Proof',$4::jsonb)",[ids.cpB,who,ids.b,steps]);
 await q("insert into public.sessions(id,user_id,project_id,number,goal,style,checkpoint_id) values($1,$2,$3,1,'Sets','socratic',$4)",[ids.sessionA,who,ids.a,ids.cpA1]);
 await q("insert into public.sessions(id,user_id,project_id,number,goal,style,checkpoint_id) values($1,$2,$3,1,'Plane','socratic',$4)",[ids.sessionB,who,ids.b,ids.cpB]);
 await q("insert into public.session_events(user_id,session_id,checkpoint_id,kind,body,outcome) values($1,$2,$3,'attempt','A set is…','demonstrated')",[who,ids.sessionA,ids.cpA1]);
 for(const [id,slug,name] of [[ids.shared,'open-set','Open set'],[ids.onlyA,'indicator','Indicator function'],[ids.kept,'holomorphic','Holomorphic']])
  await q("insert into public.concepts(id,user_id,subject_id,slug,name) values($1,$2,$3,$4,$5)",[id,who,ids.subject,slug,name]);
 for(const [cp,c] of [[ids.cpA1,ids.shared],[ids.cpA2,ids.onlyA],[ids.cpB,ids.shared],[ids.cpB,ids.kept]])
  await q("insert into public.checkpoint_concepts(user_id,checkpoint_id,concept_id) values($1,$2,$3)",[who,cp,c]);
 await q("insert into public.atlas_links(id,user_id,from_id,to_id,kind,origin,rationale) values($1,$2,$3,$4,'uses_technique','user','Open sets first')",[u(base+30),who,ids.shared,ids.kept]);
 for(const [project,session,front] of [[ids.a,ids.sessionA,'What is an indicator?'],[ids.b,ids.sessionB,'What is holomorphic?']]){
  const note=(await one("insert into public.notes(user_id,project_id,session_id,front,back) values($1,$2,$3,$4,'Answer') returning id",[who,project,session,front])).id;
  const card=(await one("insert into public.cards(user_id,note_id,ord) values($1,$2,1) returning id",[who,note])).id;
  await q("insert into public.reviews(user_id,card_id,rating,state_before,duration_ms,prev) values($1,$2,3,0,500,'{}')",[who,card]);
 }
 await q("insert into public.sources(id,user_id,project_id,title,short,storage_path) values($1,$2,$3,'Probability notes','PN',$4)",[ids.sourceA,who,ids.a,who+'/'+ids.sourceA+'.pdf']);
 for(const [project,session,concept] of [[ids.a,ids.sessionA,ids.shared],[ids.b,ids.sessionB,ids.shared],[ids.b,ids.sessionB,ids.kept]])
  await q("insert into public.evidence(user_id,occurred_at,session_id,project_id,concept_id,level,outcome,kind,origin) values($1,'2026-11-20T10:00:00Z',$2,$3,$4,'use','pass','attempt','migration')",[who,session,project,concept]);
 const attemptA=(await one("insert into public.attempts(user_id,project_id,session_id,item_kind) values($1,$2,$3,'practice') returning id",[who,ids.a,ids.sessionA])).id;
 await q("insert into public.attempt_tags(user_id,attempt_id,concept_id,facet) values($1,$2,$3,'use')",[who,attemptA,ids.onlyA]);
 await q("insert into public.attempts(user_id,project_id,session_id,item_kind,cued) values($1,$2,$3,'practice',$4::uuid[])",[who,ids.b,ids.sessionB,`{${ids.shared},${ids.kept}}`]);
 await q("insert into public.items(id,user_id,origin,text,fingerprint,checkpoint_id) values($1,$2,'tutor_generated','Prove A∩B is open','fa',$3)",[ids.itemA,who,ids.cpA1]);
 await q("insert into public.items(id,user_id,origin,text,fingerprint,cued) values($1,$2,'tutor_generated','Is z² holomorphic?','fb',$3::uuid[])",[ids.itemB,who,`{${ids.shared},${ids.kept}}`]);
 await q("insert into public.tasks(id,user_id,title,project_id,checkpoint_id) values($1,$2,'Read chapter 1',$3,$4)",[ids.taskA,who,ids.a,ids.cpA1]);
 await q("insert into public.deadlines(id,user_id,title,kind,due_kind,due_date,project_id) values($1,$2,'Midterm','exam','date','2026-12-20',$3)",[ids.deadlineA,who,ids.a]);
 await q("insert into public.calendar_blocks(id,user_id,kind,title,starts_at,ends_at,time_zone,project_id,task_id) values($1,$2,'study','Probability','2026-12-02T09:00:00Z','2026-12-02T10:00:00Z','UTC',$3,$4)",[ids.blockA,who,ids.a,ids.taskA]);
 await q("insert into public.study_entries(id,user_id,source,intent,project_id,status) values($1,$2,'timer','Sets',$3,'saved')",[ids.entryA,who,ids.a]);
 await q("insert into public.study_intervals(user_id,entry_id,kind,started_at,ended_at) values($1,$2,'focus','2026-11-30T09:00:00Z','2026-11-30T09:25:00Z')",[who,ids.entryA]);
 await q("insert into public.study_events(user_id,entry_id,kind,related_kind,related_id) values($1,$2,'notice','task',$3)",[who,ids.entryA,ids.taskA]);
 await q("insert into public.tutor_threads(id,user_id,project_id,checkpoint_id) values($1,$2,$3,$4)",[ids.threadA,who,ids.a,ids.cpA1]);
 await q("insert into public.tutor_turns(id,client_turn_id,user_id,thread_id,sequence,snapshot) values($1,$2,$3,$4,1,'{}')",[ids.turnA,u(base+22),who,ids.threadA]);
 await q("insert into public.tutor_turn_attachments(id,user_id,turn_id,position,kind,mime_type,byte_size) values($1,$2,$3,0,'drawing','image/png',100)",[ids.inkA,who,ids.turnA]);
 // An earlier edit of path A's note and path B's note in one action: the journal keeps only path B's half.
 await q("update public.notes set back='Edited' where user_id=$1",[who]);
 // Paths that use A's concepts only through an attempt tag (Topology) or a practice topic (Measure).
 Object.assign(ids,{c:u(base+40),d:u(base+41),cpD:u(base+42),tagOnly:u(base+43),topicOnly:u(base+44)});
 await q("insert into public.projects(id,user_id,subject_id,slug,title,goal,status) values($1,$2,$3,'topology','Topology','Study','active')",[ids.c,who,ids.subject]);
 await q("insert into public.projects(id,user_id,subject_id,slug,title,goal,status) values($1,$2,$3,'measure','Measure','Study','active')",[ids.d,who,ids.subject]);
 await q("insert into public.checkpoints(id,user_id,project_id,code,position,title,objective,criterion,steps) values($1,$2,$3,'CP1',1,'Sigma','Know sigma','Proof',$4::jsonb)",[ids.cpD,who,ids.d,steps]);
 for(const [id,slug,name] of [[ids.tagOnly,'preimage','Preimage'],[ids.topicOnly,'support','Support']])
  await q("insert into public.concepts(id,user_id,subject_id,slug,name) values($1,$2,$3,$4,$5)",[id,who,ids.subject,slug,name]);
 for(const c of [ids.tagOnly,ids.topicOnly])await q("insert into public.checkpoint_concepts(user_id,checkpoint_id,concept_id) values($1,$2,$3)",[who,ids.cpA2,c]);
 const attemptC=(await one("insert into public.attempts(user_id,project_id,item_kind) values($1,$2,'practice') returning id",[who,ids.c])).id;
 await q("insert into public.attempt_tags(user_id,attempt_id,concept_id,facet) values($1,$2,$3,'use')",[who,attemptC,ids.tagOnly]);
 await q("insert into public.practice_topics(id,user_id,title,next_due_date,checkpoint_id,concept_id) values($1,$2,'Supports','2026-12-10',$3,$4)",[u(base+45),who,ids.cpD,ids.topicOnly]);
 // A note, card and review in A, edited and then deleted before A is trashed: their history must go with A.
 const doomed=(await one("insert into public.notes(user_id,project_id,front,back) values($1,$2,'Doomed note front','Doomed note back') returning id",[who,ids.a])).id;
 const doomedCard=(await one("insert into public.cards(user_id,note_id,ord) values($1,$2,1) returning id",[who,doomed])).id;
 await q("insert into public.reviews(user_id,card_id,rating,state_before,duration_ms,prev) values($1,$2,3,0,500,'{}')",[who,doomedCard]);
 await q("update public.notes set back='Doomed note edited' where id=$1",[doomed]);
 await q("delete from public.notes where id=$1",[doomed]);
 Object.assign(ids,{doomed,doomedCard});
 return ids;
}

try{
 await db.exec("create role anon; create role authenticated; create role service_role; create schema auth; create schema extensions; create table auth.users(id uuid primary key)");
 await db.exec(oauthProviderSchemaSql);
 await db.exec("create function auth.uid() returns uuid language sql as $auth$ select coalesce(nullif(coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb->>'sub','')::uuid,nullif(current_setting('test.uid',true),'')::uuid) $auth$");
 await db.exec("create function extensions.gen_random_bytes(n int) returns bytea language sql as $bytes$select decode(repeat('00',n),'hex')$bytes$");
 await db.exec("grant usage on schema auth to authenticated; grant execute on function auth.uid() to authenticated");
 const dir=new URL('../../../supabase/migrations/',import.meta.url);
 const names=(await readdir(dir)).filter(n=>n.endsWith('.sql')&&!n.includes('_storage')).sort();
 assert(names.includes('20261218010000_n299_path_status.sql'));
 for(const name of names)await db.exec(await readFile(new URL(name,dir),'utf8'));
 await q('insert into auth.users(id) values($1),($2)',[owner,other]);
 const mine=await seed(owner,100),theirs=await seed(other,200);
 // Both accounts are past the Atlas cutover, where evidence is frozen against ordinary deletes.
 await q("update public.settings set atlas_migrated_at=now() where user_id=$1",[owner]);
 await q("update public.settings set atlas_migrated_at=now() where user_id=$1",[other]);
 const theirsBefore=await accountRows(other);
 assert.ok(Object.keys(await projectRows(mine.a)).length>=10,'the fixture covers the path broadly');

 // The confirmation sheet's preview, including the concept shared with Complex Analysis.
 await as(owner);
 const preview=(await one('select public.lemma_project_delete_preview($1) p',[mine.a])).p;
 // Every kind of reference counts: Topology uses one only through an attempt tag, Measure only through a practice topic.
 assert.deepEqual(preview,{title:'Analysis 1 Probability',checkpoints:2,sessions:1,cards:1,sources:1,timeEntries:1,tasks:1,calendarBlocks:1,
  concepts:4,sharedConcepts:3,sharedPaths:['Complex Analysis','Measure','Topology']});

 // Moving to Deleted needs the exact name; the path leaves the library and waits 7 days in Deleted.
 await assert.rejects(q("select public.lemma_trash_project($1,'analysis 1 probability')",[mine.a]),/Type the path's name exactly/);
 const trashed=(await one("select public.lemma_trash_project($1,'Analysis 1 Probability') t",[mine.a])).t;
 assert.equal(Math.round((Date.parse(trashed.purgeAfter)-Date.parse(trashed.requestedAt))/86400000),7);
 assert.equal((await one('select count(*)::int n from public.projects where id=$1',[mine.a])).n,0);
 const listed=(await q('select public.lemma_archived_project_summaries() r')).map(r=>r.r);
 assert.deepEqual(listed.map(r=>[r.id,Boolean(r.deletion)]),[[mine.a,true]]);
 await assert.rejects(q("select public.lemma_set_project_status($1,'active')",[mine.a]),/restore it from there/);
 await assert.rejects(q("select public.lemma_trash_project($1,'Analysis 1 Probability')",[mine.a]),/already in Deleted/);

 // Restore returns it with its status; nothing was removed.
 const restored=(await one('select public.lemma_restore_deleted_project($1) r',[mine.a])).r;
 assert.equal(restored.status,'active');
 assert.equal((await one('select count(*)::int n from public.project_deletions')).n,0);
 await root();
 assert.ok(Object.keys(await projectRows(mine.a)).length>=10);

 // Undo keeps Deleted and the status together. Undoing the move to Deleted brings the path back and cancels its
 // erasure; undoing a restore puts it back in Deleted; another writer moving it out of archived also cancels it.
 await as(owner);
 await q("select public.lemma_trash_project($1,'Analysis 1 Probability')",[mine.a]);
 await undo(await lastAction('delete_path'));
 await root();
 assert.deepEqual(await one('select status from public.projects where id=$1',[mine.a]),{status:'active'});
 assert.equal((await one('select count(*)::int n from public.project_deletions where project_id=$1',[mine.a])).n,0);
 await as(owner);
 assert.equal((await one('select public.lemma_purge_expired_projects() r')).r.purged,0);
 await q("select public.lemma_trash_project($1,'Analysis 1 Probability')",[mine.a]);
 await q('select public.lemma_restore_deleted_project($1)',[mine.a]);
 await undo(await lastAction('restore_deleted_path'));
 await root();
 assert.deepEqual(await one('select status from public.projects where id=$1',[mine.a]),{status:'archived'});
 assert.equal((await one('select count(*)::int n from public.project_deletions where project_id=$1',[mine.a])).n,1);
 // The MCP edits status directly (service role): leaving archived takes the path out of Deleted, in the same action.
 await q("update public.projects set status='paused' where id=$1",[mine.a]);
 assert.equal((await one('select count(*)::int n from public.project_deletions where project_id=$1',[mine.a])).n,0);
 await q("update public.project_deletions set purge_after=now()-interval '1 minute' where project_id=$1",[mine.a]);
 await as(owner);
 assert.equal((await one('select public.lemma_purge_expired_projects() r')).r.purged,0);
 await q("select public.lemma_set_project_status($1,'active')",[mine.a]);
 await root();
 assert.ok(Object.keys(await projectRows(mine.a)).length>=10,'undo and status changes never erased the path');

 // Nobody else can trash, restore, preview or purge it; a purge needs Deleted first; no direct writes or helpers.
 await as(other);
 await assert.rejects(q('select public.lemma_project_delete_preview($1)',[mine.a]),/Path not found/);
 await assert.rejects(q("select public.lemma_trash_project($1,'Analysis 1 Probability')",[mine.a]),/Path not found/);
 await assert.rejects(q('select public.lemma_purge_project($1)',[mine.a]),/not in Deleted/);
 await as(owner);
 await assert.rejects(q('select public.lemma_purge_project($1)',[mine.a]),/not in Deleted/);
 await assert.rejects(q("insert into public.project_deletions(user_id,project_id,title,previous_status,purge_after) values($1,$2,'x','active',now())",[owner,mine.a]),/permission denied/);
 await assert.rejects(q('select public.lemma_purge_project_rows($1,$2)',[owner,mine.a]),/permission denied/);
 await assert.rejects(q('select public.lemma_project_purge_active($1)',[owner]),/permission denied/);

 // Ordinary deletes still meet the concept and evidence guards: the purge marker is the only new way past them.
 await root();
 await assert.rejects(q('delete from public.concepts where user_id=$1 and id=$2',[owner,mine.shared]),/learning evidence or semantic links/);
 await assert.rejects(q('delete from public.evidence where user_id=$1 and project_id=$2',[owner,mine.a]),/frozen after Atlas cutover/);

 // Delete now.
 await as(owner);
 await q("select public.lemma_trash_project($1,'Analysis 1 Probability')",[mine.a]);
 const purged=(await one('select public.lemma_purge_project($1) r',[mine.a])).r;
 assert.equal(purged.pendingFiles,2);
 // Its files wait in the owner's outbox until the app has removed them and said so; nobody else can see or clear them.
 const pending=(await q('select public.lemma_storage_cleanup_pending() r')).map(r=>r.r);
 assert.deepEqual(pending.map(f=>[f.bucket,f.key]).sort(),[['sources',owner+'/'+mine.sourceA+'.pdf'],['tutor-ink',owner+'/'+mine.inkA]]);
 await as(other);
 assert.equal((await q('select public.lemma_storage_cleanup_pending() r')).length,0);
 assert.equal((await one('select public.lemma_storage_cleanup_done($1::uuid[]) n',[pending.map(f=>f.id)])).n,0);
 await as(owner);
 assert.equal((await one('select public.lemma_storage_cleanup_done($1::uuid[]) n',[[pending[0].id]])).n,1);
 assert.equal((await q('select public.lemma_storage_cleanup_pending() r')).length,1,'an unacknowledged file is offered again');
 assert.equal((await one('select public.lemma_storage_cleanup_done($1::uuid[]) n',[[pending[1].id]])).n,1);
 assert.equal((await q('select public.lemma_storage_cleanup_pending() r')).length,0);
 await root();
 assert.deepEqual(await projectRows(mine.a),{});
 for(const [table,column,id] of [['projects','id',mine.a],['checkpoints','id',mine.cpA1],['sessions','id',mine.sessionA],['tasks','id',mine.taskA],
  ['calendar_blocks','id',mine.blockA],['study_entries','id',mine.entryA],['deadlines','id',mine.deadlineA],['items','id',mine.itemA],
  ['tutor_turn_attachments','id',mine.inkA],['study_events','entry_id',mine.entryA],['study_intervals','entry_id',mine.entryA],
  ['concepts','id',mine.shared],['concepts','id',mine.onlyA],['atlas_links','from_id',mine.shared],['project_deletions','project_id',mine.a]])
  assert.equal((await one(`select count(*)::int n from public.${table} where ${column}=$1`,[id])).n,0,table+' still has '+id);
 // Complex Analysis keeps its cards and its own concept with its evidence; the deleted shared concept's links and
 // evidence there are gone.
 assert.equal((await one('select count(*)::int n from public.projects where id=$1',[mine.b])).n,1);
 assert.equal((await one('select count(*)::int n from public.cards c join public.notes n on n.id=c.note_id where n.project_id=$1',[mine.b])).n,1);
 assert.deepEqual((await q('select concept_id from public.evidence where project_id=$1',[mine.b])).map(r=>r.concept_id),[mine.kept]);
 assert.deepEqual((await q('select concept_id from public.checkpoint_concepts where checkpoint_id=$1',[mine.cpB])).map(r=>r.concept_id),[mine.kept]);
 // Attempts are append-only history: Complex Analysis's attempt keeps the ids it cued.
 assert.deepEqual((await one('select cued from public.attempts where project_id=$1',[mine.b])).cued,[mine.shared,mine.kept]);
 assert.deepEqual((await one('select cued from public.items where id=$1',[mine.itemB])).cued,[mine.kept]);
 assert.equal((await one('select count(*)::int n from public.concepts where id=$1',[mine.kept])).n,1);
 // The journal no longer holds anything about path A or its concepts; the mixed edit keeps path B's half.
 for(const id of [mine.a,mine.cpA1,mine.cpA2,mine.onlyA,mine.taskA,mine.entryA,mine.blockA,mine.sourceA,mine.threadA,mine.doomed,mine.doomedCard])
  assert.equal((await one("select count(*)::int n from public.action_changes where row_pk::text like '%'||$1||'%' or coalesce(old::text,'') like '%'||$1||'%' or coalesce(new::text,'') like '%'||$1||'%'",[id])).n,0,'journal still mentions '+id);
 const doomedHistory=who=>one("select count(*)::int n from public.action_changes c join public.actions a on a.no=c.action_no where a.user_id=$1 and (coalesce(c.old::text,'') like '%Doomed note%' or coalesce(c.new::text,'') like '%Doomed note%')",[who]);
 assert.equal((await doomedHistory(owner)).n,0,'content deleted before the path was trashed is gone from the journal');
 assert.equal((await doomedHistory(other)).n,3,'the other account keeps its own history');
 assert.ok((await one("select count(*)::int n from public.action_changes c join public.actions a on a.no=c.action_no where a.user_id=$1 and c.table_name='projects' and c.row_pk->>'id'=$2",[owner,mine.c])).n>0,
  'Topology keeps its history');
 // Topology loses only the attempt tag on the deleted concept; Measure's practice topic is unlinked from it.
 assert.equal((await one('select count(*)::int n from public.attempt_tags where concept_id=$1',[mine.tagOnly])).n,0);
 assert.equal((await one('select count(*)::int n from public.attempts where project_id=$1',[mine.c])).n,1);
 assert.deepEqual(await one('select concept_id from public.practice_topics where checkpoint_id=$1',[mine.cpD]),{concept_id:null});
 // The shared concept's own history is gone; Complex Analysis's surviving rows may still name it in their history.
 assert.equal((await one("select count(*)::int n from public.action_changes where row_pk::text like '%'||$1||'%'",[mine.shared])).n,0);
 assert.equal((await one("select count(*)::int n from public.action_changes c join public.actions a on a.no=c.action_no where a.user_id=$1 and c.table_name='notes' and c.new->>'back'='Edited'",[owner])).n,1);
 assert.equal((await one("select count(*)::int n from public.actions where user_id=$1 and tool in ('purge_path','delete_path') and summary='Delete path permanently'",[owner])).n,0);
 // Another account is exactly as it was.
 assert.deepEqual(await accountRows(other),theirsBefore);
 assert.equal((await one('select count(*)::int n from public.concepts where id=$1',[theirs.shared])).n,1);

 // After 7 days a path in Deleted is purged when its owner next opens Paths, and only then.
 await as(owner);
 await q("select public.lemma_trash_project($1,'Complex Analysis')",[mine.b]);
 assert.equal((await one('select public.lemma_purge_expired_projects() r')).r.purged,0);
 await root();
 await q("update public.project_deletions set purge_after=now()-interval '1 minute' where project_id=$1",[mine.b]);
 await as(owner);
 const expired=(await one('select public.lemma_purge_expired_projects() r')).r;
 assert.equal(expired.purged,1);
 await root();
 assert.deepEqual(await projectRows(mine.b),{});
 assert.equal((await one('select count(*)::int n from public.concepts where user_id=$1',[owner])).n,0);
 assert.deepEqual(await accountRows(other),theirsBefore);

 // Expired paths are erased five per call; the app calls again while some remain.
 for(let i=0;i<6;i++){
  await root();
  await q("insert into public.projects(id,user_id,slug,title,goal,status) values($1,$2,$3,$4,'Study','active')",[u(300+i),owner,'batch-'+i,'Batch '+i]);
  await as(owner);
  await q('select public.lemma_trash_project($1,$2)',[u(300+i),'Batch '+i]);
 }
 await root();
 await q("update public.project_deletions set purge_after=now()-interval '1 minute' where user_id=$1",[owner]);
 await as(owner);
 assert.deepEqual((await one('select public.lemma_purge_expired_projects() r')).r,{purged:5,remaining:1,pendingFiles:0});
 assert.deepEqual((await one('select public.lemma_purge_expired_projects() r')).r,{purged:1,remaining:0,pendingFiles:0});
 await root();
 assert.equal((await one("select count(*)::int n from public.projects where user_id=$1 and slug like 'batch-%'",[owner])).n,0);

 // Grants: signed-in callers only; the purge internals and helpers are never callable from the browser.
 for(const fn of ['lemma_project_delete_preview(uuid)','lemma_trash_project(uuid,text)','lemma_restore_deleted_project(uuid)','lemma_purge_project(uuid)','lemma_purge_expired_projects()',
  'lemma_storage_cleanup_pending(integer)','lemma_storage_cleanup_done(uuid[])']){
  assert.equal((await one(`select has_function_privilege('anon','public.${fn}','EXECUTE') ok`)).ok,false,fn);
  assert.equal((await one(`select has_function_privilege('authenticated','public.${fn}','EXECUTE') ok`)).ok,true,fn);
 }
 for(const fn of ['lemma_purge_project_rows(uuid,uuid)','lemma_project_purge_active(uuid)','lemma_project_concepts(uuid,uuid)',
  'lemma_concept_project_refs(uuid)','lemma_journal_row_on_path(jsonb,jsonb,uuid,text[])','lemma_project_deletion_follows_status()'])
  for(const role of ['anon','authenticated'])
   assert.equal((await one(`select has_function_privilege('${role}','public.${fn}','EXECUTE') ok`)).ok,false,role+' '+fn);
 for(const table of ['project_deletions','storage_cleanup'])for(const privilege of ['INSERT','UPDATE','DELETE','TRUNCATE'])
  assert.equal((await one(`select has_table_privilege('authenticated','public.${table}','${privilege}') ok`)).ok,false,table+' '+privilege);
 console.log('n299 path delete: ok');
}finally{await db.close();}
