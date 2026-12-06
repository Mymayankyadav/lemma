// N303 (review by chat-9037#v6k2): concurrent quick-capture saves claim each file once. Two captures racing for one
// file: the second waits on the first's claim and fails, so discarding one can never remove the other's file. Two saves
// of the same capture id: the second waits and returns the first's row. Final cleanup against a save of the same key,
// and a stale cleanup against later files, can never leave a capture pointing at a removed file. Native PostgreSQL
// only: independent clients must actually wait on the lock.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readdir,readFile} from 'node:fs/promises';
import {setTimeout as wait} from 'node:timers/promises';
import {oauthProviderSchemaSql} from '../../fixtures/oauth-consent/provider-schema.mjs';
import {authJwt} from './fixtures/auth-jwt.mjs';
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
const name='lemma_n303_'+randomUUID().replaceAll('-','');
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
  ${authJwt}
  create function auth.uid() returns uuid language sql as $$ select nullif(current_setting('test.uid',true),'')::uuid $$;
  create function extensions.gen_random_bytes(n int) returns bytea language sql as $$ select decode(repeat('00',n),'hex') $$;
  grant usage on schema auth to authenticated; grant execute on function auth.uid() to authenticated;
  create schema storage;
  create table storage.buckets(id text primary key,name text,public boolean,file_size_limit integer,allowed_mime_types text[]);
  create table storage.objects(bucket_id text,name text,owner_id text,created_at timestamptz default clock_timestamp(),metadata jsonb,
   primary key(bucket_id,name));
  alter table storage.objects enable row level security;
  create function storage.foldername(value text) returns text[] language sql immutable as
   'select (string_to_array(value,''/''))[1:cardinality(string_to_array(value,''/''))-1]';
  create function storage.filename(value text) returns text language sql immutable as
   'select (string_to_array(value,''/''))[cardinality(string_to_array(value,''/''))]';
  grant usage on schema storage to authenticated;
  grant select,insert,delete on storage.objects to authenticated;
 `);
 await schema.query(oauthProviderSchemaSql);
 const dir=new URL('../../../supabase/migrations/',import.meta.url);
 const names=(await readdir(dir)).filter(n=>n.endsWith('.sql')&&!n.includes('_storage')).sort();
 assert(names.includes('20261218022400_n303_quick_captures.sql'));
 for(const file of names)await schema.query(await readFile(new URL(file,dir),'utf8'));
 const owner=randomUUID();
 await schema.query('insert into auth.users(id) values($1)',[owner]);
 const upload=async id=>schema.query("insert into storage.objects(bucket_id,name,owner_id,metadata) values ('quick-captures',$1,$2,$3)",
  [owner+'/'+id,owner,{mimetype:'image/jpeg',size:100}]);
 a=await client(name);b=await client(name);
 for(const c of [a,b]){await c.query("select set_config('test.uid',$1,false)",[owner]);await c.query('set role authenticated');}
 const call=(c,sql,args)=>c.query(sql,args).then(r=>({ok:true,value:r.rows[0]?.r}),error=>({ok:false,error:String(error.message)}));
 const save=(c,id,file)=>call(c,'select public.quick_capture_save($1,$2,$3::jsonb) r',[id,'Board',JSON.stringify([{id:file,name:'board.jpg'}])]);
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
  assert.equal(blocked,true,'the competing save must wait on the open transaction');
  return [r1,r2];
 }

 // Two captures race for one file: the second fails once the first commits; the file has exactly one capture.
 const shared=randomUUID();
 await upload(shared);
 const first=randomUUID(),second=randomUUID();
 const [won,lost]=await compete(c=>save(c,first,shared),c=>save(c,second,shared));
 assert.equal(won.ok,true,won.error);
 assert.equal(lost.ok,false);
 assert.match(lost.error,/already in another quick capture/);
 assert.deepEqual((await schema.query('select id from public.quick_captures where id=any($1)',[[first,second]])).rows.map(r=>r.id),[first]);
 assert.deepEqual((await schema.query('select capture_id from public.quick_capture_files where file_id=$1',[shared])).rows,[{capture_id:first}]);

 // Two saves of the same capture id: the second waits and returns the first's row; the file is claimed once.
 const retried=randomUUID(),again=randomUUID();
 await upload(retried);
 const [made,returned]=await compete(c=>save(c,again,retried),c=>save(c,again,retried));
 assert.equal(made.ok,true,made.error);
 assert.equal(returned.ok,true,returned.error);
 assert.deepEqual(returned.value,made.value);
 assert.equal(Number((await schema.query('select count(*) n from public.quick_capture_files where file_id=$1',[retried])).rows[0].n),1);

 // Discard races a save that reuses the discarded file: the file stays pending, so the save fails after the discard.
 const [discarded,reused]=await compete(c=>call(c,'select public.quick_capture_discard($1) r',[first]),c=>save(c,randomUUID(),shared));
 assert.equal(discarded.ok,true,discarded.error);
 assert.deepEqual(discarded.value,{removed:true,files:[owner+'/'+shared]});
 assert.equal(reused.ok,false);
 assert.match(reused.error,/already in another quick capture/);
 const removeObject=(c,id)=>c.query("delete from storage.objects where bucket_id='quick-captures' and name=$1 returning name",[owner+'/'+id]).then(r=>r.rows);
 const release=(c,ids)=>call(c,'select public.quick_capture_files_removed($1::uuid[]) r',[ids]);
 const stored=async id=>(await schema.query("select 1 from storage.objects where bucket_id='quick-captures' and name=$1",[owner+'/'+id])).rowCount===1;
 const claim=async id=>(await schema.query('select state,capture_id from public.quick_capture_files where file_id=$1',[id])).rows[0];

 // Final cleanup against a save of the same key (review: check-then-claim). The cleanup removes the file and retires
 // the key in an open transaction; the save, which claims before it checks the object, waits and then fails on the
 // tombstone. No capture ever points at the removed file.
 assert.deepEqual(await claim(shared),{state:'removing',capture_id:null});
 const reuse=randomUUID();
 const [cleaned,raced]=await compete(async c=>{
  assert.deepEqual(await removeObject(c,shared),[{name:owner+'/'+shared}]);
  return release(c,[shared]);
 },c=>save(c,reuse,shared));
 assert.equal(cleaned.ok,true,cleaned.error);
 assert.deepEqual(cleaned.value,{released:1,pending:0});
 assert.equal(raced.ok,false);
 assert.match(raced.error,/already in another quick capture/);
 assert.equal(await stored(shared),false);
 assert.deepEqual(await claim(shared),{state:'retired',capture_id:null});
 assert.equal((await schema.query('select 1 from public.quick_captures where id=$1',[reuse])).rowCount,0);

 // A save holding a fresh key's claim (uncommitted) against a cleanup of that key: Storage refuses the delete, the
 // release finds nothing pending, and the save commits with its file intact.
 const fresh=randomUUID(),freshCapture=randomUUID();
 await upload(fresh);
 await a.query('begin');
 const pendingSave=await save(a,freshCapture,fresh);
 assert.equal(pendingSave.ok,true,pendingSave.error);
 assert.deepEqual(await removeObject(b,fresh),[]);
 assert.deepEqual((await release(b,[fresh])).value,{released:0,pending:0});
 await a.query('commit');
 assert.equal(await stored(fresh),true);
 assert.deepEqual(await claim(fresh),{state:'active',capture_id:freshCapture});

 // A stale cleanup still holding the retired key: it can neither upload a file under it, nor claim it, nor remove a
 // file that is in a capture.
 await assert.rejects(b.query("insert into storage.objects(bucket_id,name,owner_id,metadata) values ('quick-captures',$1,$2,$3)",
  [owner+'/'+shared,owner,{mimetype:'image/jpeg',size:100}]),error=>error.code==='42501');
 assert.deepEqual(await removeObject(b,shared),[]);
 assert.equal((await save(b,randomUUID(),shared)).ok,false);
 assert.deepEqual(await removeObject(b,retried),[]);
 assert.equal(await stored(retried),true);
 console.log('PASS N303 quick capture concurrency: one capture per file, same-id retries return one row, cleanup and save never leave a capture without its file, retired keys are never reused');
}finally{
 for(const c of [a,b,schema])await c?.end().catch(()=>undefined);
 await admin.query('drop database if exists '+name+' with (force)').catch(()=>undefined);
 await admin.end();
}
