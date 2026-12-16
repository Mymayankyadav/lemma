import {readdir, readFile} from 'node:fs/promises';
import {oauthProviderSchemaSql} from '../../fixtures/oauth-consent/provider-schema.mjs';
import {authJwt} from '../sql/fixtures/auth-jwt.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import Ajv2020 from 'ajv/dist/2020.js';
import schema from '../../../contracts/v2/drive-event.schema.json' with {type:'json'};
import fixtures from '../../../contracts/v2/drive-event.fixtures.json' with {type:'json'};
import manifest from '../../../contracts/manifest.json' with {type:'json'};
import {driveEvents,eventBody,ownerQuestion,phoneEvents} from '../../../supabase/functions/mcp/drive/events.ts';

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
    const {tab_ref,...step}=args.p_body;
    if(step.kind==='ask_owner') assert.deepEqual(args.p_body,{...fixtures.valid[1],kind:'ask_owner',tab_ref:'t1'});
    const body=step.kind==='ask_owner'?{...step,kind:'question'}:step;
    return {data:{task,sequence:10,from:worker,to:['owner'],kind:body.kind,body,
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
test('the signed phone refuses a missing or mismatched Companion carrier',()=>{
  const body=fixtures.valid[1];
  const payload={...body,kind:'ask_owner',tab_ref:'t1'};
  const carrier={kind:'waiting_for_owner',payload};
  const row={task,sequence:1,from:worker,to:['owner'],kind:body.kind,body,carrier,
    profile:'private',tab_ref:'t1',transient:true};
  assert.deepEqual(phoneEvents([row],task),[row]);
  for(const change of [{carrier:null},{to:['main']},{tab_ref:'t2'},{transient:false},
    {carrier:{...carrier,payload:{...payload,id:crypto.randomUUID()}}},
    {carrier:{...carrier,payload:{...payload,choices:[...payload.choices].reverse()}}}]) {
    assert.throws(()=>phoneEvents([{...row,...change}],task));
  }
});
test('a chat cannot emit a trusted answer or assessment and Security cannot use the thread',async()=>{
  for(const role of ['security','worker','main']){
    const db={async rpc(name){assert.equal(name,'drive_task_member');return {data:{...member,role}};}};
    const service=driveEvents(db,caller,signal);
    for(const body of [fixtures.valid[2],fixtures.valid[6]]) await assert.rejects(service.post(task,body));
    if(role==='security') await assert.rejects(service.read(task));
  }
});

async function migratedDatabase(t){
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
  return db;
}

test('two workers require a named mention and neither gains a new grant', async t=>{
  const db=await migratedDatabase(t);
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

test('a signed tab classification reaches live admission and a chat cannot replace it',async t=>{
  const {createHash,generateKeyPairSync,sign}=await import('node:crypto');
  const {deviceStatementFrame}=await import('../../../supabase/functions/mcp/life-device-signature.ts');
  const {applyDriveStatement}=await import('../../../supabase/functions/mcp/drive/owner-statements.ts');
  const {driveSecurity}=await import('../../../supabase/functions/mcp/drive/security-appointment.ts');
  const pg=await migratedDatabase(t);
  const rows=async(sql,...args)=>(await pg.query(sql,args)).rows;
  const {owner,client,session}=caller;
  const {privateKey,publicKey}=generateKeyPairSync('ec',{namedCurve:'P-256'});
  const {x,y}=publicKey.export({format:'jwk'});
  const point=(Buffer.from(y,'base64url').at(-1)&1?'03':'02')+Buffer.from(x,'base64url').toString('hex');
  const keyId=createHash('sha256').update(publicKey.export({type:'spki',format:'der'})).digest('hex');
  await rows('insert into auth.users(id) values($1)',owner);
  await rows('insert into auth.sessions(id,user_id) values($1,$2)',session,owner);
  await rows('insert into auth.oauth_clients(id) values($1)',client);
  const [{id:registered}]=await rows("insert into public.life_clients(user_id,oauth_client_id,label,status) values($1,$2,'Main','active') returning id",owner,client);
  await rows('insert into public.settings(user_id,flags) values($1,$2)',owner,{driveTasks:true});
  await rows('insert into public.life_policy(user_id,enabled,generation) values($1,true,0)',owner);
  const [{chat}]=await rows("select to_regprocedure('public.drive_chat_create(uuid,uuid,uuid,bigint,uuid,text,text,text)') as chat");
  let task;
  if(chat){
    // Exercise the actual OS-L65 creator when both migrations are present.
    const oauth=crypto.randomUUID(),request=crypto.randomUUID(),expiry=Math.floor(Date.now()/1000)+300;
    await rows('insert into auth.sessions(id,user_id,oauth_client_id) values($1,$2,$3)',oauth,owner,client);
    const [{grant}]=await rows("select public.drive_chat_admit($1,$2,$3,$4,$5,'drive_task','create',true) as grant",owner,client,oauth,expiry,request);
    assert.equal(grant,'allowed');
    const [created]=await rows("select public.drive_chat_create($1,$2,$3,$4,$5,null,'Plan',null)->>'task_ref' as task",owner,client,oauth,expiry,request);
    task=created.task;
  }else{
    // Standalone L64 uses the same direct Main row, without any invitation.
    const [created]=await rows("select public.drive_task_create($1,'Task','Plan',null,now()+interval '1 hour') as task",owner);
    task=created.task;
    await rows("insert into lemma_life.drive_task_participants(task_id,principal,role,display_name,state,joined) select id,$2,'main','Main','active',now() from lemma_life.drive_tasks where ref=$1",task,client);
  }
  const [{id,actor}]=await rows("select t.id,p.ref as actor from lemma_life.drive_tasks t join lemma_life.drive_task_participants p on p.task_id=t.id where t.ref=$1 and p.role='main'",task);
  assert.deepEqual(await rows('select reserved_by from lemma_life.drive_task_invitations where task_id=$1',id),[]);
  const [{id:device}]=await rows("insert into public.app_devices(user_id,device_key,label,platform) values($1,$2,'Fixture','android') returning id",owner,crypto.randomUUID());
  const [{id:key}]=await rows("insert into public.life_device_keys(user_id,app_device_id,label,purpose,public_key,key_id) values($1,$2,'Fixture','device',decode($3,'hex'),$4) returning id",owner,device,point,keyId);
  const [{id:browser}]=await rows("insert into public.life_browser_sessions(user_id,device_id,device_key_id,generation,mode,client_id,task,state,expires_at) values($1,$2,$3,0,'drive',$4,'Fixture','active',now()+interval '10 minutes') returning id",owner,device,key,registered);
  const approval=generateKeyPairSync('ec',{namedCurve:'P-256'});
  const pub=approval.publicKey.export({format:'jwk'});
  const compressed=Buffer.concat([Buffer.of(2+(Buffer.from(pub.y,'base64url').at(-1)&1)),Buffer.from(pub.x,'base64url')]);
  const [{id:enrollment}]=await rows('insert into public.app_device_approval_keys(user_id,device_id,approval_key,revision) values($1,$2,$3,1) returning id',owner,device,'p256v1:'+compressed.toString('base64url'));
  const [{registry}]=await rows("select to_regclass('lemma_life.drive_device_capabilities') as registry");
  if(!registry)await pg.exec('create table lemma_life.drive_device_capabilities(user_id uuid,device_id uuid,device_key_id uuid,reported_at timestamptz,request_id uuid,capabilities text[]); revoke insert, update, delete, truncate on lemma_life.drive_device_capabilities from anon,authenticated;');
  await rows("insert into lemma_life.drive_device_capabilities(user_id,device_id,device_key_id,reported_at,request_id,capabilities) values($1,$2,$3,now(),gen_random_uuid(),array['tab_profiles_v1','drive_task_v1'])",owner,device,key);
  const db={async rpc(name,args){
    assert.ok(['drive_chat_admit','drive_chat_finish','drive_chat_context','drive_chat_perform','drive_device_authority','drive_phone_action','drive_owner_apply','drive_claim_file','drive_phone_execution','drive_phone_workers','drive_security_status','drive_task_member','drive_task_event_post','drive_task_events_read','drive_security_policy','drive_security_nominate','drive_security_join','drive_security_apply','drive_security_review'].includes(name));
    const params=Object.keys(args).map((key,i)=>key+'=> $'+(i+1));
    const [result]=await rows('select public.'+name+'('+params.join(',')+') as data',...Object.values(args));
    return result;
  }};
  const snapshot={profile:'private',tab_version:1,site:'https://example.org',frame:'top',field:'page',recipient:'https://example.org'};
  const urls=[];
  const storage={from(bucket){
    assert.equal(bucket,'drive-workspace');
    return {async createSignedUrl(path,seconds){
      assert.ok(seconds>0 && seconds<=60);
      urls.push(path);
      return {data:{signedUrl:'https://core.example.org/storage/v1/object/sign/'+bucket+'/'+path+'?token=fixture'},error:null};
    }};
  }};
  const phone=async(op,args)=>{
    const statement_id=crypto.randomUUID();
    const json=JSON.stringify({device_id:device,statement_id,task,expires_at:new Date(Date.now()+60000).toISOString(),op,args});
    const frame=deviceStatementFrame('lemma.drive-device.v1\0',owner,device,statement_id,null,createHash('sha256').update(json).digest());
    const signature=sign('sha256',frame,privateKey).toString('base64');
    return applyDriveStatement({db,storage,caller:{p_owner:owner,p_auth_session:session},json,signature,signal},false,{baseUrl:'https://core.example.org',secret:''});
  };
  const tab=(policy_facts,policy_request)=>phone('tab',{tab_ref:'t1',generation:1,snapshot:{...snapshot,policy_facts,policy_request}});
  const sessionArgs={browser_session_ref:browser,generation:0};
  await assert.rejects(phone('session_start',{...sessionArgs,generation:2}));
  assert.deepEqual(await phone('session_start',sessionArgs),{generation:1,state:'active'});
  const status=await phone('status',{});
  assert.equal(status.browser_session_ref,browser);
  const {ref,revision,digest}=status.participants[0];
  assert.equal(ref,actor);
  assert.match(digest,/^[0-9a-f]{64}$/);
  const approve=async(domain,details)=>{
    const statement_id=crypto.randomUUID();
    const key_id=createHash('sha256').update(approval.publicKey.export({type:'spki',format:'der'})).digest('hex');
    const json=JSON.stringify({device_id:device,statement_id,task,expires_at:new Date(Date.now()+60000).toISOString(),
      key_id,enrollment_id:enrollment,domain,generation:1,...details});
    const frame=deviceStatementFrame(domain+'\0',owner,device,statement_id,null,createHash('sha256').update(json).digest());
    const signature=sign('sha256',frame,approval.privateKey).toString('base64');
    return applyDriveStatement({db,caller:{p_owner:owner,p_auth_session:session},json,signature,signal},true);
  };
  const grant=scope=>approve('drive-participant-v1',{ref,revision,digest,action:'grant_scope',scope});
  const site={resource:'site',resource_ref:browser,access:'read_page',site:snapshot.site};
  assert.equal(await phone('grant_scope',site),null);
  await assert.rejects(grant(site));
  assert.equal(await tab([]),true);
  await t.test('Part M asks on the signed phone feed and routes only the signed answer to the worker',async()=>{
    const principal=crypto.randomUUID();
    await rows('insert into auth.oauth_clients(id) values($1)',principal);
    await rows("insert into public.life_clients(user_id,oauth_client_id,label,status) values($1,$2,'Worker','active')",owner,principal);
    const [{ref:author}]=await rows("insert into lemma_life.drive_task_participants(task_id,principal,role,display_name,state,joined,reports_to) select $1,$2,'worker','Worker','active',now(),m.id from lemma_life.drive_task_participants m where m.ref=$3 returning ref",id,principal,actor);
    const notifications=[];
    const worker=driveEvents(db,{...caller,client:principal},signal,async notice=>{notifications.push(notice);});
    const main=driveEvents(db,caller,signal);
    const q={...fixtures.valid[1],allow_text:false};
    await assert.rejects(worker.post(task,{...q,question:'   '},[],active));
    const sent=await worker.post(task,q,[],active);
    assert.deepEqual(notifications,[{kind:'question'}]);
    const [row]=await phone('events',{after:sent.sequence-1});
    assert.equal(row.from,author);
    assert.deepEqual(row.to,['owner']);
    assert.equal(row.transient,true);
    assert.deepEqual(row.carrier,{kind:'waiting_for_owner',payload:{...q,kind:'ask_owner',tab_ref:'t1'}});
    const reply={...active,text:'Two',to:[],answer_to:row.carrier.payload.id};
    for(const change of [{text:'Unknown'},{answer_to:crypto.randomUUID()},{to:[actor]},{profile:'personal'},{generation:2}]) {
      await assert.rejects(phone('say',{...reply,...change}));
    }
    await phone('say',reply);
    await assert.rejects(phone('say',reply));
    const [answer]=await worker.read(task,sent.sequence);
    assert.deepEqual(answer.to,[author]);
    assert.equal(answer.from,'owner');
    assert.deepEqual(answer.body,fixtures.valid[2]);
    assert.deepEqual(answer.carrier,{kind:'owner_message',payload:{text:'Two',capture_ids:[],answer_to:q.id}});
    assert.deepEqual(await phone('events',{after:sent.sequence-1}),[answer]);
    assert.deepEqual(await main.read(task,sent.sequence-1),[]);
    assert.deepEqual(await rows("select * from lemma_life.drive_task_events where task_id=$1",id),[]);
    for(const store of ['lemma_life.cobrowse_question_delivery','lemma_life.cobrowse_owner_questions','public.life_browser_events']) {
      assert.deepEqual(await rows('select * from '+store+' where session_id=$1',browser),[]);
    }
    await phone('tab',{tab_ref:'t1',generation:1,snapshot:null});
    assert.deepEqual(await phone('events',{after:sent.sequence-1}),[]);
    assert.deepEqual(await worker.read(task,sent.sequence-1),[]);
    assert.equal(await tab([]),true);
  });
  await t.test('an active Worker asks through the admitted tool and guarded post for live tabs',async()=>{
    const {admitDrive,callDrive}=await import('../../../supabase/functions/mcp/drive/tool-task.ts');
    const {validDriveInput}=await import('../../../supabase/functions/mcp/drive/inputs.ts');
    const [{principal,ref:author}]=await rows("select principal,ref from lemma_life.drive_task_participants where task_id=$1 and display_name='Worker'",id);
    const other=crypto.randomUUID();
    await rows('insert into auth.oauth_clients(id) values($1)',other);
    await rows("insert into public.life_clients(user_id,oauth_client_id,label,status) values($1,$2,'Other worker','active')",owner,other);
    await rows("insert into lemma_life.drive_task_participants(task_id,principal,role,display_name,state,joined,reports_to) select $1,$2,'worker','Other','active',now(),m.id from lemma_life.drive_task_participants m where m.ref=$3",id,other,actor);
    const oauth=async client=>{
      const session=crypto.randomUUID();
      await rows('insert into auth.sessions(id,user_id,oauth_client_id) values($1,$2,$3)',session,owner,client);
      return {...caller,client,session};
    };
    const worker=await oauth(principal),second=await oauth(other),main=await oauth(client);
    const call=async (args,who=worker,tool='drive_task')=>{
      const request=crypto.randomUUID(),input={task_ref:task,generation:1,...args};
      assert.equal(validDriveInput(tool,input),true);
      assert.equal(await admitDrive(db,who,request,{tool,operation:args.op},true,signal),'allowed');
      return callDrive(db,who,request,tool,input,signal);
    };
    const ask={op:'ask_owner',question:'Which photo?',choices:fixtures.valid[1].choices,allow_text:false,expires_in:120,tab_ref:'t1'};
    assert.equal((await call({...ask,generation:0})).code,'denied');
    assert.equal((await call({...ask,tab_ref:'missing'})).code,'denied');
    assert.equal((await call({op:'propose_use',tab_ref:'t1',version:'version_123',field:'page'},worker,'drive_workspace')).code,'denied');
    await phone('tab',{tab_ref:'old',generation:1,snapshot});
    await rows("update lemma_life.drive_task_transient set expires=now()-interval '1 second' where task_id=$1 and category='tab' and ref='old'",id);
    assert.equal((await call({...ask,tab_ref:'old'})).code,'denied');
    assert.equal(await tab([]),true);
    const {kind,trust,...report}=fixtures.valid[3];
    for(const fields of [{op:'say',text:'Ready'},{op:'report',...report}]){
      const posted=(await call({...fields,tab_ref:'t1'})).value.event;
      assert.equal(posted.from,author);
      assert.deepEqual(posted.to,[actor]);
      assert.equal(posted.transient,true);
      if(fields.op==='report') assert.deepEqual(posted.body,{kind,trust,...report});
      assert.deepEqual((await call({op:'events',after:posted.sequence-1},second)).value.events,[]);
    }
    const ownerBindings=[];
    for(const profile of ['private','personal']){
      if(profile==='personal') await phone('tab',{tab_ref:'t1',generation:1,snapshot:{...snapshot,profile}});
      const tab_version=profile==='private'?7:11;
      await phone('tab',{tab_ref:'t1',generation:1,snapshot:{...snapshot,profile,tab_version}});
      const sent=(await call(ask)).value?.event;
      assert.equal(sent?.from,author);
      assert.equal(sent.profile,profile);
      assert.equal(sent.transient,profile==='private');
      const [question]=await phone('events',{after:sent.sequence-1});
      assert.equal(question.carrier.payload.tab_ref,'t1');
      assert.equal(question.carrier.payload.id,sent.body.id);
      assert.deepEqual(question.to,['owner']);
      ownerBindings.push([question.profile,question.generation,question.tab_version]);
      await phone('say',{...active,profile,text:'Two',to:[],answer_to:sent.body.id});
      const [answer]=(await call({op:'events',after:sent.sequence})).value.events;
      assert.deepEqual(answer.to,[author]);
      assert.equal(answer.carrier.payload.answer_to,sent.body.id);
      const read={op:'events',after:sent.sequence-1};
      assert.deepEqual((await call(read,second)).value.events,[]);
      assert.deepEqual((await call(read,main)).value.events,[]);
      if(profile==='private') assert.deepEqual(await rows('select * from lemma_life.drive_task_events where task_id=$1',id),[]);
      await phone('tab',{tab_ref:'t1',generation:1,snapshot:null});
      assert.deepEqual((await call(read)).value.events,[]);
      assert.deepEqual(await phone('events',{after:read.after}),[]);
      assert.equal((await call(ask)).code,'denied');
    }
    assert.equal(await tab([]),true);
    // The signed Owner read must preserve both stored fields through Companion
    // verification. A question without a tab stays unbound even with t1 live.
    const {tab_ref,...planningAsk}=ask;
    const planning=(await call(planningAsk)).value.event;
    const [row]=await phone('events',{after:planning.sequence-1});
    assert.equal(row.sequence,planning.sequence);
    assert.equal(row.carrier.payload.id,planning.body.id);
    assert.equal(Object.hasOwn(row.carrier.payload,'tab_ref'),false);
    ownerBindings.push([row.profile,row.generation,row.tab_version]);
    assert.deepEqual(ownerBindings,[['private',1,7],['personal',1,11],[undefined,null,null]]);
  });
  await assert.rejects(grant({...site,site:'https://other.example.org'}));
  assert.equal((await grant(site)).accepted,true);
  const allowed=async origin=>(await rows('select lemma_life.drive_site_scope_live(t,m.id,$1,$2) ok from lemma_life.drive_tasks t join lemma_life.drive_task_participants m on m.task_id=t.id where m.ref=$3',browser,origin,actor))[0].ok;
  assert.equal(await allowed(snapshot.site),true);
  assert.equal(await allowed('https://other.example.org'),false);
  await phone('tab',{tab_ref:'t2',generation:1,snapshot:{...snapshot,site:'https://other.example.org'}});
  assert.equal(await allowed(snapshot.site),false);
  assert.equal(await allowed('https://other.example.org'),false);
  const [{file}]=await rows("select lemma_life.drive_owner_offer(t,$2) as file from lemma_life.drive_tasks t where t.id=$1",id,
    {name:'application.pdf',size:100,sha256:'a'.repeat(64),mime:'application/pdf'});
  assert.equal((await grant({resource:'file',resource_ref:file.file,file_version:1,access:'upload'})).accepted,true);
  assert.deepEqual(await rows('select public.drive_file_read($1,$2,$3,$4) as result',owner,task,client,file.version),[{result:null}]);
  // Exercise the manager-only admission RPC and the immutable version. Only
  // the external Storage signing service is replaced with a closed fixture.
  const manager=crypto.randomUUID();
  await rows('insert into auth.oauth_clients(id) values($1)',manager);
  await rows("insert into public.life_clients(user_id,oauth_client_id,label,status) values($1,$2,'Manager','active')",owner,manager);
  await rows("insert into lemma_life.drive_task_participants(task_id,principal,role,display_name,state,joined) values($1,$2,'workspace','Manager','active',now())",id,manager);
  const [{object_path}]=await rows("select object_path from lemma_life.drive_task_file_versions where ref=$1",file.version);
  await rows("insert into storage.objects(bucket_id,name,metadata) values('drive-workspace',$1,$2)",object_path,{size:100,mimetype:'application/pdf'});
  assert.equal((await rows("select public.drive_file_admit($1,$2,$3,$4,$5,100) ok",owner,task,manager,file.version,'a'.repeat(64)))[0].ok,true);
  assert.equal(await tab([]),true);
  // Verify the blocked case before creating any genuine nomination.
  const propose=async()=> {
    const [{request}]=await rows("select public.drive_task_request($1,$2,$3,$4,'read_access','tap_once',now()+interval '4 minutes') as request",
      owner,task,client,{...snapshot,generation:1,tab_ref:'t1'});
    return {kind:'request_security',trigger:'owner_request',...request};
  };
  const security=driveSecurity(db,caller,signal);
  assert.equal(await tab([]),true);
  const before=await propose();
  await assert.rejects(security.request(task,before));
  const tuple=({ref,revision,digest})=>({ref,revision,digest});
  assert.equal(await tab(['payment'],tuple(before)),true);
  await assert.rejects(security.request(task,before));
  await assert.rejects(security.request(task,{...before,policy_facts:[]}));
  assert.deepEqual(await rows('select ref from lemma_life.drive_security_nominations'),[]);
  await phone('tab',{tab_ref:'t1',generation:1,snapshot:null});
  assert.equal(await tab([]),true);
  assert.equal((await grant(site)).accepted,true);
  const [{upload}]=await rows("select public.drive_task_request($1,$2,$3,$4,'send','screen_lock',now()+interval '4 minutes') as upload",
    owner,task,client,{...snapshot,generation:1,tab_ref:'t1',field:'transcript',frame:'https://apply.example.org',file_ref:file.file,file_version:1});
  snapshot.frame='https://apply.example.org';
  snapshot.field='transcript';
  const signedUpload={...upload,generation:1};
  const pending=await phone('status',{});
  assert.equal(pending.requests.length,0);
  const projection=pending.pending_classifications[0];
  assert.ok(Date.parse(projection.expires_at)>Date.now());
  assert.deepEqual(projection,{...upload,expires_at:projection.expires_at,effect:'send',file:'application.pdf',size:100,sha256:'a'.repeat(64),mime:'application/pdf',
    binding:{...snapshot,recipient:upload.ref,generation:1,tab_ref:'t1',file_ref:file.file,file_version:1}});
  await assert.rejects(tab([],upload));
  snapshot.recipient=upload.ref;
  await assert.rejects(approve('drive-decision-v1',{...upload,action:'approve'}));
  await assert.rejects(tab([],{...upload,revision:2}));
  await assert.rejects(tab([],{...upload,digest:'f'.repeat(64)}));
  assert.equal(await tab([],upload),true);
  await t.test('a signed Private upload needs Security before any approval, claim or release',async()=>{
    const status=async()=>(await phone('status',{})).requests.find(row=>row.ref===upload.ref);
    assert.equal((await status()).review,'held');
    await assert.rejects(approve('drive-decision-v1',{...upload,action:'approve'}));
    await assert.rejects(phone('claim',signedUpload));
    await assert.rejects(phone('read_by_claim',{...signedUpload,claim:crypto.randomUUID()}));
    assert.deepEqual(urls,[]);
    assert.equal(await tab([],upload),true);
    assert.equal((await status()).review,'held');
    const invitation=await security.request(task,{kind:'request_security',trigger:'combined_disclosure',...upload});
    const reviewer=crypto.randomUUID();
    await rows('insert into auth.oauth_clients(id) values($1)',reviewer);
    await rows("insert into public.life_clients(user_id,oauth_client_id,label,status) values($1,$2,'Assessor','active')",owner,reviewer);
    const assessor=driveSecurity(db,{...caller,client:reviewer},signal);
    assert.equal((await assessor.join(task,{kind:'join_security',ref:invitation.invitation})).state,'reserved');
    const reservation=(await phone('status',{})).security;
    assert.deepEqual(reservation.evidence_classes,['private_transfer']);
    await approve('security-appointment-v1',{...tuple(reservation),action:'confirm'});
    const preview=(await phone('status',{})).security.case;
    assert.deepEqual(preview.preview.observations,['private_transfer']);
    await approve('security-case-release-v1',{...tuple(preview),action:'release'});
    const active=await assessor.next(task);
    assert.deepEqual(active.case,preview.preview);
    const response={kind:'assess',ref:active.ref,revision:active.revision,assessment:'no_objection'};
    const receipt=await assessor.assess(task,response);
    assert.deepEqual(await assessor.assess(task,response),receipt);
    assert.equal((await status()).review,'satisfied');
    assert.equal((await status()).state,'waiting');
    await assert.rejects(phone('claim',signedUpload));
    assert.deepEqual(urls,[]);
  });
  assert.equal((await approve('drive-decision-v1',{...upload,action:'approve'})).outcome,'approved');
  const {claim}=await phone('claim',signedUpload);
  const claimed={...signedUpload,claim};
  await assert.rejects(phone('read_by_claim',{...claimed,claim:crypto.randomUUID()}));
  assert.deepEqual(urls,[]);
  const read=await phone('read_by_claim',claimed);
  assert.equal(read.file_ref,file.file);
  assert.equal(read.file_version,1);
  assert.equal(read.sha256,'a'.repeat(64));
  assert.equal(read.url,'https://core.example.org/storage/v1/object/sign/drive-workspace/'+object_path+'?token=fixture');
  assert.deepEqual(urls,[object_path]);
  const fresh=(await phone('status',{})).requests.find(row=>row.ref===upload.ref);
  for(const [key,value] of Object.entries(projection)) assert.deepEqual(fresh[key],value);
  assert.equal(fresh.claim,claim);
  assert.equal(fresh.released,true);
  assert.equal(fresh.state,'claimed');
  assert.equal(Object.hasOwn(fresh,'url'),false);
  await assert.rejects(phone('read_by_claim',claimed));
  await assert.rejects(phone('claim',signedUpload));
  assert.equal((await phone('receipt',{...claimed,outcome:'uncertain'})).outcome,'uncertain');
  await assert.rejects(phone('read_by_claim',claimed));
  const evidence={name:'application.pdf',size:100,acknowledgement:'Received'};
  assert.equal((await phone('reconcile',{...claimed,outcome:'confirmed',policy_facts:[],evidence})).outcome,'confirmed');
  assert.deepEqual(urls,[object_path]);
  assert.deepEqual(await rows("select * from lemma_life.drive_task_claims where task_id=$1",id),[]);
  assert.deepEqual(await rows("select * from lemma_life.drive_task_receipts where claim=$1",claim),[]);
  await t.test('a replacement Personal tab cannot revive its predecessor’s question or unclassified request',async()=>{
    const personal={tab_ref:'t3',profile:'personal',generation:1};
    const live={...snapshot,profile:'personal',frame:'top',field:'page',recipient:snapshot.site};
    const observe=next=>phone('tab',{tab_ref:personal.tab_ref,generation:1,snapshot:next});
    await observe(live);
    await grant(site);
    const main=driveEvents(db,caller,signal);
    const sent=await main.post(task,{...fixtures.valid[1],id:crypto.randomUUID()},[],personal);
    const [{request}]=await rows("select public.drive_task_request($1,$2,$3,$4,'read_access','tap_once',now()+interval '4 minutes') as request",
      owner,task,client,{...live,...personal});
    await observe(live);
    const [question]=await phone('events',{after:sent.sequence-1});
    assert.equal(question.carrier.payload.id,sent.body.id);
    assert.equal((await phone('status',{})).pending_classifications[0].ref,request.ref);
    await observe(null);
    await observe(live);
    await grant(site);
    assert.deepEqual(await phone('events',{after:sent.sequence-1}),[]);
    await assert.rejects(phone('say',{...personal,text:'Two',to:[],answer_to:sent.body.id}));
    const fresh=await phone('status',{});
    assert.deepEqual(fresh.pending_classifications,[]);
    assert.equal(fresh.requests.find(row=>row.ref===request.ref).state,'stale');
    await assert.rejects(observe({...live,policy_facts:[],policy_request:request}));
  });
  snapshot.tab_version++;
  assert.equal(await tab([]),true);
  const live=await propose();
  assert.equal(await tab([],tuple(live)),true);
  assert.equal((await security.request(task,live)).state,'invited');
  assert.deepEqual((await phone('status',{})).security_request,{ref:live.ref,revision:live.revision,digest:live.digest});
  assert.deepEqual(await phone('session_end',{...sessionArgs,generation:1}),{generation:2,state:'paused'});
  assert.equal(await allowed(snapshot.site),false);
  await assert.rejects(grant(site));
});

test('a signed withdrawal between context and dispatch refuses work and only the supported phone receives it',async t=>{
  const {createHash,generateKeyPairSync,sign}=await import('node:crypto');
  const {deviceStatementFrame}=await import('../../../supabase/functions/mcp/life-device-signature.ts');
  const {applyDriveStatement}=await import('../../../supabase/functions/mcp/drive/owner-statements.ts');
  const {applyCapabilities}=await import('../../../supabase/functions/mcp/drive/capabilities.ts');
  const {admitDrive,callDrive}=await import('../../../supabase/functions/mcp/drive/tool-task.ts');
  const {validDriveInput}=await import('../../../supabase/functions/mcp/drive/inputs.ts');
  const pg=await migratedDatabase(t);
  const rows=async(sql,...args)=>(await pg.query(sql,args)).rows;
  const {owner,client,session}=caller;
  const chat={...caller,expiresAt:Math.floor(Date.now()/1000)+300};
  const deviceCaller={p_owner:owner,p_auth_session:crypto.randomUUID()};
  await rows('insert into auth.users(id) values($1)',owner);
  await rows('insert into auth.oauth_clients(id) values($1)',client);
  await rows('insert into auth.sessions(id,user_id,oauth_client_id) values($1,$2,$3),($4,$2,null)',session,owner,client,deviceCaller.p_auth_session);
  await rows("insert into public.life_clients(user_id,oauth_client_id,label,status) values($1,$2,'Main','active')",owner,client);
  await rows('insert into public.settings(user_id,flags) values($1,$2)',owner,{driveTasks:true});
  await rows('insert into public.life_policy(user_id,enabled) values($1,true)',owner);

  let afterContext;
  const lateErrors=[];
  const db={async rpc(name,args){
    assert.ok(['drive_chat_admit','drive_chat_finish','drive_chat_create','drive_chat_context','drive_chat_perform',
      'drive_task_member','drive_device_authority','drive_phone_action','drive_phone_workers','drive_security_status',
      'drive_capability_authority','drive_report_capabilities','life_phone_result_authority','life_record_browser_v3_result',
      'drive_owner_apply','drive_chat_browser_read'].includes(name),name);
    const params=Object.keys(args).map((key,i)=>key+'=> $'+(i+1));
    let result;
    try {
      result=await pg.transaction(async tx=>{
        await tx.exec('set local role service_role');
        // PostgREST accepts hex bytea. PGlite requires the equivalent bytes.
        const values=Object.entries(args).map(([key,value])=>{
          if(key!=='p_result_sha256' && key!=='p_signature')return value;
          assert.match(value,/^\\x(?:[0-9a-f]{2})+$/);
          return Buffer.from(value.slice(2),'hex');
        });
        return (await tx.query('select public.'+name+'('+params.join(',')+') as data',values)).rows[0];
      });
    } catch(error) {
      if(name==='drive_chat_perform' && error.code==='LD065'){
        lateErrors.push(args.p_operation);
        // Exercise both a thrown driver error and a returned PostgREST error.
        if(args.p_operation==='drive_task_event_post')return {data:null,error:{code:error.code}};
      }
      throw error;
    }
    // Supabase RPCs are separate commits. Preserve the context bytes and
    // change the real capability registry in between those commits.
    if(name==='drive_chat_context' && afterContext)await afterContext(result.data);
    return result;
  }};
  const run=async args=>{
    const key=crypto.randomUUID();
    assert.equal(validDriveInput('drive_task',args),true,args.op);
    assert.equal(await admitDrive(db,chat,key,{tool:'drive_task',operation:args.op},true,signal),'allowed');
    const response=await callDrive(db,chat,key,'drive_task',args,signal);
    const [{outcome}]=await rows('select outcome from lemma_life.drive_tool_receipts where request_key=$1',key);
    return {response,outcome};
  };
  const created=await run({op:'create',goal:'Compare forms',public_brief:'Count questions'});
  assert.equal(created.outcome,'done');
  const {task_ref,generation}=created.response.value;
  const task={task_ref,generation};
  assert.equal((await run({...task,op:'say',text:'Planning'})).outcome,'done');
  const {kind,trust,...report}=fixtures.valid[3];
  assert.equal((await run({...task,op:'report',...report})).outcome,'done');

  let clock=Date.now()-1000;
  const enroll=async label=>{
    const {privateKey,publicKey}=generateKeyPairSync('ec',{namedCurve:'P-256'});
    const {x,y}=publicKey.export({format:'jwk'});
    const point=(Buffer.from(y,'base64url').at(-1)&1?'03':'02')+Buffer.from(x,'base64url').toString('hex');
    const keyId=createHash('sha256').update(publicKey.export({type:'spki',format:'der'})).digest('hex');
    const [{id}]=await rows("insert into public.app_devices(user_id,device_key,label,platform) values($1,$2,$3,'android') returning id",owner,crypto.randomUUID(),label);
    await rows("insert into public.life_device_keys(user_id,app_device_id,label,purpose,public_key,key_id) values($1,$2,$3,'device',decode($4,'hex'),$5)",owner,id,label,point,keyId);
    const signed=(domain,request,json)=>sign('sha256',deviceStatementFrame(domain,owner,id,request,null,
      createHash('sha256').update(json).digest()),privateKey).toString('base64');
    return {
      id,
      signResult(command,session,json){
        return sign('sha256',deviceStatementFrame('lemma.device-result.v1\0',owner,id,command,session,
          createHash('sha256').update(json).digest()),privateKey).toString('base64');
      },
      async capabilities(capabilities){
        const request_id=crypto.randomUUID();
        const json=JSON.stringify({device_id:id,request_id,reported_at:new Date(++clock).toISOString(),capabilities});
        const signature=signed('lemma.device-capabilities.v1\0',request_id,json);
        assert.deepEqual(await applyCapabilities(db,deviceCaller,json,signature,signal),{driveTasks:true});
      },
      receive(op,args){
        const statement_id=crypto.randomUUID();
        const json=JSON.stringify({device_id:id,statement_id,task:task_ref,expires_at:new Date(Date.now()+60000).toISOString(),op,args});
        const signature=signed('lemma.drive-device.v1\0',statement_id,json);
        return applyDriveStatement({db,caller:deviceCaller,json,signature,signal},false);
      },
    };
  };
  const first=await enroll('First'),second=await enroll('Second');
  const worker={...task,op:'request_worker',role:'worker',inputs:[],output:'derived'};
  const question={...task,op:'ask_owner',question:'Continue?',choices:[],allow_text:true,expires_in:120};
  const refused={outcome:'refused',response:{code:'refused',details:{update_hint:'Lemma on the phone needs an update for this step'}}};
  for(const operation of [worker,question])assert.deepEqual(await run(operation),refused);
  const pending=async()=>rows("select (select count(*)::int from lemma_life.drive_worker_requests) workers,"+
    "(select count(*)::int from lemma_life.drive_task_invitations) invitations,"+
    "(select count(*)::int from lemma_life.drive_event_feed where kind='question') questions,"+
    "(select count(*)::int from lemma_life.drive_requests_all) approvals,"+
    "(select count(*)::int from public.life_device_commands) commands");
  const empty=[{workers:0,invitations:0,questions:0,approvals:0,commands:0}];
  assert.deepEqual(await pending(),empty);
  const received=[];
  for(const operation of [worker,question]){
    await first.capabilities(['drive_task_v1']);
    let withdrawn=false;
    afterContext=async ctx=>{
      assert.equal(ctx.phone,true);
      await first.capabilities(['tab_profiles_v1']);
      withdrawn=true;
    };
    received.push(await run(operation));
    afterContext=undefined;
    assert.equal(withdrawn,true);
  }
  assert.deepEqual({received,pending:await pending(),lateErrors},{received:[refused,refused],pending:empty,
    lateErrors:['drive_chat_request_worker','drive_task_event_post']});

  await first.capabilities(['drive_task_v1']);
  await second.capabilities(['tab_profiles_v1']);
  assert.equal((await run(worker)).outcome,'done');
  const sent=await run(question);
  assert.equal(sent.outcome,'done');
  const [proposal]=(await first.receive('status',{})).pending_workers;
  assert.equal(proposal.role,'worker');
  const cursor={after:sent.response.value.event.sequence-1};
  const [event]=await first.receive('events',cursor);
  assert.equal(event.carrier.payload.id,sent.response.value.event.body.id);
  for(const [op,args] of [['status',{}],['events',cursor],['invite',proposal]]){
    await assert.rejects(second.receive(op,args),{code:'42501',message:'Phone update required'});
  }
  assert.deepEqual(await pending(),[{...empty[0],workers:1,questions:1}]);
  assert.deepEqual((await first.receive('status',{})).pending_workers,[proposal]);
  assert.ok((await first.receive('invite',proposal)).invitation);

  await t.test('a signed v3 ref result can settle once after the relay timed out without persisting Private content',async()=>{
    const {storeSignedPhoneResult}=await import('../../../supabase/functions/mcp/browser-result-store.ts');
    const key=crypto.randomUUID(),seat=crypto.randomUUID(),grant=crypto.randomUUID(),request=crypto.randomUUID();
    const [{id:actor}]=await rows('select id from public.life_clients where oauth_client_id=$1',client);
    await rows("insert into public.life_access_requests(user_id,id,client_id,scope,requested_seconds,generation,created_at,deadline_at,decision,decided_at) "+
      "values($1,$2,$3,'life.browser',900,0,now(),now()+interval '5 minutes','approved',clock_timestamp())",owner,request,actor);
    await rows("insert into public.life_grants(user_id,id,client_id,request_id,scope,generation,issued_at,expires_at) "+
      "values($1,$2,$3,$4,'life.browser',0,now(),now()+interval '15 minutes')",owner,grant,actor,request);
    await rows("insert into public.life_browser_sessions(user_id,id,device_id,client_id,generation,mode,state,task,expires_at) "+
      "values($1,$2,$3,$4,0,'drive','active','Test',now()+interval '10 minutes')",owner,seat,first.id,actor);
    await rows('insert into lemma_life.browser_attachment_versions(user_id,session_id,version) values($1,$2,1)',owner,seat);
    await rows("insert into lemma_life.browser_bindings(user_id,session_id,client_id,scope,grant_id,attachment_version,snapshot_ref,snapshot_targets) "+
      "values($1,$2,$3,'life.browser',$4,1,'fixture-map',$5)",owner,seat,actor,grant,{target:'fixture-field'});
    await first.capabilities(['drive_task_v1','tab_profiles_v1']);
    const [{issued}]=await rows("select public.life_browser_begin_v3($1,$2,$3,$4,$5,'browser_act','act',$6,$7,20000,array['fill_text']) as issued",
      owner,client,session,chat.expiresAt,key,seat,{protocol_version:3,steps:[{kind:'fill_text',target_ref:'target',text:'Typed secret'}]});
    const {command_id}=issued.command;
    await rows("select set_config('request.jwt.claims',$1,false)",JSON.stringify({iss:'https://yemqnhnztlbyxmjxidis.supabase.co/auth/v1',
      role:'authenticated',aud:'authenticated',is_anonymous:false,sub:owner,session_id:deviceCaller.p_auth_session}));
    const [{claimed}]=await rows('select public.life_phone_command($1,$2,1) as claimed',first.id,command_id);
    assert.equal(claimed.args.steps[0].target_ref,'fixture-field');
    await rows('update lemma_life.browser_owner_waits set claim_until=clock_timestamp() where request_key=$1',key);
    const [{released}]=await rows('select public.life_browser_release($1,$2,$3,$4,$5,null,true) as released',owner,client,session,chat.expiresAt,key);
    assert.equal(released.code,'needs_phone');
    assert.equal(released.private_step,true);
    const statement={protocol_version:3,command_id,completed_at:new Date().toISOString().slice(0,19)+'Z',outcome:'done',
      payload:{kind:'steps',results:[{step_index:0,outcome:'applied',changed:{url:false,title:false,content:true},settled:true}],
        page:{url:'https://example.org/private-path',title:'Secret title',profile:'private',tab:'t1'}}};
    const exact=JSON.stringify(statement);
    const signature=first.signResult(command_id,seat,exact);
    const submit=(wire,sig)=>storeSignedPhoneResult(db,deviceCaller,wire,sig,signal);
    const wrong=await submit(exact,second.signResult(command_id,seat,exact));
    const longer=structuredClone(statement);
    longer.payload.results.push({...longer.payload.results[0],step_index:1});
    const invalid=JSON.stringify(longer);
    const malformed=await submit(invalid,first.signResult(command_id,seat,invalid));
    const valid=await submit(exact,signature),repeat=await submit(exact,signature);
    assert.deepEqual({wrong,malformed,valid,repeat},{wrong:400,malformed:400,valid:204,repeat:409});
    const [{payload,status,outcome,args,wire,transient}]=await rows(
      'select r.payload,c.status,s.outcome,v.args,v.payload wire,h.args transient from public.life_device_commands c '+
      'join public.life_device_results r on r.command_id=c.id join lemma_life.browser_v3_commands v on v.command_id=c.id '+
      'join lemma_life.mcp_browser_step_receipts s on s.request_key=v.request_key '+
      'left join lemma_life.drive_browser_handoff h on h.command_id=c.id where c.id=$1',command_id);
    assert.deepEqual({payload,status,outcome,args,wire,transient},{status:'done',outcome:'applied',args:null,wire:null,transient:null,
      payload:{kind:'steps',results:[{step_index:0,outcome:'applied'}]}});

    // A signed link and site grant now bind a second retained claim. The
    // original attachment is needed by the public next RPC as well.
    const attached=crypto.randomUUID();
    await rows("insert into public.life_grant_uses(user_id,request_key,client_id,grant_id,scope,decision) values($1,$2,$3,$4,'life.browser','served')",
      owner,attached,actor,grant);
    await rows("insert into lemma_life.mcp_call_details(user_id,request_key,tool,operation,outcome,session_id) "+
      "values($1,$2,'browser_read','attach','done',$3)",owner,attached,seat);
    await rows("insert into lemma_life.browser_calls(user_id,request_key,command_id,session_id,client_id,calling_session,scope,"+
      "grant_id,attachment_version,tool,operation,released_at) values($1,$2,gen_random_uuid(),$3,$4,$5,'life.browser',$6,1,'browser_read','attach',clock_timestamp())",
      owner,attached,seat,actor,session,grant);
    const approval=generateKeyPairSync('ec',{namedCurve:'P-256'});
    const pub=approval.publicKey.export({format:'jwk'});
    const point=Buffer.concat([Buffer.of(2+(Buffer.from(pub.y,'base64url').at(-1)&1)),Buffer.from(pub.x,'base64url')]);
    const [{id:enrollment_id}]=await rows('insert into public.app_device_approval_keys(user_id,device_id,approval_key,revision) '+
      'values($1,$2,$3,1) returning id',owner,first.id,'p256v1:'+point.toString('base64url'));
    assert.deepEqual(await first.receive('session_start',{browser_session_ref:seat,generation:0}),{generation:1,state:'active'});
    const site='https://example.org';
    assert.equal(await first.receive('tab',{tab_ref:'t1',generation:1,snapshot:{
      profile:'private',tab_version:1,site,frame:'top',field:'page',recipient:site}}),true);
    const {ref,revision,digest}=(await first.receive('status',{})).participants[0];
    const key_id=createHash('sha256').update(approval.publicKey.export({type:'spki',format:'der'})).digest('hex');
    const statement_id=crypto.randomUUID();
    const json=JSON.stringify({device_id:first.id,statement_id,task:task_ref,expires_at:new Date(Date.now()+60000).toISOString(),
      key_id,enrollment_id,domain:'drive-participant-v1',generation:1,ref,revision,digest,action:'grant_scope',
      scope:{resource:'site',resource_ref:seat,access:'read_page',site}});
    const frame=deviceStatementFrame('drive-participant-v1\0',owner,first.id,statement_id,null,createHash('sha256').update(json).digest());
    const signed=sign('sha256',frame,approval.privateKey).toString('base64');
    assert.equal((await applyDriveStatement({db,caller:deviceCaller,json,signature:signed,signal},true)).accepted,true);
    const {readBrowserWithSiteAccess}=await import('../../../supabase/functions/mcp/browser-relay.ts');
    const read=op=>readBrowserWithSiteAccess(db,chat,crypto.randomUUID(),{op,session:seat,task_ref,generation:1},signal);
    const next=()=>read('next');
    const timeout=async()=>{
      const linked=crypto.randomUUID();
      await rows("update lemma_life.browser_bindings set snapshot_ref='fresh-map',snapshot_targets=$2 where session_id=$1",seat,{target:'fixture-field'});
      const [{call}]=await rows("select public.life_browser_begin_v3($1,$2,$3,$4,$5,'browser_act','act',$6,$7,20000,array['click']) as call",
        owner,client,session,chat.expiresAt,linked,seat,{protocol_version:3,task_ref,generation:1,steps:[{kind:'click',target_ref:'target'}]});
      const id=call.command.command_id;
      assert.equal((await rows('select public.life_phone_command($1,$2,1) as claimed',first.id,id))[0].claimed.command_id,id);
      await rows('update lemma_life.browser_owner_waits set claim_until=clock_timestamp() where request_key=$1',linked);
      const [{reply}]=await rows('select public.drive_chat_browser_release($1,$2,$3,$4,$5,null,true) as reply',owner,client,session,chat.expiresAt,linked);
      assert.equal(reply.code,'needs_phone');
      return id;
    };
    assert.deepEqual(await read('tabs'),{value:{status:'done',session:seat,untrusted:true,
      payload:{kind:'tabs',tabs:[{tab_ref:'t1',title:site}]}}});
    const id=await timeout();
    assert.equal((await next()).code,'waiting_for_owner');
    const linkedResult=JSON.stringify({...statement,command_id:id,completed_at:new Date().toISOString().slice(0,19)+'Z'});
    assert.equal(await submit(linkedResult,first.signResult(id,seat,linkedResult)),204);
    const summary={status:'done',session:seat,untrusted:true};
    assert.deepEqual(await next(),{value:{...summary,payload:{kind:'steps',results:[{step_index:0,outcome:'applied'}]}}});
    assert.deepEqual(await next(),{value:{...summary,payload:{kind:'ack'}}});

    // A signed stale reference can omit steps. Do not change its code or
    // expose the original target to this task's continuation.
    const staleCommand=await timeout();
    const stale=JSON.stringify({protocol_version:3,command_id:staleCommand,completed_at:new Date().toISOString().slice(0,19)+'Z',
      outcome:'stale_ref',payload:{target_ref:'fixture-field'}});
    assert.equal(await submit(stale,first.signResult(staleCommand,seat,stale)),204);
    assert.deepEqual(await next(),{code:'stale_ref'});
    assert.deepEqual(await next(),{value:{...summary,payload:{kind:'ack'}}});
  });
});
