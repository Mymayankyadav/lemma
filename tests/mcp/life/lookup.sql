begin;
create temp table lookup_test as select *,null::uuid as approval,null::uuid as task,gen_random_uuid() as revoked_session,
  '99000000-0000-4000-8000-000000000001'::uuid as phone from life_test.security_chat;
grant select,update on lookup_test to service_role,authenticated;
set local role authenticated;
select life_test.claim('security-fixture');
select life_test.ok(public.life_lookup_source_register(phone,'sample-shop','search','sample-search','Sample shop'),
  'the first-party enrolled phone registers source metadata') from lookup_test;
select life_test.claim('security-fixture',true);
select life_test.denies($sql$select public.life_lookup_source_register(phone,'oauth-write','search','invalid','Invalid')
  from lookup_test$sql$);
reset role;
with approved as (
  insert into public.life_access_requests(user_id,client_id,scope,requested_seconds,generation,created_at,deadline_at,decision,decided_at)
    select owner,(chat->>'client')::uuid,'life.lookup',900,0,now(),now()+interval '10 minutes','approved',clock_timestamp() from lookup_test
  returning user_id,id,client_id,scope
)
insert into public.life_grants(user_id,request_id,client_id,scope,generation,issued_at,expires_at)
  select user_id,id,client_id,scope,0,now(),now()+interval '15 minutes' from approved;

create function pg_temp.lookup_begin(source text,op text default 'search')
returns jsonb language sql as $$
  select public.life_lookup_begin(owner,(chat->>'oauth')::uuid,(chat->>'session')::uuid,
    extract(epoch from now()+interval '2 minutes')::bigint,gen_random_uuid(),source,op,'[]')
  from lookup_test
$$;
create function pg_temp.lookup_read()
returns jsonb language sql as $$
  select public.life_lookup_release(owner,(chat->>'oauth')::uuid,(chat->>'session')::uuid,
    extract(epoch from now()+interval '2 minutes')::bigint,gen_random_uuid(),task,
    public.life_lookup_poll(owner,(chat->>'oauth')::uuid,(chat->>'session')::uuid,
      extract(epoch from now()+interval '2 minutes')::bigint,task)->'result',true)
  from lookup_test
$$;
create function pg_temp.lookup_command()
returns jsonb language sql as $$
  select public.life_phone_result_authority(f.owner,o.session_id,f.task)->'command'
    from lookup_test f join life_test.owners o on o.id = f.owner
$$;
create function pg_temp.lookup_result(result jsonb,p_signature bytea default decode('3006020101020102','hex'),
  version_delta bigint default 0)
returns boolean language sql as $$
  select public.life_record_phone_result(f.owner,o.session_id,f.task,k.key_id,date_trunc('second',c.claimed_at),
    result->>'outcome',result,c.version+version_delta,sha256(convert_to(result::text,'UTF8')),p_signature)
    from lookup_test f join life_test.owners o on o.id = f.owner
    join public.life_device_keys k on (k.user_id,k.app_device_id,k.purpose) = (f.owner,f.phone,'device')
    join public.life_device_commands c on (c.user_id,c.id) = (f.owner,f.task)
$$;

set local role service_role;
select life_test.ok(public.life_mcp_status(owner,(chat->>'oauth')::uuid,(chat->>'session')::uuid,
  extract(epoch from now()+interval '2 minutes')::bigint,gen_random_uuid())#>>'{value,sources,0,source}' = 'sample-shop',
  'access status lists the available recipes') from lookup_test;
