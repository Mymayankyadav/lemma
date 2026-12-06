// N239: a relationship committed while a merge waits must survive. Use independent
// PostgreSQL connections so row/table locks are exercised, rather than simulated.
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
const name='lemma_n239_relationship_'+randomUUID().replaceAll('-','');
const client=async database=>{const c=new Client({...connection,database});await c.connect();return c;};
const admin=await client('postgres');
let schema,writer,command;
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
  grant usage on schema auth to authenticated,service_role; grant execute on function auth.uid() to authenticated,service_role;
 `);
 await schema.query(oauthProviderSchemaSql);
 const dir=new URL('../../../supabase/migrations/',import.meta.url);
 const files=(await readdir(dir)).filter(n=>n.endsWith('.sql')&&!n.includes('_storage')).sort();
 for(const file of files)await schema.query(await readFile(new URL(file,dir),'utf8'));
 writer=await client(name);command=await client(name);
 const owner=randomUUID(),subject=randomUUID();
 await schema.query('insert into auth.users(id) values($1)',[owner]);
 await schema.query('insert into public.settings(user_id,connector_secret) values($1,$2)',[owner,'e'.repeat(48)]);
 await schema.query("insert into public.subjects(id,user_id,name,glyph,hue) values($1,$2,'Relationships','R','cyan')",[subject,owner]);
 await command.query("select set_config('test.uid',$1,false)",[owner]);
 const seed=async()=>{
  const source=randomUUID(),keep=randomUUID();
  await schema.query("insert into public.concepts(id,user_id,subject_id,slug,name) values($1::uuid,$3,$4,$1::uuid::text,'Source'),($2::uuid,$3,$4,$2::uuid::text,'Keep')",[source,keep,owner,subject]);
  return {source,keep};
 };
 const snapshot=async c=>(await c.query(`select
  (select jsonb_agg(to_jsonb(c) order by id) from public.concepts c where user_id=$1) concepts,
  (select jsonb_agg(to_jsonb(l) order by from_id,to_id) from public.concept_links l where user_id=$1) links,
  (select jsonb_agg(to_jsonb(a) order by id) from public.attempts a where user_id=$1) attempts,
  (select jsonb_agg(to_jsonb(a) order by no) from public.actions a where user_id=$1) actions,
  (select jsonb_agg(to_jsonb(r) order by operation_id) from public.command_receipts r where user_id=$1) receipts`,[owner])).rows;
 const envelope=(op,source,keep,versions)=>({schemaVersion:1,resource:'concepts',operation:op,
  operationId:randomUUID(),target:{id:source},patch:{keep_id:keep,...(versions?{keep_version:versions.keepVersion}:{})},
  ...(versions?{expectedVersion:versions.sourceVersion}:{})});
 const invoke=async p=>(await command.query('select public.concepts_command($1::jsonb) r',[JSON.stringify(p)])).rows[0].r;
 async function waitForLock(pending){
  const deadline=Date.now()+5000;
  let blocked=false;
  while(Date.now()<deadline){
   blocked=(await schema.query("select wait_event_type='Lock' blocked from pg_stat_activity where pid=$1",[command.processID])).rows[0]?.blocked;
   if(blocked)break;
   await wait(15);
  }
  const before=await snapshot(writer);
  await writer.query('commit');
  const outcome=await pending;
  assert.equal(blocked,true,'confirmation must wait for the competing write');
  assert.equal(outcome.ok,false,'confirmation refuses newly protected data');
  assert.deepEqual(await snapshot(schema),before,'refusal leaves the complete graph, evidence, actions and receipts intact');
  return outcome.error;
 }
 for(const direction of ['outgoing','incoming'])for(const kind of ['prereq','related']){
  const {source,keep}=await seed();
  await command.query('set role authenticated');
  const preview=await invoke(envelope('preview_merge',source,keep));
  assert.equal(preview.mergeAllowed,true);
  await writer.query('begin');
  const [from,to]=direction==='outgoing'?[source,keep]:[keep,source];
  await writer.query('insert into public.concept_links(user_id,from_id,to_id,kind) values($1,$2,$3,$4)',[owner,from,to,kind]);
  const pending=invoke(envelope('merge',source,keep,preview)).then(value=>({ok:true,value}),error=>({ok:false,error:error.message}));
  assert.match(await waitForLock(pending),/relationship between these concepts/i);
  const after=await invoke(envelope('preview_merge',source,keep));
  assert.equal(after.mergeAllowed,false);
  assert.equal(after.protectedDependencies.directLinks,1);
  console.log(`PASS N239 native PostgreSQL: ${direction} ${kind} committed while merge waits is preserved`);
 }

 // attempts.cued has no FK to concepts. Confirmation must take the evidence
 // table lock, see the committed array reference and leave the old token unused.
 const {source}=await seed();
 await command.query('set role service_role');
 const preview=(await command.query('select public.n239_mcp_delete_scope($1,$2,$3::jsonb,false) r',[owner,'concepts',JSON.stringify({id:source})])).rows[0].r;
 await writer.query('begin');
 await writer.query('insert into public.attempts(user_id,cued) values($1,array[$2]::uuid[])',[owner,source]);
 const pending=command.query('select public.mcp_commit($1,$2,$3,$4,$5::jsonb) r',[owner,'delete','chatgpt','N239 concurrency test',
  JSON.stringify([{op:'delete',table:'concepts',where:{id:source},expectedScope:preview.token}])])
  .then(value=>({ok:true,value}),error=>({ok:false,error:error.message}));
 assert.match(await waitForLock(pending),/learning evidence|semantic links/i);
 console.log('PASS N239 native PostgreSQL: deletion waits for an array-only learning reference and preserves it');
}finally{
 await writer?.query('rollback').catch(()=>{});
 await writer?.end().catch(()=>{});await command?.end().catch(()=>{});await schema?.end().catch(()=>{});
 await admin.query('drop database if exists '+name+' with (force)').catch(()=>{});
 await admin.end();
}
