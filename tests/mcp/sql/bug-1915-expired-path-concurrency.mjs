// BUG1915: expiry candidates must still be expired after waiting for restore/re-trash on the project row.
// Native PostgreSQL only: two authenticated connections race; the fixture connection observes the actual lock.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readdir,readFile} from 'node:fs/promises';
import {setTimeout as wait} from 'node:timers/promises';
import {oauthProviderSchemaSql} from '../../fixtures/oauth-consent/provider-schema.mjs';
const {default:pg}=await import(process.env.PG_MODULE||'pg');
const {Client}=pg;
const host=process.env.N195_PG_SOCKET;
let connection;
if(host){
 if(!host.startsWith('/')||host.includes('..'))throw Error('An absolute isolated local PostgreSQL socket directory is required');
 connection={host,port:Number(process.env.N195_PG_PORT||5432),user:'postgres'};
}else{
 const url=new URL(process.env.NOTIF_TEST_DATABASE_URL||'postgres://invalid');
 if(!['postgres:','postgresql:'].includes(url.protocol)||!['localhost','127.0.0.1','[::1]'].includes(url.hostname)
  ||url.username!=='postgres'||url.password!=='test-only'||url.pathname!=='/lemma_test'||url.search)
  throw Error('Use N195_PG_SOCKET or the isolated localhost lemma_test PostgreSQL service');
 connection={host:url.hostname.replace(/^\[|\]$/g,''),port:Number(url.port||5432),user:'postgres',password:'test-only'};
}
const name='lemma_bug1915_'+randomUUID().replaceAll('-','');
const client=async database=>{const db=new Client({...connection,database});await db.connect();return db;};
const admin=await client('postgres');
let schema,a,b;
try{
 await admin.query('create database '+name);
 schema=await client(name);
 for(const role of ['anon','authenticated','service_role']){
  if(!(await schema.query('select 1 from pg_roles where rolname=$1',[role])).rowCount)await schema.query('create role '+role);
 }
 await schema.query(`
  create schema auth; create schema extensions; create table auth.users(id uuid primary key);
  create function auth.uid() returns uuid language sql as $$ select nullif(current_setting('test.uid',true),'')::uuid $$;
  create function extensions.gen_random_bytes(n int) returns bytea language sql as $$ select decode(repeat('00',n),'hex') $$;
  grant usage on schema auth to authenticated; grant execute on function auth.uid() to authenticated;
 `);
 await schema.query(oauthProviderSchemaSql);
 const one=async(sql,args=[])=>(await schema.query(sql,args)).rows[0];
 const contract=()=>one(`select p.oid, p.proowner, p.proacl, p.prosecdef, p.proconfig, p.provolatile,
  p.proparallel, p.proisstrict, p.proleakproof, p.prolang,
  pg_get_function_arguments(p.oid) as arguments, pg_get_function_result(p.oid) as result
  from pg_proc p where p.oid='public.lemma_purge_expired_projects()'::regprocedure`);
 const dir=new URL('../../../supabase/migrations/',import.meta.url);
 const names=(await readdir(dir)).filter(n=>n.endsWith('.sql')&&!n.includes('_storage')).sort();
 const n299='20261218010000_n299_path_status.sql';
 assert(names.includes(n299));
 let originalContract;
 for(const file of names){
  await schema.query(await readFile(new URL(file,dir),'utf8'));
  if(file===n299)originalContract=await contract();
 }
 assert.deepEqual(await contract(),originalContract,'replacement preserves signature, ownership, grants and function settings');

 const owner=randomUUID(),subject=randomUUID();
 await schema.query('insert into auth.users(id) values($1)',[owner]);
 await schema.query('insert into public.settings(user_id,connector_secret) values($1,$2)',[owner,'c'.repeat(48)]);
 await schema.query("insert into public.subjects(id,user_id,name,glyph,hue) values($1,$2,'Analysis','∫','cyan')",[subject,owner]);
 a=await client(name);b=await client(name);
 for(const c of [a,b]){
  await c.query("select set_config('test.uid',$1,false)",[owner]);
  await c.query('set role authenticated');
  await c.query("set statement_timeout='15s'");
 }
 const call=async(c,sql,args=[])=>(await c.query(sql,args)).rows[0].r;
 const trash=(c,path)=>call(c,'select public.lemma_trash_project($1,$2) r',[path.id,path.title]);
 const restore=path=>call(a,'select public.lemma_restore_deleted_project($1) r',[path.id]);
 const sweep=()=>call(b,'select public.lemma_purge_expired_projects() r');
 const state=path=>one(`select p.status, d.requested_at, d.purge_after,
  d.purge_after > now() as future, d.purge_after = d.requested_at + interval '7 days' as seven_days,
  d.cleanup_txid, d.cleanup_pid from public.projects p left join public.project_deletions d
  on d.user_id=p.user_id and d.project_id=p.id where p.id=$1`,[path.id]);
 const outbox=async()=>(await schema.query('select * from public.storage_cleanup order by id')).rows;
 const content=async path=>{
  const rows={};
  for(const [table,column,id] of path.content){
   rows[table]=(await schema.query(`select to_jsonb(t) as row from public.${table} t where ${column}=$1 order by to_jsonb(t)::text`,[id])).rows;
  }
  return rows;
 };
 async function seed(title){
  const path={id:randomUUID(),title},cp=randomUUID(),session=randomUUID(),concept=randomUUID(),note=randomUUID(),card=randomUUID(),source=randomUUID();
  path.sourceKey=owner+'/'+source+'.pdf';
  await schema.query("insert into public.projects(id,user_id,subject_id,slug,title,goal,status) values($1,$2,$3,$4,$5,'Study','active')",[path.id,owner,subject,'p-'+path.id,title]);
  await schema.query("insert into public.checkpoints(id,user_id,project_id,code,position,title,objective,criterion,steps) values($1,$2,$3,'CP1',1,'Sets','Know sets','Proof','[\"Explain\"]')",[cp,owner,path.id]);
  await schema.query("insert into public.sessions(id,user_id,project_id,number,goal,style,checkpoint_id) values($1,$2,$3,1,'Sets','socratic',$4)",[session,owner,path.id,cp]);
  await schema.query("insert into public.session_events(user_id,session_id,checkpoint_id,kind,body,outcome) values($1,$2,$3,'attempt','A set is…','demonstrated')",[owner,session,cp]);
  await schema.query("insert into public.concepts(id,user_id,subject_id,slug,name) values($1,$2,$3,$4,'Open set')",[concept,owner,subject,'c-'+concept]);
  await schema.query('insert into public.checkpoint_concepts(user_id,checkpoint_id,concept_id) values($1,$2,$3)',[owner,cp,concept]);
  await schema.query("insert into public.notes(id,user_id,project_id,session_id,concept_id,front,back) values($1,$2,$3,$4,$5,'What is an open set?','Answer')",[note,owner,path.id,session,concept]);
  await schema.query('insert into public.cards(id,user_id,note_id,ord) values($1,$2,$3,1)',[card,owner,note]);
  await schema.query("insert into public.reviews(user_id,card_id,rating,state_before,duration_ms,prev) values($1,$2,3,0,500,'{}')",[owner,card]);
  await schema.query("insert into public.sources(id,user_id,project_id,title,short,storage_path) values($1,$2,$3,'Analysis notes','AN',$4)",[source,owner,path.id,path.sourceKey]);
  await schema.query("insert into public.source_pages(user_id,source_id,page,body) values($1,$2,1,'Open sets')",[owner,source]);
  path.content=[['checkpoints','id',cp],['sessions','id',session],['session_events','session_id',session],
   ['concepts','id',concept],['checkpoint_concepts','checkpoint_id',cp],['notes','id',note],['cards','id',card],
   ['reviews','card_id',card],['sources','id',source],['source_pages','source_id',source]];
  path.before=await content(path);
  for(const [table,rows] of Object.entries(path.before))assert.equal(rows.length,1,table+' fixture is populated');
  return path;
 }
 const expire=async(path,days)=>{
  await trash(a,path);
  await schema.query("update public.project_deletions set purge_after=now()-$2::int*interval '1 day' where project_id=$1",[path.id,days]);
 };
 async function race(path,retrash){
  await a.query('begin');
  let pending;
  try{
   assert.equal((await restore(path)).status,'active');
   assert.equal((await state(path)).future,false,'B can still see the old committed expired marker');
   pending=sweep().then(value=>({value}),error=>({error}));
   const deadline=Date.now()+5000;
   let activity;
   while(Date.now()<deadline){
    activity=await one('select wait_event_type, pg_blocking_pids(pid) as blockers from pg_stat_activity where pid=$1',[b.processID]);
    if(activity?.wait_event_type==='Lock'&&activity.blockers.includes(a.processID))break;
    await wait(15);
   }
   assert.equal(activity?.wait_event_type,'Lock','B must be waiting on a PostgreSQL lock before A can commit');
   assert(activity.blockers.includes(a.processID),'B must be blocked by connection A');
   const renewed=retrash?await trash(a,path):null;
   await a.query('commit');
   const result=await pending;
   if(result.error)throw result.error;
   return {renewed,result:result.value};
  }finally{
   await a.query('rollback');
   if(pending)await pending;
  }
 }
 async function survives(path,renewed){
  const current=await state(path);
  assert(current,'the restored and re-trashed path must survive the stale expiry candidate');
  assert.equal(current.status,'archived');
  assert.equal(current.future,true,'the renewed deletion marker must retain its future deadline');
  assert.equal(current.seven_days,true,'re-trash starts a fresh seven-day grace period');
  assert.equal(current.purge_after.toISOString(),new Date(renewed.purgeAfter).toISOString());
  assert.equal(current.requested_at.toISOString(),new Date(renewed.requestedAt).toISOString());
  assert.equal(current.cleanup_txid,null);
  assert.equal(current.cleanup_pid,null);
  assert.deepEqual(await content(path),path.before,'all seeded content must survive unchanged');
 }
 async function gone(path){
  assert.equal(await state(path),undefined,'the eligible path must be permanently deleted');
  assert.equal((await one('select count(*)::int n from public.project_deletions where project_id=$1',[path.id])).n,0);
  for(const [table,rows] of Object.entries(await content(path)))assert.equal(rows.length,0,table+' must be purged');
 }

 // Issue #1915's exact schedule: restore A without committing, block B's sweep, re-trash A, then commit.
 const renewedPath=await seed('Path A renewed grace');
 await expire(renewedPath,2);
 const beforeOutbox=await outbox();
 const first=await race(renewedPath,true);
 await survives(renewedPath,first.renewed);
 assert.deepEqual(await outbox(),beforeOutbox,'skipping a renewed marker must not enqueue any storage cleanup');
 assert.deepEqual(first.result,{purged:0,remaining:0,pendingFiles:0});
 console.log('PASS BUG1915: blocked expiry sweep preserves the renewed marker and every content row');

 // A skipped renewed marker must not abort the sweep or prevent a later genuinely expired path from purging.
 const expiredPath=await seed('Still expired');
 await schema.query("update public.project_deletions set purge_after=now()-interval '2 days' where project_id=$1",[renewedPath.id]);
 await expire(expiredPath,1);
 const second=await race(renewedPath,true);
 await survives(renewedPath,second.renewed);
 await gone(expiredPath);
 assert.deepEqual(second.result,{purged:1,remaining:0,pendingFiles:1});
 assert.deepEqual((await outbox()).map(row=>[row.project_id,row.bucket,row.object_key]),[[expiredPath.id,'sources',expiredPath.sourceKey]]);
 console.log('PASS BUG1915: skipping a renewed candidate still purges the next expired path');

 // Restoring without re-trashing also skips cleanly, with no new cleanup work.
 const restoredPath=await seed('Restored survivor');
 await expire(restoredPath,1);
 const beforeRestoreOutbox=await outbox();
 const third=await race(restoredPath,false);
 assert.equal((await state(restoredPath)).status,'active');
 assert.equal((await state(restoredPath)).purge_after,null);
 assert.deepEqual(await content(restoredPath),restoredPath.before);
 assert.deepEqual(await outbox(),beforeRestoreOutbox);
 assert.deepEqual(third.result,{purged:0,remaining:0,pendingFiles:1});

 // Explicit Delete now remains independent of expiry, even on the just-renewed future marker.
 assert.equal((await state(renewedPath)).future,true);
 const manual=await call(a,'select public.lemma_purge_project($1) r',[renewedPath.id]);
 assert.equal(manual.projectId,renewedPath.id);
 assert.equal(manual.pendingFiles,2);
 await gone(renewedPath);
 assert.deepEqual((await outbox()).map(row=>row.object_key).sort(),[expiredPath.sourceKey,renewedPath.sourceKey].sort());
 assert.deepEqual(await content(restoredPath),restoredPath.before);
 console.log('PASS BUG1915: restored candidates skip and manual Delete now purges an unexpired path');
}finally{
 await a?.query('rollback').catch(()=>{});
 await a?.end().catch(()=>{});await b?.end().catch(()=>{});await schema?.end().catch(()=>{});
 await admin.query('drop database if exists '+name+' with (force)').catch(()=>{});
 await admin.end();
}