select life_test.ok(pg_temp.lookup_begin('unknown')#>>'{details,reason}' = 'unknown_recipe','unknown recipe refused');
update lookup_test set approval = (public.life_mcp_request_access(owner,(chat->>'oauth')::uuid,(chat->>'session')::uuid,
  extract(epoch from now()+interval '2 minutes')::bigint,gen_random_uuid(),
  '{"op":"request","kind":"lookup","sources":["sample-shop"],"minutes":15,"purpose":"Lookup test"}')#>>'{value,requestId}')::uuid;
select life_test.ok(public.life_push_request(owner,approval)->>'kind' = 'access_request','lookup requests send the approval kind')
  from lookup_test;
set local role authenticated;
select life_test.claim('security-fixture');
select life_test.ok(public.life_phone_pending_access(phone) @> jsonb_build_array(jsonb_build_object('id',approval,
  'kind','lookup','purpose','Lookup test','sources',jsonb_build_array('sample-shop'),'minutes',15)),
  'the phone sees the exactly requested sources and duration') from lookup_test;
select life_test.denies($sql$select public.life_phone_decide_access(owner,phone,approval,true,null)
  from lookup_test$sql$);
select life_test.claim('security-fixture',true);
select life_test.denies($sql$select public.life_phone_decide_access(owner,phone,approval,true,null)
  from lookup_test$sql$);
set local role service_role;
select life_test.ok(pg_temp.lookup_begin('sample-shop')->>'code' = 'waiting_for_owner','standing consent does not open a lookup window');
reset role;
update public.life_access_requests set created_at = now()-interval '11 minutes',deadline_at = now()-interval '1 minute'
  where id = (select approval from lookup_test);
set local role service_role;
select life_test.ok(pg_temp.lookup_begin('sample-shop')->>'code' = 'expired','an approval timeout does not queue work');
select life_test.ok(not public.life_phone_decide_access(owner,phone,approval,true,null),'the fake phone cannot approve an expired request') from lookup_test;
update lookup_test set approval = (public.life_mcp_request_access(owner,(chat->>'oauth')::uuid,(chat->>'session')::uuid,
  extract(epoch from now()+interval '2 minutes')::bigint,gen_random_uuid(),
  '{"op":"request","kind":"lookup","sources":["sample-shop"],"purpose":"Lookup test"}')#>>'{value,requestId}')::uuid;
select life_test.ok(public.life_phone_decide_access(owner,phone,approval,true,null),'the authenticated phone approves the new window') from lookup_test;
reset role;
select life_test.ok((select expires_at-issued_at from public.life_grants where request_id = approval) = interval '30 minutes',
  'the default approval opens a 30-minute Lookup window') from lookup_test;
select life_test.ok(lemma_life.scope_max('life.lookup') = interval '60 minutes' and
  lemma_life.scope_max('life.browser') = interval '15 minutes' and lemma_life.scope_max('life.watch') = interval '15 minutes',
  'Lookup has the larger bound and the supervised scopes keep their limits');
set local role service_role;
update lookup_test set task = (pg_temp.lookup_begin('sample-shop')->>'taskId')::uuid;
select life_test.ok(pg_temp.lookup_read()#>>'{value,handle}' = task::text,'task handle is available while the phone works') from lookup_test;
select life_test.ok(pg_temp.lookup_command() is null,'an unclaimed command cannot upload a result');
select life_test.ok(not pg_temp.lookup_result('{"outcome":"pending","task_ref":"phone-task"}'),
  'pending updates require a claimed command');
set local role authenticated;
select life_test.claim('security-fixture');
select life_test.ok(public.life_phone_command(gen_random_uuid(),task,1) is null and public.life_phone_command(phone,task,2) is null,
  'the claim requires the original queued version and addressed device') from lookup_test;
select life_test.ok(public.life_phone_command(phone,task,1) @> jsonb_build_object(
    'kind','lookup','protocol_version',2,'device_id',phone,'session_id',task,'command_id',task,
    'args',jsonb_build_object('recipe_id','sample-search','inputs','[]'::jsonb)),
  'the enrolled device claims the v2 command with its session and scalar recipe inputs') from lookup_test;
select life_test.ok(public.life_phone_command(phone,task,1) is null,'a command cannot be claimed twice') from lookup_test;
set local role service_role;
select life_test.ok(pg_temp.lookup_command() is not null,'claim opens the signed result submission');
select life_test.ok(not pg_temp.lookup_result('{"outcome":"pending","task_ref":"phone-task"}',version_delta => -1),
  'pending updates require the live claim version');
select life_test.ok(pg_temp.lookup_result('{"outcome":"pending","task_ref":"phone-task"}'),
  'the phone can acknowledge progress with a signed pending result');
select life_test.ok(pg_temp.lookup_read() @> jsonb_build_object('value',jsonb_build_object('handle',task,
    'status','pending','task',jsonb_build_object('status','working'))) and not exists (
  select 1 from public.life_device_results r where (r.user_id,r.command_id) = (owner,task)),
  'a pending update keeps the same working task and does not release a result') from lookup_test;
select life_test.ok(pg_temp.lookup_result('{"outcome":"done","summary":"Example shop content"}'),
  'the verified phone result goes through the shared device result transaction');
select life_test.ok(pg_temp.lookup_result('{"outcome":"done","summary":"Example shop content"}')
  and not pg_temp.lookup_result('{"outcome":"done","summary":"Example shop content"}',decode('3006020102020102','hex')),
  'only a retry with identical signed evidence succeeds');
select life_test.ok(not pg_temp.lookup_result('{"outcome":"pending","task_ref":"phone-task"}'),
  'a pending update cannot reopen a completed command');
select life_test.ok(pg_temp.lookup_read()#>>'{value,wire,summary}' = 'Example shop content','transaction releases the verified result');
reset role;
insert into auth.sessions(id,user_id,oauth_client_id,created_at)
  select revoked_session,owner,(chat->>'oauth')::uuid,now()-interval '3 minutes' from lookup_test;
insert into lemma_life.connection_revocations(user_id,client_id,revoked_at,reconnected_at)
  select owner,(chat->>'client')::uuid,now()-interval '2 minutes',now()-interval '1 minute' from lookup_test;
insert into lemma_life.mcp_reconnected_sessions(user_id,client_id,auth_session_id,revoked_at)
  select f.owner,v.client_id,(f.chat->>'session')::uuid,v.revoked_at from lookup_test f
  join lemma_life.connection_revocations v on v.user_id = f.owner;
set local role service_role;
select life_test.ok(public.life_lookup_poll(owner,(chat->>'oauth')::uuid,revoked_session,
  extract(epoch from now()+interval '2 minutes')::bigint,task)->>'state' = 'closed',
  'a revoked OAuth session cannot poll a result from the renewed client grant') from lookup_test;
update lookup_test set task = (pg_temp.lookup_begin('sample-shop')->>'taskId')::uuid;
set local role authenticated;
select life_test.claim('security-fixture');
select life_test.ok(public.life_phone_command(phone,task,1) is not null,'the fake phone claims a second lookup') from lookup_test;
set local role service_role;
select life_test.ok(pg_temp.lookup_result('{"outcome":"refused","code":"denied"}'),'the phone can refuse a lookup');
select life_test.ok(pg_temp.lookup_read()#>>'{details,task,status}' = 'completed','a refused Lookup retains terminal task metadata');
update lookup_test set task = (pg_temp.lookup_begin('sample-shop')->>'taskId')::uuid;
select life_test.ok(public.life_lookup_release(owner,(chat->>'oauth')::uuid,(chat->>'session')::uuid,
  extract(epoch from now()-interval '1 second')::bigint,gen_random_uuid(),task,null,true)->>'code' = 'expired',
  'an expiring caller cannot retrieve the queued lookup') from lookup_test;
select life_test.ok(pg_temp.lookup_command() is null,'authorization expiry cancels the queued lookup');
update lookup_test set task = (pg_temp.lookup_begin('sample-shop')->>'taskId')::uuid;
select life_test.ok(public.life_lookup_release(owner,(chat->>'oauth')::uuid,(chat->>'session')::uuid,
  extract(epoch from now()+interval '2 minutes')::bigint,task,task,null,true)#>>'{value,status}' = 'pending',
  'a pending release commits the audit before returning the handle') from lookup_test;
select life_test.ok(public.life_lookup_cancel(owner,(chat->>'oauth')::uuid,(chat->>'session')::uuid,
  extract(epoch from now()+interval '2 minutes')::bigint,task,task) ? 'value',
  'cleanup with the same key remains successful after a lost release response') from lookup_test;
select life_test.ok(pg_temp.lookup_command() is null,'the lost-response task is cancelled');
select life_test.ok(pg_temp.lookup_begin('sample-shop') ? 'taskId','the window accepts another reserved call') from generate_series(1,8);
select life_test.ok(pg_temp.lookup_begin('sample-shop')->>'code' = 'budget_exceeded','the window budget is enforced atomically');
reset role;
update public.life_grants g set expires_at = clock_timestamp() from lookup_test f
  where (g.user_id,g.request_id) = (f.owner,f.approval);
set local role service_role;
select pg_temp.lookup_begin('sample-shop') as renewed_request \gset
select life_test.ok(:'renewed_request'::jsonb @> '{"code":"waiting_for_owner","details":{"notify":true}}' and
  (:'renewed_request'::jsonb#>>'{details,requestId}')::uuid <> approval,
  'an expired approved window requests fresh consent and wakes the phone') from lookup_test;
reset role;
create temp table watch_fixture as select *,null::uuid as watch_request,gen_random_uuid() as browser,gen_random_uuid() as call_key from lookup_test;
grant select,update on watch_fixture to service_role,authenticated;
insert into public.life_browser_sessions(user_id,id,device_id,generation,mode,task,state,expires_at)
  select owner,browser,phone,0,'watch','Watch the sample','active',clock_timestamp()+interval '5 minutes' from watch_fixture;
with consent as (
  insert into public.life_access_requests(user_id,client_id,scope,requested_seconds,generation,created_at,deadline_at,decision,decided_at)
    select owner,(chat->>'client')::uuid,'life.watch',900,0,now(),now()+interval '10 minutes','approved',clock_timestamp() from watch_fixture
  returning user_id,id,client_id,scope
)
insert into public.life_grants(user_id,request_id,client_id,scope,generation,issued_at,expires_at)
  select user_id,id,client_id,scope,0,now(),now()+interval '15 minutes' from consent;
set local role service_role;
update watch_fixture set watch_request = (public.life_mcp_request_access(owner,(chat->>'oauth')::uuid,(chat->>'session')::uuid,
  extract(epoch from now()+interval '2 minutes')::bigint,gen_random_uuid(),
  '{"op":"request","kind":"watch","task":"Read the open page"}')#>>'{value,requestId}')::uuid;
select life_test.ok(public.life_phone_decide_access(owner,phone,watch_request,true,browser),'phone approves a Watch-only session')
  from watch_fixture;
reset role;
update public.life_grants g set expires_at = clock_timestamp()+interval '8 seconds'
  from watch_fixture f where (g.user_id,g.request_id) = (f.owner,f.watch_request);
set local role service_role;
select life_test.ok(public.life_browser_begin(owner,(chat->>'oauth')::uuid,(chat->>'session')::uuid,
  extract(epoch from now()+interval '2 minutes')::bigint,call_key,'browser_read','next',browser,'{}',20000) ? 'command',
  'approved Watch authorization does not require browser Drive consent') from watch_fixture;
set local role authenticated;
select life_test.claim('security-fixture');
select life_test.ok(public.life_security_connection(owner,(chat->>'client')::uuid,'suspend'),'owner suspends the connection') from watch_fixture;
reset role;
select life_test.ok((select c.expires_at <= g.expires_at from public.life_device_commands c
  join lemma_life.browser_calls b on (b.user_id,b.command_id) = (c.user_id,c.id)
  join public.life_grants g on (g.user_id,g.id) = (b.user_id,b.grant_id)
  where (b.user_id,b.request_key,b.scope) = (f.owner,f.call_key,'life.watch')),
  'a command cannot outlive the exact session grant') from watch_fixture f;
select life_test.ok((select count(*) > 0 from lemma_life.mcp_call_details a
  where a.user_id=f.owner and a.tool='lookup' and a.outcome='expired'),
  'the expiring OAuth caller has an audit receipt') from watch_fixture f;
select life_test.ok((select c.status = 'cancelled' and c.cancelled_at is not null from public.life_device_commands c
  join lemma_life.browser_calls b on (b.user_id,b.command_id) = (c.user_id,c.id)
  where (b.user_id,b.request_key,b.scope) = (f.owner,f.call_key,'life.watch')),
  'suspension cancels pending work issued under the Watch grant') from watch_fixture f;
rollback;
\echo OS-L21 recipe list, approval timeout, durable tasks and budgets passed
