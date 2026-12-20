import {readdir, readFile} from 'node:fs/promises';
import {oauthProviderSchemaSql} from '../../fixtures/oauth-consent/provider-schema.mjs';
import {authJwt} from '../sql/fixtures/auth-jwt.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import {relayBrowser} from '../../../supabase/functions/mcp/browser-relay.ts';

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

test('B5 / OS-L65 Design 8: linked browser calls require current task, generation, participant and grant before enqueue',async t=>{
  const signal=new AbortController().signal;
  const caller={owner:crypto.randomUUID(),client:crypto.randomUUID(),session:crypto.randomUUID(),expiresAt:Math.floor(Date.now()/1000)+600};
  const {createHash,generateKeyPairSync,sign}=await import('node:crypto');
  const {deviceStatementFrame}=await import('../../../supabase/functions/mcp/life-device-signature.ts');
  const {applyDriveStatement}=await import('../../../supabase/functions/mcp/drive/owner-statements.ts');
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
  const oauth=crypto.randomUUID(),request=crypto.randomUUID(),expiry=Math.floor(Date.now()/1000)+600;
  await rows('insert into auth.sessions(id,user_id,oauth_client_id) values($1,$2,$3)',oauth,owner,client);
  const [{grant:admission}]=await rows("select public.drive_chat_admit($1,$2,$3,$4,$5,'drive_task','create',true) as grant",owner,client,oauth,expiry,request);
  assert.equal(admission,'allowed');
  const [{task}]=await rows("select public.drive_chat_create($1,$2,$3,$4,$5,null,'Plan',null)->>'task_ref' as task",owner,client,oauth,expiry,request);
  const [{id,actor}]=await rows("select t.id,p.ref as actor from lemma_life.drive_tasks t join lemma_life.drive_task_participants p on p.task_id=t.id where t.ref=$1 and p.role='main'",task);
  assert.deepEqual(await rows('select reserved_by from lemma_life.drive_task_invitations where task_id=$1',id),[]);
  const [{id:device}]=await rows("insert into public.app_devices(user_id,device_key,label,platform) values($1,$2,'Fixture','android') returning id",owner,crypto.randomUUID());
  const [{id:key}]=await rows("insert into public.life_device_keys(user_id,app_device_id,label,purpose,public_key,key_id) values($1,$2,'Fixture','device',decode($3,'hex'),$4) returning id",owner,device,point,keyId);
  const [{id:browser}]=await rows("insert into public.life_browser_sessions(user_id,device_id,device_key_id,generation,mode,client_id,task,state,expires_at) values($1,$2,$3,0,'drive',$4,'Fixture','active',now()+interval '10 minutes') returning id",owner,device,key,registered);
  const approval=generateKeyPairSync('ec',{namedCurve:'P-256'});
  const pub=approval.publicKey.export({format:'jwk'});
  const compressed=Buffer.concat([Buffer.of(2+(Buffer.from(pub.y,'base64url').at(-1)&1)),Buffer.from(pub.x,'base64url')]);
  const [{id:enrollment}]=await rows('insert into public.app_device_approval_keys(user_id,device_id,approval_key,revision) values($1,$2,$3,1) returning id',owner,device,'p256v1:'+compressed.toString('base64url'));
  await rows("insert into lemma_life.drive_device_capabilities(user_id,device_id,device_key_id,reported_at,request_id,capabilities) values($1,$2,$3,now(),gen_random_uuid(),array['tab_profiles_v1','drive_task_v1'])",owner,device,key);
  const db={async rpc(name,args){
    assert.ok(['drive_chat_admit','drive_chat_finish','drive_chat_context','drive_chat_perform','drive_device_authority','drive_phone_action','drive_owner_apply','drive_claim_file','drive_phone_execution','drive_phone_workers','drive_security_status','drive_task_member','drive_task_event_post','drive_task_events_read','drive_security_policy','drive_security_nominate','drive_security_join','drive_security_apply','drive_security_review'].includes(name));
    const params=Object.keys(args).map((key,i)=>key+'=> $'+(i+1));
    const [result]=await rows('select public.'+name+'('+params.join(',')+') as data',...Object.values(args));
    return result;
  }};
  const snapshot={profile:'private',tab_version:1,site:'https://example.org',frame:'top',field:'page',recipient:'https://example.org'};
  const storage={from(){throw new Error('This admission fixture never uses Storage');}};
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
  // Purely in-memory. The test-only guard aborts the whole statement at
  // the attempted device queue write, even for an expected positive path.
  // No device or network service participates in this regression.
  const [{sid}]=await rows('select id sid from auth.sessions where user_id=$1 and oauth_client_id=$2',owner,client);
  const fixtureCaller={...caller,session:sid,expiresAt:Math.floor(Date.now()/1000)+300};
  await rows('create temp table seat as select $1::uuid owner_id,$2::uuid client_id,$3::uuid session_id,gen_random_uuid() grant_id,gen_random_uuid() request_id,gen_random_uuid() attach_request',owner,registered,browser);
  await pg.exec("insert into public.life_access_requests(user_id,id,client_id,scope,requested_seconds,generation,created_at,deadline_at,decision,decided_at)\n  select owner_id,request_id,client_id,'life.browser',900,0,now(),now()+interval '5 minutes','approved',clock_timestamp() from seat;\ninsert into public.life_grants(user_id,id,client_id,request_id,scope,generation,issued_at,expires_at)\n  select owner_id,grant_id,client_id,request_id,'life.browser',0,now(),now()+interval '15 minutes' from seat;\ninsert into lemma_life.browser_attachment_versions(user_id,session_id,version)\n  select owner_id,session_id,1 from seat;\ninsert into lemma_life.browser_bindings(user_id,session_id,client_id,scope,grant_id,attachment_version)\n  select owner_id,session_id,client_id,'life.browser',grant_id,1 from seat;\n\n");
  // Model the completed attach that gives this exact OAuth session ordinary
  // browser authority, including Live views and media. A bare binding alone
  // cannot prove those positive controls exercise their normal queue path.
  await rows(`insert into public.life_grant_uses(user_id,request_key,client_id,grant_id,scope,decision)
    select owner_id,attach_request,client_id,grant_id,'life.browser','served' from seat`);
  await rows(`insert into lemma_life.mcp_call_details(user_id,request_key,tool,operation,outcome,session_id)
    select owner_id,attach_request,'browser_read','attach','done',session_id from seat`);
  await rows(`insert into lemma_life.browser_calls(user_id,request_key,command_id,session_id,client_id,
      calling_session,scope,grant_id,attachment_version,tool,operation,released_at)
    select owner_id,attach_request,gen_random_uuid(),session_id,client_id,$1,
      'life.browser',grant_id,1,'browser_read','attach',clock_timestamp() from seat`,sid);
  const [{attached}]=await rows(`select (lemma_life.cobrowse_attached_binding(
    owner_id,client_id,$1,$2,session_id)).session_id = session_id attached from seat`,client,sid);
  assert.equal(attached,true);
  await pg.exec(`create function pg_temp.block_fixture_queue() returns trigger language plpgsql as $block$
      begin raise exception 'test guard stopped enqueue' using errcode='ZX101'; end $block$;
      create trigger block_fixture_queue before insert on public.life_device_commands
      for each row execute function pg_temp.block_fixture_queue();`);
  const {ok:life}= (await rows("select lemma_life.grant_allows(owner_id,client_id,grant_id,'life.browser',$1,$2) ok from seat",client,sid))[0];
  assert.equal(life,true);
  const taskFields={task_ref:task,generation:1};
  const opening={source_kind:'standalone',opener_ref:null,opener_version:null};
  const routes=[
    {name:'legacy snapshot',tool:'browser_read',args:{op:'snapshot'},task:true},
    {name:'v3 snapshot',tool:'browser_read',args:{op:'snapshot',scope:'page',from:0},task:true},
    {name:'screenshot',tool:'browser_read',args:{op:'screenshot'},task:true},
    {name:'v3 ACT',tool:'browser_act',args:{steps:[{wait:100}]},task:true},
    {name:'next',tool:'browser_read',args:{op:'next',waitSec:1}},
    {name:'media_info',tool:'browser_read',args:{op:'media_info',tab:'t1'}},
    {name:'view-only ACT',tool:'browser_act',args:{steps:[{kind:'say',text:'The annual plan costs less over two years.'}]}},
  ];
  const open={name:'standalone opening',tool:'browser_act',args:{steps:[{tab_open:'https://example.org/'}],opening},task:true};
  const taskRoutes=[...routes.filter(route=>route.task),open];
  const observations=[];
  // Call the actual relay with a service-role SQL port. Abort at every queue
  // boundary, including positive controls. No page, phone or network is used.
  async function checkRoute(state,route,context,expected) {
    let queued=false;
    const calls=[],unexpected=[];
    const guardedDb={async rpc(name,args) {
      assert.match(name,/^[a-z_][a-z_0-9]*$/);
      const entries=Object.entries(args);
      entries.forEach(([key])=>assert.match(key,/^[a-z_][a-z_0-9]*$/));
      calls.push(name);
      try {
        const result=await pg.transaction(async tx=>{
          await tx.exec('set local role service_role');
          return tx.query('select public.'+name+'('+entries.map(([key],i)=>key+' => $'+(i+1)).join(',')+') as data',entries.map(([,value])=>value));
        });
        return result.rows[0];
      } catch(error) {
        if(error.code==='ZX101') queued=true;
        else if(error.code!=='42501') unexpected.push({code:error.code,message:error.message});
        return {data:{code:'denied'}};
      }
    }};
    await relayBrowser(guardedDb,fixtureCaller,crypto.randomUUID(),route.tool,
      {session:browser,...route.args,...context},signal);
    assert.deepEqual(unexpected,[],state+' / '+route.name);
    assert.ok(calls.length,state+' / '+route.name+' must reach real SQL admission');
    assert.deepEqual(await rows('select id from public.life_device_commands'),[]);
    const observed={state,route:route.name,expected,queued};
    observations.push(observed);
    t.diagnostic(JSON.stringify(observed));
  }
  const live=async()=> (await rows("select lemma_life.drive_live_session(t) linked,lemma_life.drive_site_scope_live(t,m.id,$1,$2) allowed,lemma_life.grant_allows(s.owner_id,s.client_id,s.grant_id,'life.browser',$3,$4) ordinary from seat s, lemma_life.drive_tasks t join lemma_life.drive_task_participants m on m.task_id=t.id where m.ref=$5",browser,snapshot.site,client,sid,actor))[0];
  assert.deepEqual(await live(),{linked:true,allowed:false,ordinary:true});
  for(const route of taskRoutes) await checkRoute('linked without site grant, explicit task',route,taskFields,false);
  for(const route of routes) await checkRoute('linked without site grant, omitted task',route,{},false);
  assert.equal((await grant(site)).accepted,true);
  assert.deepEqual(await live(),{linked:true,allowed:true,ordinary:true});
  for(const route of taskRoutes) await checkRoute('signed current task grant',route,taskFields,true);
  for(const route of routes) await checkRoute('linked with grant still requires task context',route,{},false);
  for(const route of taskRoutes) await checkRoute('linked stale task generation',route,{...taskFields,generation:2},false);
  // Change only the synthetic membership/flag while retaining the valid Life
  // attachment. Its ordinary authority must not bypass the task's refusal.
  await rows("update lemma_life.drive_task_participants set principal='former_main' where task_id=$1 and ref=$2",id,actor);
  await checkRoute('linked non-member, explicit task',routes[1],taskFields,false);
  await checkRoute('linked non-member, omitted task',routes[1],{},false);
  await rows('update lemma_life.drive_task_participants set principal=$3 where task_id=$1 and ref=$2',id,actor,client);
  await rows("update lemma_life.drive_task_participants set state='revoked' where task_id=$1 and ref=$2",id,actor);
  await checkRoute('linked revoked participant, explicit task',routes[1],taskFields,false);
  await checkRoute('linked revoked participant, omitted task',routes[1],{},false);
  await rows("update lemma_life.drive_task_participants set state='active' where task_id=$1 and ref=$2",id,actor);
  await rows("update public.settings set flags='{}'::jsonb where user_id=$1",owner);
  await checkRoute('linked flag withdrawn, explicit task',routes[1],taskFields,false);
  await checkRoute('linked flag withdrawn, omitted task',routes[1],{},false);
  await rows('update public.settings set flags=$2 where user_id=$1',owner,{driveTasks:true});
  await rows("update lemma_life.drive_task_grants set revoked=clock_timestamp() where task_id=$1 and resource='site'",id);
  assert.deepEqual(await live(),{linked:true,allowed:false,ordinary:true});
  for(const route of taskRoutes) await checkRoute('linked revoked site grant, explicit task',route,taskFields,false);
  for(const route of routes) await checkRoute('linked revoked site grant, omitted task',route,{},false);
  const ended=await phone('session_end',{generation:1,browser_session_ref:browser});
  assert.equal(ended.state,'paused');
  assert.deepEqual(await live(),{linked:false,allowed:false,ordinary:true});
  for(const route of [...routes,open]) await checkRoute('unlinked compatibility',route,{},true);
  await rows("update public.settings set flags='{}'::jsonb where user_id=$1",owner);
  for(const route of routes) await checkRoute('unlinked default-off compatibility',route,{},true);
  assert.equal(observations.length,62);
  assert.equal(observations.filter(item=>item.expected).length,20);
  assert.deepEqual(observations.filter(item=>item.queued!==item.expected),[]);
});
