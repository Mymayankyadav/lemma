// OS-L88: unchanged-only Undo for a note and its private file claims.
// Native mode also requires a real blocked writer in each transaction order.
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {readdir,readFile} from 'node:fs/promises'
import {setTimeout as wait} from 'node:timers/promises'
import {openN191Postgres} from './fixtures/n191-pg-fixture.mjs'
import {oauthProviderSchemaSql} from '../../fixtures/oauth-consent/provider-schema.mjs'
import {authJwt} from './fixtures/auth-jwt.mjs'

const native=process.env.NOTIF_TEST_DATABASE_URL
const db=native?await openN191Postgres(native):new (await import(process.env.PGLITE_MODULE||'@electric-sql/pglite')).PGlite({
  extensions:await import('@electric-sql/pglite/contrib/pgcrypto'),
})
const sql=(text,params=[])=>db.query(text,params)
const one=async(text,params=[])=>(await sql(text,params)).rows[0].value
const owner=randomUUID(),other=randomUUID()
const change=async(role,id='')=>{
  await sql('reset role')
  await sql("select set_config('test.uid',$1,false)",[id])
  if(role)await sql('set role '+role)
}
const undoSql='select public.quick_capture_undo_create($1,$2,$3) value'
const resolveSql='select public.quick_capture_resolve($1,$2,$3,null,$4) value'
const miss={removed:false,files:[]}
async function create(){
  await change('authenticated',owner)
  const id=randomUUID(),file=randomUUID()
  await sql("insert into storage.objects(bucket_id,name,owner_id,metadata) values ('quick-captures',$1,$2,$3)",
    [owner+'/'+file,owner,{mimetype:'image/jpeg',size:100}])
  const note=await one('select public.quick_capture_save($1,$2,$3::jsonb) value',[id,'Fixture',JSON.stringify([{id:file,name:'One.jpg'}])])
  return {id,file,args:[note.id,note.version,note.created_at]}
}
async function state(row){
  await change('authenticated',owner)
  return one('select state value from public.quick_capture_files where file_id=$1',[row.file])
}

async function race(undoFirst){
  const note=await create()
  await change(null)
  const write=async(client,undo)=>{
    await client.query("select set_config('test.uid',$1,true)",[owner])
    await client.query(undo?'set local role authenticated':'set local role service_role')
    return (await client.query(undo?undoSql:resolveSql,undo?note.args:[owner,note.id,'done',1])).rows[0].value
  }
  let second
  await db.transaction(async first=>{
    const won=await write(first,undoFirst)
    if(undoFirst)assert.equal(won.removed,true)
    else assert.equal(won.version,2)
    let pid
    second=db.transaction(async client=>{
      pid=client.processID
      return write(client,!undoFirst)
    }).then(value=>({value}),error=>({code:error.code}))
    const end=Date.now()+8000
    while(Date.now()<end){
      if(pid&&await one('select cardinality(pg_blocking_pids($1))>0 value',[pid]))return
      await wait(10)
    }
    assert.fail('The second writer did not wait for the note row')
  })
  const result=await second
  if(undoFirst){
    assert.equal(result.code,'P0002')
    assert.equal(await state(note),'removing')
  }else{
    assert.deepEqual(result.value,miss)
    assert.equal(await state(note),'active')
    assert.equal(await one('select status value from public.quick_captures where id=$1',[note.id]),'done')
  }
}

try {
  for(const role of ['anon','authenticated','service_role']){
    if(!(await sql('select 1 from pg_roles where rolname=$1',[role])).rows.length)
      await db.exec('create role '+role+(role==='service_role'?' bypassrls':''))
  }
  await db.exec(`
    create schema auth;create schema extensions;
    create table auth.users(id uuid primary key);
    create table auth.sessions(id uuid primary key,user_id uuid,oauth_client_id uuid,not_after timestamptz);
    create function auth.uid() returns uuid language sql stable as $uid$
      select nullif(current_setting('test.uid',true),'')::uuid
    $uid$;
    create extension pgcrypto with schema extensions;
    grant usage on schema auth to authenticated,service_role;
    create schema storage;
    create table storage.buckets(id text primary key,name text,public boolean,file_size_limit integer,allowed_mime_types text[]);
    create table storage.objects(bucket_id text,name text,owner_id text,created_at timestamptz default clock_timestamp(),
      metadata jsonb,primary key(bucket_id,name));
    alter table storage.objects enable row level security;
    create function storage.foldername(value text) returns text[] language sql immutable as
      'select (string_to_array(value,''/''))[1:cardinality(string_to_array(value,''/''))-1]';
    create function storage.filename(value text) returns text language sql immutable as
      'select (string_to_array(value,''/''))[cardinality(string_to_array(value,''/''))]';
    grant usage on schema storage to authenticated;
    grant select,insert,delete on storage.objects to authenticated;
    ${authJwt}
    ${oauthProviderSchemaSql}
  `)
  const dir=new URL('../../../supabase/migrations/',import.meta.url)
  const files=(await readdir(dir)).filter(n=>n.endsWith('.sql')&&!n.includes('_storage')).sort()
  assert(files.includes('20261224013600_os_l88_note_undo.sql'))
  for(const name of files){
    try{await db.exec(await readFile(new URL(name,dir),'utf8'))}
    catch(error){throw Error(name+' failed: '+error.message)}
  }
  await sql('insert into auth.users(id) values ($1),($2)',[owner,other])
  for(const role of ['anon','service_role','authenticated']){
    assert.equal(await one("select has_function_privilege($1,'public.quick_capture_undo_create(uuid,integer,timestamptz)','EXECUTE') value",[role]),role==='authenticated')
  }
  const original=await create()
  await change('authenticated',other)
  assert.deepEqual(await one(undoSql,original.args),miss)
  assert.equal(await state(original),'active')
  assert.deepEqual(await one(undoSql,[original.id,2,original.args[2]]),miss)
  assert.deepEqual(await one(undoSql,[original.id,1,'2020-01-01T00:00:00Z']),miss)
  await change('service_role')
  await one(resolveSql,[owner,original.id,'done',1])
  await one(resolveSql,[owner,original.id,'open',2])
  await change('authenticated',owner)
  assert.deepEqual(await one(undoSql,original.args),miss)
  assert.deepEqual(await one(undoSql,[original.id,3,original.args[2]]),miss)
  assert.equal(await state(original),'active')
  const untouched=await create()
  assert.deepEqual(await one(undoSql,untouched.args),{removed:true,files:[owner+'/'+untouched.file]})
  assert.deepEqual(await one(undoSql,untouched.args),miss)
  assert.equal(await state(untouched),'removing')
  assert.equal(await state(original),'active')
  if(native){await race(false);await race(true)}
  console.log('PASS OS-L88 two owners, role grants, stale receipt, reopened note, file lifecycle, duplicate Undo'+
    (native?', blocked resolve-first and Undo-first races':''))
} finally {await db.close()}
