// N303 (Owner): quick captures. The browser saves through an owner-bound RPC after uploading its files; the connector
// (service role) records what each capture became. Nobody else reads or changes them.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readdir,readFile} from 'node:fs/promises';
import {oauthProviderSchemaSql} from '../../fixtures/oauth-consent/provider-schema.mjs';
import {authJwt} from './fixtures/auth-jwt.mjs';

const {PGlite}=await import(process.env.PGLITE_MODULE||'@electric-sql/pglite');
const db=new PGlite();
const q=async (sql,params=[])=>(await db.query(sql,params)).rows;
const one=async (sql,params=[])=>(await q(sql,params))[0].result;
const denied=(promise,code='42501')=>assert.rejects(promise,error=>error.code===code,'expected SQLSTATE '+code);
async function as(role,uid=''){
 await db.query('reset role');
 await db.query("select set_config('test.uid',$1,false)",[uid]);
 if(role)await db.query('set role '+role);
}
const owner=randomUUID(),other=randomUUID();
try{
 for(const role of ['anon','authenticated','service_role'])await db.exec('create role '+role);
 await db.exec(`create schema auth; create schema extensions; create table auth.users(id uuid primary key);
  ${authJwt}
  create function auth.uid() returns uuid language sql as $a$ select nullif(current_setting('test.uid',true),'')::uuid $a$;
  grant usage on schema auth to authenticated; grant execute on function auth.uid() to authenticated;
  create function extensions.gen_random_bytes(n int) returns bytea language sql as $b$ select decode(repeat('00',n),'hex') $b$;`);
 await db.exec(oauthProviderSchemaSql);
 await db.exec(`create schema storage;
  create table storage.buckets(id text primary key,name text,public boolean,file_size_limit integer,allowed_mime_types text[]);
  create table storage.objects(bucket_id text,name text,owner_id text,created_at timestamptz default clock_timestamp(),metadata jsonb,
    primary key(bucket_id,name));
  alter table storage.objects enable row level security;
  create function storage.foldername(value text) returns text[] language sql immutable as
    'select (string_to_array(value,''/''))[1:cardinality(string_to_array(value,''/''))-1]';
  create function storage.filename(value text) returns text language sql immutable as
    'select (string_to_array(value,''/''))[cardinality(string_to_array(value,''/''))]';
  grant usage on schema storage to authenticated;
  grant select,insert,delete on storage.objects to authenticated;`);
 const dir=new URL('../../../supabase/migrations/',import.meta.url);
 for(const name of (await readdir(dir)).filter(name=>name.endsWith('.sql')&&!name.includes('_storage')).sort())
  await db.exec(await readFile(new URL(name,dir),'utf8'));
 await q('insert into auth.users(id) values ($1),($2)',[owner,other]);

 // The table: owner-read only, written only through the commands, guarded during account deletion, exported.
 for(const table of ['quick_captures','quick_capture_files']){
  const [acl]=await q(`select relrowsecurity rls,has_table_privilege('authenticated',oid,'INSERT,UPDATE,DELETE,TRUNCATE') authed_write,
    has_table_privilege('anon',oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE') anon from pg_class where oid=('public.'||$1)::regclass`,[table]);
  assert.deepEqual(acl,{rls:true,authed_write:false,anon:false},table);
  assert.equal(await one("select count(*)::int result from pg_trigger where tgrelid=('public.'||$1)::regclass and tgname='lemma_account_delete_write_guard'",[table]),1,table);
  assert.equal(await one("select count(*)::int result from lemma_export_private.additional_tables where table_name=$1",[table]),1,table);
 }
 assert.equal(await one("select count(*)::int result from storage.buckets where id='quick-captures' and public=false"),1);
 assert.equal(await one("select has_function_privilege('service_role','public.quick_capture_save(uuid,text,jsonb)','EXECUTE') result"),false);
 assert.equal(await one("select has_function_privilege('authenticated','public.quick_capture_resolve(uuid,uuid,text,text,integer)','EXECUTE') result"),false);
 assert.equal(await one("select has_function_privilege('anon','public.quick_capture_discard(uuid)','EXECUTE') result"),false);

 const file=randomUUID(),second=randomUUID(),capture=randomUUID();
 const save=(id,body,files)=>one('select public.quick_capture_save($1,$2,$3::jsonb) result',[id,body,JSON.stringify(files)]);
 // Files go only into the uploader's own folder.
 await as('authenticated',other);
 await denied(q(`insert into storage.objects(bucket_id,name,owner_id,metadata) values ('quick-captures',$1,$2,$3)`,
  [owner+'/'+file,other,{mimetype:'image/jpeg',size:100}]));
 await as('authenticated',owner);
 await q(`insert into storage.objects(bucket_id,name,owner_id,metadata) values ('quick-captures',$1,$2,$3),('quick-captures',$4,$2,$5)`,
  [owner+'/'+file,owner,{mimetype:'image/jpeg',size:100},owner+'/'+second,{mimetype:'application/pdf',size:2048}]);
 await denied(q("insert into public.quick_captures(id,user_id,body) values ($1,$2,'direct')",[randomUUID(),owner]));

 const saved=await save(capture,'Seminar board',[{id:file,name:'board.jpg'}]);
 assert.equal(saved.user_id,owner);
 assert.equal(saved.status,'open');
 assert.deepEqual(saved.attachments,[{id:file,name:'board.jpg',mime:'image/jpeg',bytes:100}]);
 assert.deepEqual(await save(capture,'changed on retry',[]),saved,'a retry returns the saved capture unchanged');
 await denied(save(randomUUID(),'',[]),'22023');
 await denied(save(randomUUID(),'Missing',[{id:randomUUID(),name:'gone.jpg'}]),'22023');
 await denied(save(randomUUID(),'Again',[{id:file,name:'board.jpg'}]),'22023');
 await denied(save(randomUUID(),'Twice',[{id:second,name:'a.pdf'},{id:second,name:'a.pdf'}]),'22023');
 const textOnly=await save(randomUUID(),'Call the bank about the card',[]);
 assert.deepEqual(textOnly.attachments,[]);
 assert.equal((await q('select id from public.quick_captures')).length,2);
 await as('authenticated',other);
 assert.deepEqual(await q('select id from public.quick_captures'),[]);
 await denied(save(capture,'Not mine',[]),'22023');
 assert.deepEqual(await one('select public.quick_capture_discard($1) result',[capture]),{removed:false,files:[]});
 assert.deepEqual(await q('select file_id from public.quick_capture_files'),[]);
 await as('anon');
 await denied(save(randomUUID(),'anon',[]));

 // The connector records the outcome, checks the version and can reopen.
 const resolve=(id,status,outcome,version,ownerId=owner)=>one('select public.quick_capture_resolve($1,$2,$3,$4,$5) result',[ownerId,id,status,outcome,version]);
 await as('authenticated',owner);
 await denied(resolve(capture,'done','Task',1));
 await as('service_role');
 await denied(resolve(capture,'done','Task',1,other),'P0002');
 await denied(resolve(capture,'archived','Task',1),'22023');
 const done=await resolve(capture,'done','  Task: email the seminar notes  ',1);
 assert.equal(done.status,'done');assert.equal(done.outcome,'Task: email the seminar notes');assert.equal(done.version,2);assert.ok(done.resolved_at);
 await denied(resolve(capture,'dismissed',null,1),'40001');
 const reopened=await resolve(capture,'open','ignored',null);
 assert.equal(reopened.status,'open');assert.equal(reopened.outcome,null);assert.equal(reopened.resolved_at,null);assert.equal(reopened.version,3);

 // The owner removes a capture and gets the storage keys to remove.
 await as('authenticated',owner);
 // Its files stay claimed as pending removals until Storage confirms, so a lost reply or failed removal can be retried
 // and the file cannot be attached again meanwhile.
 assert.deepEqual(await one('select public.quick_capture_discard($1) result',[capture]),{removed:true,files:[owner+'/'+file]});
 assert.deepEqual(await one('select public.quick_capture_discard($1) result',[capture]),{removed:false,files:[owner+'/'+file]});
 assert.deepEqual(await one('select public.quick_capture_pending_files() result'),[owner+'/'+file]);
 assert.equal((await q('select id from public.quick_captures')).length,1);
 await denied(save(randomUUID(),'Reattach',[{id:file,name:'board.jpg'}]),'22023');
 const released=ids=>one('select public.quick_capture_files_removed($1::uuid[]) result',[ids]);
 assert.deepEqual(await released([file]),{released:0,pending:1},'a file Storage still holds stays pending');
 const removeObject=key=>q("delete from storage.objects where bucket_id='quick-captures' and name=$1 returning name",[key]);
 const stored=async key=>{await as(null);const rows=await q("select name from storage.objects where name=$1",[key]);return rows.length===1;};
 // Storage lets the owner delete only a file whose capture is gone: not a file in a capture, nor an unclaimed upload.
 const active=await save(randomUUID(),'Notes PDF',[{id:second,name:'notes.pdf'}]);
 assert.equal(active.attachments.length,1);
 await as('authenticated',owner);
 assert.deepEqual(await removeObject(owner+'/'+second),[]);
 assert.equal(await stored(owner+'/'+second),true,'a file in a capture is never removed from under it');
 await as('authenticated',other);
 assert.deepEqual(await removeObject(owner+'/'+file),[]);
 await as('authenticated',owner);
 assert.deepEqual(await removeObject(owner+'/'+file),[{name:owner+'/'+file}]);
 await as('authenticated',other);
 assert.deepEqual(await released([file]),{released:0,pending:0},'another owner cannot release it');
 await as('authenticated',owner);
 assert.deepEqual(await released([file]),{released:1,pending:0});
 assert.deepEqual(await one('select public.quick_capture_pending_files() result'),[]);
 // The retired key stays a tombstone: it cannot be uploaded or claimed again, so a stale cleanup can never touch a
 // newer file under it.
 assert.deepEqual(await q('select state from public.quick_capture_files where file_id=$1',[file]),[{state:'retired'}]);
 await denied(q(`insert into storage.objects(bucket_id,name,owner_id,metadata) values ('quick-captures',$1,$2,$3)`,
  [owner+'/'+file,owner,{mimetype:'image/jpeg',size:100}]));
 await denied(save(randomUUID(),'Reuse',[{id:file,name:'board.jpg'}]),'22023');
 assert.deepEqual(await released([file]),{released:0,pending:0});
 await denied(released(Array.from({length:101},()=>randomUUID())),'22023');
 console.log('PASS N303 quick captures: owner-only save, read and discard; exclusive file claims; durable removal; retired keys never reused; connector-only outcome');
 await as(null);
 await db.exec(await readFile(new URL('../../../supabase/tests/os_f10k_ai_intake.sql',import.meta.url),'utf8'));
 console.log('PASS OS-F10K private intake transactions');
 await db.exec(await readFile(new URL('../../../supabase/tests/os_f10k_ai_requests.sql',import.meta.url),'utf8'));
 console.log('PASS OS-F11 AI requests: propose, auto-approval and every write-time exclusion, decide, undo, bound runs');
}finally{
 await db.close();
}
