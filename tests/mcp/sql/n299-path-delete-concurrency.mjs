// N299 (review of 1ea87e6): status changes, trash, restore and purge of one path serialize on its row, and each sees
// the committed state of the other. Native PostgreSQL only: independent clients must actually wait on the lock.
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
 // Use the already-provisioned CI PostgreSQL service, never a Supabase URL.
 const url=new URL(process.env.NOTIF_TEST_DATABASE_URL||'postgres://invalid');
 if(!['postgres:','postgresql:'].includes(url.protocol)||!['localhost','127.0.0.1','[::1]'].includes(url.hostname)
  ||url.username!=='postgres'||url.password!=='test-only'||url.pathname!=='/lemma_test'||url.search)
  throw Error('Use N195_PG_SOCKET or the isolated localhost lemma_test PostgreSQL service');
 connection={host:url.hostname.replace(/^\[|\]$/g,''),port:Number(url.port||5432),user:'postgres',password:'test-only'};
}
const name='lemma_n299_'+randomUUID().replaceAll('-','');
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
 const dir=new URL('../../../supabase/migrations/',import.meta.url);
 const names=(await readdir(dir)).filter(n=>n.endsWith('.sql')&&!n.includes('_storage')).sort();
 assert(names.includes('20261218010000_n299_path_status.sql'));
 for(const file of names)await schema.query(await readFile(new URL(file,dir),'utf8'));
 const owner=randomUUID();
 await schema.query('insert into auth.users(id) values($1)',[owner]);
 await schema.query('insert into public.settings(user_id,connector_secret) values($1,$2)',[owner,'c'.repeat(48)]);
 const path=async title=>{
  const id=randomUUID();
  await schema.query("insert into public.projects(id,user_id,slug,title,goal,status) values($1,$2,$3,$4,'Study','active')",[id,owner,'p-'+id.slice(0,8),title]);
  return id;
 };
 a=await client(name);b=await client(name);
 for(const c of [a,b]){await c.query("select set_config('test.uid',$1,false)",[owner]);await c.query('set role authenticated');}
 const call=(c,sql,args)=>c.query(sql,args).then(r=>({ok:true,value:r.rows[0]?.r}),error=>({ok:false,error:String(error.message)}));
 /** `first` runs in an open transaction on a; `second` starts on b, must wait on the lock, then sees a's commit. */
 async function compete(first,second){
  await a.query('begin');
  const r1=await first(a);
  const pending=second(b);
  const deadline=Date.now()+5000;
  let blocked=false;
  while(Date.now()<deadline){
   blocked=(await schema.query("select wait_event_type='Lock' as blocked from pg_stat_activity where pid=$1",[b.processID])).rows[0]?.blocked;
   if(blocked)break;
   await wait(15);
  }
  await a.query('commit');
  const r2=await pending;
  assert.equal(blocked,true,'the competing call must wait on the open transaction');
  return [r1,r2];
 }
 const trash=(c,id,title)=>call(c,'select public.lemma_trash_project($1,$2) r',[id,title]);
 const restore=(c,id)=>call(c,'select public.lemma_restore_deleted_project($1) r',[id]);
 const purge=(c,id)=>call(c,'select public.lemma_purge_project($1) r',[id]);
 const status=(c,id,value)=>call(c,'select public.lemma_set_project_status($1,$2) r',[id,value]);
 const state=async id=>(await schema.query('select p.status, d.project_id is not null as deleted from public.projects p left join public.project_deletions d on d.project_id=p.id where p.id=$1',[id])).rows[0]??null;

 // A restore committed first: the waiting purge finds the path out of Deleted and erases nothing.
 const one=await path('One');
 assert.equal((await trash(a,one,'One')).ok,true);
 const [restored,blockedPurge]=await compete(c=>restore(c,one),c=>purge(c,one));
 assert.equal(restored.ok,true);
 assert.match(blockedPurge.error,/not in Deleted/);
 assert.deepEqual(await state(one),{status:'active',deleted:false});

 // A purge committed first: the waiting restore finds nothing to restore.
 assert.equal((await trash(a,one,'One')).ok,true);
 const [purged,blockedRestore]=await compete(c=>purge(c,one),c=>restore(c,one));
 assert.equal(purged.ok,true);
 assert.match(blockedRestore.error,/not found in Deleted/);
 assert.equal(await state(one),null);

 // A move to Deleted committed first: the waiting status change is refused.
 const two=await path('Two');
 const [trashed,blockedStatus]=await compete(c=>trash(c,two,'Two'),c=>status(c,two,'paused'));
 assert.equal(trashed.ok,true);
 assert.match(blockedStatus.error,/restore it from there/);
 assert.deepEqual(await state(two),{status:'archived',deleted:true});

 // A status change committed first: the waiting move to Deleted still records the path's new status to restore.
 const three=await path('Three');
 const [paused,laterTrash]=await compete(c=>status(c,three,'paused'),c=>trash(c,three,'Three'));
 assert.equal(paused.ok,true);
 assert.equal(laterTrash.ok,true);
 assert.deepEqual(await state(three),{status:'archived',deleted:true});
 assert.equal((await restore(a,three)).value.status,'paused');
 console.log('PASS N299 native PostgreSQL: status, trash, restore and purge serialize on the path');
}finally{
 await a?.end().catch(()=>{});await b?.end().catch(()=>{});await schema?.end().catch(()=>{});
 await admin.query('drop database if exists '+name+' with (force)').catch(()=>{});
 await admin.end();
}
