import {readdir, readFile} from 'node:fs/promises';
import {oauthProviderSchemaSql} from '../../fixtures/oauth-consent/provider-schema.mjs';
import {authJwt} from '../sql/fixtures/auth-jwt.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import Ajv2020 from 'ajv/dist/2020.js';
import schema from '../../../contracts/v2/drive-event.schema.json' with {type:'json'};
import fixtures from '../../../contracts/v2/drive-event.fixtures.json' with {type:'json'};
import manifest from '../../../contracts/manifest.json' with {type:'json'};
import {driveEvents,eventBody,ownerQuestion} from '../../../supabase/functions/mcp/drive/events.ts';

const caller = {owner:crypto.randomUUID(),client:crypto.randomUUID(),session:crypto.randomUUID(),expiresAt:Date.now()/1000|0};
caller.expiresAt+=120;
const task='drive_task_101', worker='worker_42', signal=new AbortController().signal;
const member={kind:'participant',task,ref:worker,role:'worker',display_name:'Ari',host_capabilities:[],
  state:'active',epoch:1,joined:new Date().toISOString()};
const active={tab_ref:'t1',profile:'private',generation:1};

test('manifest and closed event fixtures mirror the consumer validator',()=>{
  assert.ok(manifest.extensions[0].schemas.some(e=>e.schema==='v2/drive-event.schema.json' && e.fixtures==='v2/drive-event.fixtures.json'));
  const validate=new Ajv2020({strict:true}).compile(schema);
  for(const fixture of fixtures.valid) assert.equal(validate(fixture),true,JSON.stringify(validate.errors));
  for(const fixture of fixtures.invalid) assert.equal(validate(fixture),false);
});
test('report strips credentials, port, query and fragment and fixes the trust level',()=>{
  const {trust:_,...report}=fixtures.valid[3];
  assert.deepEqual(eventBody({...report,source:'https://user:pw@fixture.invalid:8080/admissions?sensitive=1#hash'}),fixtures.valid[3]);
  for(const input of [{source:'javascript:alert(0)'},{trust:'confirmed'},{observed:'2026-02-30'},{claim:'C'.repeat(301)}]) {
    assert.throws(()=>eventBody({...report,...input}));
  }
});
test('worker source survives ask_owner, private notifications contain only the kind, mentions do not touch grants',async()=>{
  const calls=[],notices=[];
  const db={async rpc(name,args){
    calls.push(name);
    if(name==='drive_task_member') return {data:member};
    assert.equal(name,'drive_task_event_post');
    assert.equal(args.p_client,caller.client);
    assert.equal(args.p_profile,'private');
    if(args.p_mentions.includes('worker')) return {error:{code:'42501'}};
    return {data:{task,sequence:10,from:worker,to:['owner'],kind:args.p_body.kind,body:args.p_body,
      profile:'private',tab_ref:'t1',transient:true}};
  }};
  const service=driveEvents(db,caller,signal,async notice=>{notices.push(notice);});
  const event=await service.post(task,fixtures.valid[1],[],active);
  assert.deepEqual(ownerQuestion(event),{from:worker,step:{...fixtures.valid[1],kind:'ask_owner',tab_ref:'t1'}});
  await service.post(task,fixtures.valid[0],['main'],active);
  await assert.rejects(service.post(task,fixtures.valid[0],['worker'],active));
  assert.deepEqual(calls,Array(3).fill(['drive_task_member','drive_task_event_post']).flat());
  assert.deepEqual(notices,[{kind:'question'},{kind:'message'}]);
});
test('a chat cannot emit a trusted answer or assessment and Security cannot use the thread',async()=>{
  for(const role of ['security','worker','main']){
    const db={async rpc(name){assert.equal(name,'drive_task_member');return {data:{...member,role}};}};
    const service=driveEvents(db,caller,signal);
    for(const body of [fixtures.valid[2],fixtures.valid[6]]) await assert.rejects(service.post(task,body));
    if(role==='security') await assert.rejects(service.read(task));
  }
});

test('two workers require a named mention and neither gains a new grant', async t=>{
  const {PGlite}=await import(process.env.PGLITE_MODULE || '@electric-sql/pglite');
  const db=new PGlite();
  t.after(()=>db.close());
  await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth; create schema extensions; create table auth.users(id uuid primary key);
    create table auth.sessions(id uuid primary key,user_id uuid,oauth_client_id uuid,not_after timestamptz);
    ${authJwt}
    create function auth.uid() returns uuid language sql stable as $$select (auth.jwt()->>'sub')::uuid$$;
    grant usage on schema auth to authenticated, service_role;
    create function extensions.gen_random_bytes(n int) returns bytea language sql as $$select decode(repeat('01',n),'hex')$$;
    create schema storage;
    create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
    create table storage.objects(bucket_id text,name text,owner_id text,created_at timestamptz,metadata jsonb);
    create function storage.foldername(text) returns text[] language sql as
      $$select (string_to_array($1,'/'))[1:cardinality(string_to_array($1,'/'))-1]$$;
    create function storage.filename(text) returns text language sql as
      $$select (string_to_array($1,'/'))[cardinality(string_to_array($1,'/'))]$$;`);
  await db.exec(oauthProviderSchemaSql);
  const root=new URL('../../../supabase/migrations/',import.meta.url);
  for(const file of (await readdir(root)).filter(name=>name.endsWith('.sql')).sort()) {
    await db.exec(await readFile(new URL(file,root),'utf8'));
  }
  const {owner,client}=caller;
  const rows=async(sql,args=[])=>(await db.query(sql,args)).rows;
  await rows('insert into auth.users(id) values($1)',[owner]);
  await rows('insert into auth.oauth_clients(id) values($1)',[client]);
  await rows("insert into public.life_clients(user_id,oauth_client_id,label,status) values($1,$2,'Main','active')",[owner,client]);
  const [{id}]=await rows("insert into lemma_life.drive_tasks(user_id,ref,title,goal,retention_until) values($1,$2,'Task','Plan',now()+interval '1 hour') returning id",[owner,task]);
  const [{id:main}]=await rows("insert into lemma_life.drive_task_participants(task_id,principal,role,display_name,state,joined) values($1,$2,'main','Main','active',now()) returning id",[id,client]);
  for(const name of ['Ari','Sam']){
    await rows("insert into lemma_life.drive_task_participants(task_id,principal,role,display_name,state,joined,reports_to) values($1,$2,'worker',$3,'active',now(),$4)",[id,crypto.randomUUID(),name,main]);
  }
  const before=await rows('select * from lemma_life.drive_task_grants');
  const post=recipient=>rows('select public.drive_task_event_post($1,$2,$3,$4,array[$5],null,null,null) as event',[owner,task,client,fixtures.valid[0],recipient]);
  await assert.rejects(post('worker'),{code:'42501'});
  const [{event}]=await post('Ari');
  const [{ref}]=await rows("select ref from lemma_life.drive_task_participants where display_name='Ari'");
  assert.deepEqual(event.to,[ref]);
  assert.deepEqual(await rows('select * from lemma_life.drive_task_grants'),before);
});
