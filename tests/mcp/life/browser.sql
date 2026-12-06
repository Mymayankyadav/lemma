-- Run in the disposable Life harness after the known security fixture.
begin;
create temp table relay_test as select *,gen_random_uuid() as call_key,gen_random_uuid() as stopped_key,
  gen_random_uuid() as stopped_act_snapshot_key,gen_random_uuid() as stopped_act_key,
  gen_random_uuid() as auto_attach_key,gen_random_uuid() as history_key,
  gen_random_uuid() as older_key,gen_random_uuid() as newer_key,
  gen_random_uuid() as snapshot_key,gen_random_uuid() as fresh_key,gen_random_uuid() as action_key,
  gen_random_uuid() as pause_snapshot_key,gen_random_uuid() as pause_action_key,
  gen_random_uuid() as approval_key,gen_random_uuid() as revoked_session,gen_random_uuid() as revoked_key,
  '99000000-0000-4000-8000-000000000001'::uuid as phone,'99000000-0000-4000-8000-000000000002'::uuid as browser
  from life_test.security_chat;
grant select on relay_test to service_role,authenticated;
update public.life_browser_sessions s set allow_history = true
  from relay_test f where (s.user_id,s.id) = (f.owner,f.browser);
with approved as (
  insert into public.life_access_requests(user_id,client_id,scope,requested_seconds,generation,created_at,deadline_at,decision,decided_at)
    select owner,(chat->>'client')::uuid,'life.browser',900,0,now(),now()+interval '10 minutes','approved',clock_timestamp() from relay_test
  returning user_id,id,client_id,scope
)
insert into public.life_grants(user_id,request_id,client_id,scope,generation,issued_at,expires_at)
  select user_id,id,client_id,scope,0,now(),now()+interval '15 minutes' from approved;

create function pg_temp.browser_begin(key uuid,op text,args jsonb)
returns jsonb language sql as $$
  select public.life_browser_begin(owner,(chat->>'oauth')::uuid,(chat->>'session')::uuid,
    extract(epoch from now()+interval '2 minutes')::bigint,key,
    case when op = 'act' then 'browser_act' else 'browser_read' end,op,case when op <> 'attach' then browser end,args,20000)
  from relay_test
$$;
create function pg_temp.browser_release(key uuid,observed_at timestamptz default null)
returns jsonb language sql as $$
  select public.life_browser_release(owner,(chat->>'oauth')::uuid,(chat->>'session')::uuid,
    extract(epoch from now()+interval '2 minutes')::bigint,key,
    coalesce(observed_at,(public.life_browser_poll(owner,key)#>>'{result,completed_at}')::timestamptz),true)
  from relay_test
$$;
create function pg_temp.complete_browser(key uuid,result jsonb,outcome text default 'done',already_claimed boolean default false)
returns boolean language plpgsql as $$
declare
  fixture record;
begin
  select f.owner,f.phone,b.command_id,o.session_id,d.key_id into strict fixture
    from relay_test f join lemma_life.browser_calls b on (b.user_id,b.request_key) = (f.owner,key)
    join life_test.owners o on o.id = f.owner
    join public.life_device_keys d on (d.user_id,d.app_device_id,d.purpose) = (f.owner,f.phone,'device');
  perform life_test.claim('security-fixture');
  if not already_claimed and public.life_phone_command(fixture.phone,fixture.command_id,1) is null then return false; end if;
  return public.life_record_phone_result(fixture.owner,fixture.session_id,fixture.command_id,fixture.key_id,
    date_trunc('second',clock_timestamp()),outcome,result,2,
    sha256(convert_to(result::text,'UTF8')),decode('3006020101020102','hex'));
end
$$;

savepoint browser_chat_start;
with approved as (
  insert into public.life_access_requests(user_id,client_id,scope,requested_seconds,generation,created_at,deadline_at,decision,decided_at)
    select owner,(chat->>'client')::uuid,'life.watch',900,0,now(),now()+interval '10 minutes','approved',clock_timestamp() from relay_test
  returning user_id,id,client_id,scope
)
insert into public.life_grants(user_id,request_id,client_id,scope,generation,issued_at,expires_at)
  select user_id,id,client_id,scope,0,now(),now()+interval '15 minutes' from approved;

savepoint watch_approval_scope;
do $$
declare
  fixture relay_test;
  watch_session uuid;
  watch_request uuid;
  first_drive_key uuid := gen_random_uuid();
  first_drive jsonb;
  drive_request uuid;
begin
  select * into strict fixture from relay_test;
  perform life_test.ok((select count(distinct scope) = 2 from public.life_grants
    where (user_id,client_id) = (fixture.owner,(fixture.chat->>'client')::uuid)
      and scope in ('life.watch','life.browser') and expires_at > clock_timestamp()),
    'the same OAuth client has standing Watch and Drive grants');
  watch_request := (public.life_mcp_request_access(fixture.owner,(fixture.chat->>'oauth')::uuid,(fixture.chat->>'session')::uuid,
    extract(epoch from now()+interval '2 minutes')::bigint,gen_random_uuid(),
    '{"op":"request","kind":"watch","task":"Watch before Drive"}')#>>'{value,requestId}')::uuid;
  insert into public.life_browser_sessions(user_id,device_id,generation,mode,task,expires_at)
    values (fixture.owner,fixture.phone,0,'watch','Watch before Drive',clock_timestamp()+interval '5 minutes')
    returning id into watch_session;
  perform life_test.ok(public.life_phone_decide_access(fixture.owner,fixture.phone,watch_request,true,watch_session),
    'the fake phone approves and starts Watch');
  perform life_test.ok(exists (select 1 from lemma_life.browser_bindings b
    where (b.user_id,b.session_id,b.client_id,b.scope) =
      (fixture.owner,watch_session,(fixture.chat->>'client')::uuid,'life.watch')),
    'the Watch approval binds the client for Watch');
  perform life_test.ok(public.life_register_browser_attach(fixture.owner,fixture.phone,fixture.browser,'LMA-138','first-drive',false),
    'the same phone shares the client’s first Drive code');
  first_drive := pg_temp.browser_begin(first_drive_key,'attach','{"attach_ref":"LMA-138"}');
  perform life_test.ok(first_drive->>'code' = 'waiting_for_owner' and first_drive->>'requestId' is not null
    and not (first_drive ? 'command'), 'Watch approval leaves the first Drive attachment waiting for approval');
  drive_request := (first_drive->>'requestId')::uuid;
  perform life_test.ok(exists (
    select 1 from public.life_access_requests r join lemma_life.mcp_access_details a
      on (a.user_id,a.request_id) = (r.user_id,r.id)
    where (r.user_id,r.id,r.scope,r.decision,a.kind,a.attach_session_id) =
      (fixture.owner,drive_request,'life.browser','pending','drive',fixture.browser)
  ) and not exists (select 1 from public.life_device_commands c
    where (c.user_id,c.correlation_id) = (fixture.owner,first_drive_key::text)
  ) and not exists (select 1 from lemma_life.browser_calls b
    where (b.user_id,b.request_key) = (fixture.owner,first_drive_key)),
    'the first Drive attach creates an approval and queues no phone work');
  perform life_test.ok(public.life_phone_decide_access(fixture.owner,fixture.phone,drive_request,true,fixture.browser),
    'the fake phone separately approves the Drive attachment');
  perform life_test.ok(pg_temp.browser_begin(gen_random_uuid(),'attach','{"attach_ref":"LMA-138"}')
    #>>'{command,args,attach_ref}' = 'first-drive','the approved Drive attachment can now queue');
end
$$;
rollback to savepoint watch_approval_scope;
release savepoint watch_approval_scope;

do $$
declare
  fixture relay_test;
  other_client jsonb;
  mode_name text;
  browser_id uuid;
  approval_id uuid;
  event_key uuid;
  oauth_client uuid;
  oauth_session uuid;
  oauth_expiry bigint := extract(epoch from now()+interval '2 minutes')::bigint;
  response jsonb;
begin
  select * into strict fixture from relay_test;
  oauth_client := (fixture.chat->>'oauth')::uuid;
  oauth_session := (fixture.chat->>'session')::uuid;
  other_client := life_test.search_grant(fixture.owner);
  foreach mode_name in array array['drive','watch'] loop
    approval_id := (public.life_mcp_request_access(fixture.owner,oauth_client,oauth_session,oauth_expiry,gen_random_uuid(),
      jsonb_build_object('op','request','kind',mode_name,'task','Chat-start browser'))#>>'{value,requestId}')::uuid;
    insert into public.life_browser_sessions(user_id,device_id,generation,mode,task,expires_at)
      values (fixture.owner,fixture.phone,0,mode_name,'Chat-start browser',clock_timestamp()+interval '5 minutes')
      returning id into browser_id;
    if mode_name = 'watch' then
      update public.life_browser_sessions set state = 'active' where (user_id,id) = (fixture.owner,browser_id);
      insert into public.life_browser_events(user_id,session_id,kind,payload)
        values (fixture.owner,browser_id,'started','{"private":"persisted native event data"}');
    end if;
    perform life_test.ok(public.life_phone_decide_access(fixture.owner,fixture.phone,approval_id,true,browser_id),
      'the fake phone approves the chat-start session');
    perform life_test.ok(public.life_mcp_status(fixture.owner,oauth_client,oauth_session,oauth_expiry,gen_random_uuid())
      #>'{value,sessions}' @> jsonb_build_array(jsonb_build_object('id',browser_id,'mode',mode_name)),
      'status exposes the approved session to the request client');
    perform life_test.ok(public.life_browser_begin(fixture.owner,(other_client->>'oauth')::uuid,(other_client->>'session')::uuid,
      oauth_expiry,gen_random_uuid(),'browser_read','next',browser_id,'{}',25000)->>'code' = 'denied',
      'another client cannot fetch or consume the started event');
    event_key := gen_random_uuid();
    response := public.life_browser_begin(fixture.owner,oauth_client,oauth_session,oauth_expiry,event_key,
      'browser_read','next',browser_id,'{}',25000);
    perform life_test.ok(response = jsonb_build_object('value',jsonb_build_object('status','done',
      'session',jsonb_build_object('id',browser_id,'state','active'),'events','[{"seq":1,"kind":"started"}]'::jsonb)),
      'next releases the trusted started event without exposing the stored payload');
    perform life_test.ok(exists (
      select 1 from public.life_grant_uses u join lemma_life.mcp_call_details d using (user_id,request_key)
      join public.life_grants g on (g.user_id,g.id) = (u.user_id,u.grant_id)
      where (u.user_id,u.request_key,u.client_id,g.request_id) = (fixture.owner,event_key,(fixture.chat->>'client')::uuid,approval_id)
        and (d.tool,d.operation,d.outcome,d.session_id) = ('browser_read','next','done',browser_id)
    ) and not exists (select 1 from lemma_life.browser_calls b where (b.user_id,b.request_key) = (fixture.owner,event_key)),
      'the started event is audited against the approved grant without queueing phone work');
    perform life_test.ok(public.life_browser_begin(fixture.owner,oauth_client,oauth_session,oauth_expiry,gen_random_uuid(),
      'browser_read','next',browser_id,'{}',25000) @> '{"command":{"kind":"next","protocol_version":1}}',
      'a subsequent next consumes the cursor and queues the ordinary v1 read');
  end loop;
end
$$;
rollback to savepoint browser_chat_start;
release savepoint browser_chat_start;

savepoint attach_replacement;
set local role service_role;
select life_test.ok(public.life_register_browser_attach(owner,phone,browser,'LMA-132','approval-old',false),
  'the phone shares an initial code') from relay_test;
select pg_temp.browser_begin(gen_random_uuid(),'attach','{"attach_ref":"LMA-132"}')#>>'{requestId}' as old_approval \gset
savepoint replace_denied_code;
select life_test.ok(public.life_phone_decide_access(owner,phone,:'old_approval',false,browser),
  'the phone denies the unfamiliar client’s first code') from relay_test;
select life_test.ok(public.life_register_browser_attach(owner,phone,browser,'LMA-140','reissued-unfamiliar',false),
  'the phone issues a new version for the unfamiliar client') from relay_test;
select pg_temp.browser_begin(gen_random_uuid(),'attach','{"attach_ref":"LMA-140"}') as reissued_unfamiliar \gset
select life_test.ok(:'reissued_unfamiliar'::jsonb->>'code' = 'waiting_for_owner'
  and :'reissued_unfamiliar'::jsonb->>'requestId' <> :'old_approval',
  'a new code version for an unfamiliar client can request fresh approval');
rollback to savepoint replace_denied_code;
release savepoint replace_denied_code;
select life_test.ok(public.life_register_browser_attach(owner,phone,browser,'LMA-133','approval-new',false),
  'the phone replaces the code') from relay_test;
select pg_temp.browser_begin(gen_random_uuid(),'attach','{"attach_ref":"LMA-133"}')#>>'{requestId}' as new_approval \gset
select life_test.ok(:'old_approval' <> :'new_approval', 'a replacement code has its own approval');
select life_test.ok(not public.life_phone_decide_access(owner,phone,:'old_approval',true,browser)
  and public.life_phone_decide_access(owner,phone,:'new_approval',true,browser),
  'only the current attachment version can be approved') from relay_test;
rollback to savepoint attach_replacement;
release savepoint attach_replacement;

set local role service_role;
select life_test.ok(public.life_register_browser_attach(owner,phone,browser,'LMA-456','attach-expired',false),'register expiry test code') from relay_test;
reset role;
update lemma_life.browser_attach_codes set expires_at = clock_timestamp()-interval '1 second' where attach_ref = 'attach-expired';
set local role service_role;
select life_test.ok(pg_temp.browser_begin(gen_random_uuid(),'attach','{"attach_ref":"LMA-456"}')->>'code' = 'expired','expired code refuses attach');
select life_test.ok(public.life_register_browser_attach(owner,phone,browser,'LMA-123','attach-fixture',true),
  'phone registers an attach code') from relay_test;
select pg_temp.browser_begin(auto_attach_key,'attach','{"attach_ref":"LMA-123"}') as initial_attach from relay_test \gset
select life_test.ok(:'initial_attach'::jsonb->>'code' = 'waiting_for_owner',
  'an unfamiliar client cannot use an unbound attach code');
select public.life_mcp_request_access(owner,(chat->>'oauth')::uuid,(chat->>'session')::uuid,
  extract(epoch from now()+interval '2 minutes')::bigint,approval_key,
  '{"op":"request","kind":"drive","task":"Read the sample"}')#>>'{value,requestId}' as drive_request
  from relay_test \gset
select :'initial_attach'::jsonb->>'requestId' as attach_request \gset
select life_test.ok(:'attach_request' <> :'drive_request',
  'a code-based attach and an explicit chat start keep distinct approvals');
reset role;
insert into public.app_devices(user_id,device_key,platform,label)
  select owner,'other-browser-push-fixture','android','Second browser phone' from relay_test
  returning id as other_browser_phone \gset
set local role authenticated;
select life_test.claim('security-fixture');
select public.life_register_device_key(:'other_browser_phone','device',:'replacement_public_key');
reset role;
insert into public.device_push_tokens(user_id,device_key,token)
  select a.user_id,a.device_key,case when a.id = f.phone then 'browser-session-fixture-token' else 'browser-other-fixture-token' end
  from relay_test f join public.app_devices a on a.user_id = f.owner and a.id in (f.phone,:'other_browser_phone'::uuid);
insert into public.life_browser_sessions(user_id,device_id,generation,mode,task,expires_at,state,allow_history)
  select owner,phone,0,'drive','Read the sample',clock_timestamp()+interval '5 minutes','active',true from relay_test
  returning id as active_browser \gset
set local role service_role;
select life_test.ok(public.life_register_browser_attach(owner,phone,:'active_browser','LMA-131','active-attach',false),
  'the active unbound browser shares a code with history disabled') from relay_test;
select pg_temp.browser_begin(gen_random_uuid(),'attach','{"attach_ref":"LMA-131"}')#>>'{requestId}' as active_request \gset
select life_test.ok(:'active_request' <> :'drive_request' and :'active_request' <> :'attach_request',
  'two same-task attach sessions keep distinct approvals');
select life_test.ok((notice->'tokens') @> '[{"token":"browser-session-fixture-token"}]'
  and jsonb_array_length(notice->'tokens') = 1,
  'each attach notice reaches only the enrolled session phone')
  from relay_test cross join (values (:'attach_request'::uuid),(:'active_request'::uuid)) requests(id)
  cross join lateral public.life_push_request(owner,requests.id) as n(notice);
select life_test.ok(not (public.life_push_request(owner,:'drive_request') ? 'tokens'),
  'an explicit start continues to use owner notification recipients') from relay_test;
set local role authenticated;
select life_test.claim('security-fixture');
select life_test.ok(requests @> jsonb_build_array(
    jsonb_build_object('id',:'drive_request','flow','chat_start','task','Read the sample'),
    jsonb_build_object('id',:'attach_request','flow','attach','attachSessionId',browser,'task','Read the sample'),
    jsonb_build_object('id',:'active_request','flow','attach','attachSessionId',:'active_browser','task','Read the sample'))
  and not exists (select 1 from jsonb_array_elements(requests) p where p ?| array['attachCode','attachRef','attach_ref']
    or (p->>'id' = :'drive_request' and p ? 'attachSessionId')),
  'same-task approvals identify the exact attachment flow and exclude attach codes')
  from relay_test cross join lateral public.life_phone_pending_access(phone) as pending(requests);
select life_test.ok(not exists (select 1 from jsonb_array_elements(public.life_phone_pending_access(:'other_browser_phone')) p
    where p->>'id' in (:'attach_request',:'active_request')),
  'another phone cannot see the exact attach sessions');
set local role service_role;
select life_test.ok(pg_temp.browser_begin(gen_random_uuid(),'attach','{"attach_ref":"LMA-131"}')#>>'{requestId}' = :'active_request',
  'retrying the same current code reuses its approval');

savepoint denied_attach_code;
select life_test.ok(public.life_phone_decide_access(owner,phone,:'attach_request',false,browser),
  'the fake phone denies the first of the two same-task attachments') from relay_test;
select gen_random_uuid() as denied_attach_before_trust,gen_random_uuid() as denied_attach_after_trust,
  gen_random_uuid() as signed_other_attach \gset
reset role;
select (select count(*) from public.life_access_requests r where (r.user_id,r.client_id) = (f.owner,(f.chat->>'client')::uuid))
  as requests_before_denied_retries from relay_test f \gset
set local role service_role;
select life_test.ok(pg_temp.browser_begin(:'denied_attach_before_trust','attach','{"attach_ref":"LMA-123"}') = '{"code":"denied"}',
  'the denied code has no notification request ID on retry');
select life_test.ok(public.life_phone_decide_access(owner,phone,:'active_request',true,:'active_browser'),
  'the fake phone separately approves the second same-task code') from relay_test;
select life_test.ok(pg_temp.browser_begin(:'signed_other_attach','attach','{"attach_ref":"LMA-131"}') ? 'command',
  'the separately approved code queues an attach');
reset role;
select life_test.ok(pg_temp.complete_browser(:'signed_other_attach',jsonb_build_object('kind','session','session_id',:'active_browser')),
  'the fake phone signs the second same-task attachment');
set local role service_role;
select life_test.ok(pg_temp.browser_release(:'signed_other_attach')#>>'{value,session}' = :'active_browser',
  'the signed Drive attachment is released for the same chat and phone');
select life_test.ok(pg_temp.browser_begin(:'denied_attach_after_trust','attach','{"attach_ref":"LMA-123"}') = '{"code":"denied"}',
  'a signed Drive attachment to another session cannot reopen the denied code');
reset role;
select life_test.ok((select count(*) from public.life_access_requests r where (r.user_id,r.client_id) =
    (f.owner,(f.chat->>'client')::uuid)) = :'requests_before_denied_retries'::bigint
  and not exists (select 1 from lemma_life.browser_bindings b where (b.user_id,b.session_id) = (f.owner,f.browser))
  and exists (select 1 from public.life_browser_sessions s where (s.user_id,s.id) = (f.owner,f.browser) and s.client_id is null),
  'both denied retries leave the access request count and denied session binding unchanged') from relay_test f;
select life_test.ok((select count(*) from public.life_grant_uses u
    where (u.user_id,u.request_key) = (f.owner,retry.key)) = 1
  and exists (select 1 from public.life_grant_uses u join lemma_life.mcp_call_details d using (user_id,request_key)
    where (u.user_id,u.request_key,u.decision,d.tool,d.operation,d.outcome) =
      (f.owner,retry.key,'denied','browser_read','attach','denied'))
  and not exists (select 1 from public.life_device_commands c where (c.user_id,c.correlation_id) = (f.owner,retry.key::text))
  and not exists (select 1 from lemma_life.browser_calls b where (b.user_id,b.request_key) = (f.owner,retry.key)),
  'each denied retry records one denied attach receipt and creates no phone command')
  from relay_test f cross join (values (:'denied_attach_before_trust'::uuid),(:'denied_attach_after_trust'::uuid)) retry(key);
set local role service_role;
select life_test.ok(public.life_register_browser_attach(owner,phone,browser,'LMA-139','attach-reissued',false),
  'the owner can issue a new code version for the formerly denied session') from relay_test;
select life_test.ok(pg_temp.browser_begin(gen_random_uuid(),'attach','{"attach_ref":"LMA-139"}')#>>'{command,args,attach_ref}' = 'attach-reissued',
  'a newly issued version follows the normal path for a Drive-trusted client');
rollback to savepoint denied_attach_code;
release savepoint denied_attach_code;

select life_test.ok(public.life_phone_decide_access(owner,phone,:'active_request',true,:'active_browser'),
  'the phone approves the exact active browser attachment') from relay_test;
select life_test.ok(public.life_browser_begin(owner,(chat->>'oauth')::uuid,(chat->>'session')::uuid,
  extract(epoch from now()+interval '2 minutes')::bigint,gen_random_uuid(),'browser_read','history',:'active_browser','{}',20000)
    ->>'code' = 'denied','an active approval has no read authority before signed attach completion') from relay_test;
reset role;
select life_test.ok((select s.client_id is null from public.life_browser_sessions s where s.id = :'active_browser')
  and (select c.consumed_at is null from lemma_life.browser_attach_codes c where c.session_id = :'active_browser')
  and not exists (select 1 from lemma_life.browser_bindings b where b.session_id = :'active_browser'),
  'the active approval preserves the original code and defers client binding');
select gen_random_uuid() as active_call \gset
set local role service_role;
select life_test.ok(pg_temp.browser_begin(:'active_call','attach','{"attach_ref":"LMA-131"}') ? 'command',
  'the original active code queues after approval');
reset role;
select life_test.ok(pg_temp.complete_browser(:'active_call',jsonb_build_object('kind','session','session_id',:'active_browser')),
  'the phone signs the active browser attachment');
set local role service_role;
select life_test.ok(pg_temp.browser_release(:'active_call')#>>'{value,session}' = :'active_browser',
  'the active caller attaches after signed completion');
select life_test.ok(public.life_browser_begin(owner,(chat->>'oauth')::uuid,(chat->>'session')::uuid,
  extract(epoch from now()+interval '2 minutes')::bigint,gen_random_uuid(),'browser_read','history',:'active_browser','{}',20000)
    ->>'code' = 'denied','a history-disabled attach code stays restrictive after completion') from relay_test;
reset role;
select life_test.ok((select g.request_id = :'active_request' and not b.allow_history from lemma_life.browser_bindings b
  join public.life_grants g on (g.user_id,g.id) = (b.user_id,b.grant_id) where b.session_id = :'active_browser'),
  'the signed active attachment keeps its specific grant and code history setting');
set local role service_role;
select life_test.ok(pg_temp.browser_begin(gen_random_uuid(),'attach','{"attach_ref":"LMA-123"}')#>>'{requestId}' = :'attach_request',
  'approving one code does not bypass another session approval already pending');
reset role;
select life_test.ok((select count(*) from public.life_grant_uses a where a.request_key = f.auto_attach_key) = 1
  and exists (select 1 from lemma_life.mcp_call_details a where (a.user_id,a.request_key,a.tool,a.operation) =
    (f.owner,f.auto_attach_key,'browser_read','attach')),
  'the automatic approval retains exactly one browser-call receipt') from relay_test f;
set local role authenticated;
select life_test.claim('security-fixture');
select life_test.ok(public.life_phone_pending_access(phone) @> jsonb_build_array(
    jsonb_build_object('id',:'attach_request','kind','drive','task','Read the sample','clientLabel','Chat')),
  'the first-party phone can read the request details before approval') from relay_test;
select life_test.denies($sql$
  insert into public.life_browser_sessions(user_id,device_id,generation,mode,task,expires_at)
  select owner,phone,0,'drive','Unverified session',clock_timestamp()+interval '5 minutes' from relay_test
$sql$);
select life_test.denies($sql$select public.life_register_browser_attach(owner,phone,browser,'LMA-128','unverified',false)
  from relay_test$sql$);
select life_test.denies(format($sql$select public.life_phone_decide_access(owner,phone,%L::uuid,true,browser)
  from relay_test$sql$,:'attach_request'));
select life_test.claim('security-fixture',true);
select life_test.denies($sql$select public.life_phone_pending_access(phone) from relay_test$sql$);
savepoint wrong_attach_session;
reset role;
insert into public.life_browser_sessions(user_id,device_id,generation,mode,task,expires_at)
  select owner,phone,0,'drive','Different waiting session',clock_timestamp()+interval '5 minutes' from relay_test
  returning id as wrong_browser \gset
set local role service_role;
select life_test.ok(not public.life_phone_decide_access(owner,phone,:'attach_request',true,:'wrong_browser'),
  'an attach approval cannot start a different waiting session') from relay_test;
rollback to savepoint wrong_attach_session;
release savepoint wrong_attach_session;
set local role service_role;
select life_test.ok(public.life_phone_decide_access(owner,phone,:'attach_request',true,browser),
  'the owner approves the unfamiliar client on the phone') from relay_test;
select life_test.ok(pg_temp.browser_begin(gen_random_uuid(),'snapshot','{}')->>'code' = 'denied',
  'phone approval still requires a successful attach before browser reads');
reset role;
select life_test.ok(not exists (select 1 from lemma_life.browser_bindings b where (b.user_id,b.session_id) = (f.owner,f.browser)),
  'the waiting approval also defers client binding until signed completion') from relay_test f;
select life_test.ok((select expires_at from lemma_life.browser_attach_codes where consumed_at is null) <= clock_timestamp()+interval '5 minutes',
  'attach expires within five minutes');
set local role service_role;
select life_test.ok(pg_temp.browser_begin(call_key,'attach','{"attach_ref":"LMA-123"}')#>>'{command,args,attach_ref}' = 'attach-fixture',
  'the original code still queues the approved phone reference') from relay_test;
select life_test.ok(pg_temp.browser_begin(gen_random_uuid(),'attach','{"attach_ref":"LMA-123"}')->>'code' = 'refused',
  'attach code is single-use before the phone responds');
reset role;
select c.id as attach_wake_command,'life-command:' || c.user_id || ':' || c.device_key_id as attach_wake_topic
  from relay_test f join lemma_life.browser_calls b on (b.user_id,b.request_key) = (f.owner,f.call_key)
  join public.life_device_commands c on (c.user_id,c.id) = (b.user_id,b.command_id) \gset
set local role authenticated;
select life_test.claim('security-fixture');
select set_config('realtime.topic',:'attach_wake_topic',true);
select life_test.ok((select public.life_phone_command(f.phone,(m.payload->>'id')::uuid,(m.payload->>'version')::bigint)
    #>>'{args,attach_ref}' from realtime.messages m where m.topic = :'attach_wake_topic' and m.event = 'command_pending'
    and m.private and m.payload->>'id' = :'attach_wake_command') = 'attach-fixture',
  'the enrolled owner receives the private wake and claims its queued version') from relay_test f;
reset role;
update public.life_browser_sessions s set client_id = (f.chat->>'client')::uuid,
  attach_code_hash = sha256(convert_to('legacy-code','UTF8')),
  attach_expires_at = s.started_at + interval '5 minutes'
  from relay_test f where (s.user_id,s.id) = (f.owner,f.browser);
select life_test.ok((select c.client_id = (f.chat->>'client')::uuid and g.request_id = :'attach_request'::uuid
  from lemma_life.browser_attach_codes c join public.life_grants g on (g.user_id,g.id) = (c.user_id,c.grant_id)
  where (c.user_id,c.attach_ref) = (f.owner,'attach-fixture') and c.client_id is not null),
  'the server consumes the code for the exact approved client and grant') from relay_test f;
select life_test.ok(pg_temp.complete_browser(call_key,jsonb_build_object('kind','session','session_id',browser),already_claimed => true),
  'the claimed attach accepts its signed completion') from relay_test;
select life_test.ok((select c.status = 'done' and c.version = 3 and c.grant_id = b.grant_id and r.result_sha256 is not null
  from lemma_life.browser_calls b join public.life_device_commands c on (c.user_id,c.id) = (b.user_id,b.command_id)
  join public.life_device_results r on (r.user_id,r.command_id) = (c.user_id,c.id)
  where (b.user_id,b.request_key) = (f.owner,f.call_key)),
  'enqueue, claim and completion retain the exact grant and signature evidence') from relay_test f;
set local role service_role;
select life_test.ok(pg_temp.browser_release(call_key)#>>'{value,session}' = browser::text,'phone result attaches the caller')
  from relay_test;
select life_test.ok((select count(*) from public.life_grant_uses a where a.request_key = f.call_key) = 1,
  'successful attach is audited once') from relay_test f;
select life_test.ok(pg_temp.browser_release(call_key)->>'code' = 'expired','result cannot be released twice') from relay_test;
savepoint history_result_bounds;
reset role;
do $$
declare
  fixture relay_test;
  call_id uuid;
  item_count integer;
  payload jsonb;
  response jsonb;
begin
  select * into strict fixture from relay_test;
  foreach item_count in array array[1,2] loop
    call_id := gen_random_uuid();
    payload := jsonb_build_object('kind','history','items',(
      select jsonb_agg(jsonb_build_object('tab_ref','history-' || n,'title','Public page ' || n))
        from generate_series(1,item_count) as n
    ));
    perform life_test.ok(pg_temp.browser_begin(call_id,'history','{"limit":1}')#>>'{command,args,limit}' = '1',
      'the queued History command retains the requested entry limit');
    perform life_test.ok(pg_temp.complete_browser(call_id,payload),
      'the service fake phone records the History reply for release validation');
    response := pg_temp.browser_release(call_id);
    if item_count = 1 then
      perform life_test.ok(response#>'{value,payload}' = payload,'an in-limit History reply is released');
    else
      perform life_test.ok(response = '{"code":"refused"}',
        'the transaction withholds an oversized stored History reply even with a successful Edge validation flag');
    end if;
    perform life_test.ok((select count(*) = 1 from public.life_grant_uses u
        where (u.user_id,u.request_key) = (fixture.owner,call_id))
      and exists (select 1 from public.life_grant_uses u join lemma_life.mcp_call_details d using (user_id,request_key)
        where (u.user_id,u.request_key,d.tool,d.operation) = (fixture.owner,call_id,'browser_read','history')
          and u.decision = case when item_count = 1 then 'served' else 'denied' end
          and d.outcome = case when item_count = 1 then 'done' else 'refused' end),
      'each History result has one committed receipt with its actual release outcome');
  end loop;
end
$$;
rollback to savepoint history_result_bounds;
release savepoint history_result_bounds;
select life_test.ok(pg_temp.browser_begin(history_key,'history','{}') ? 'command',
  'the owner history opt-in authorizes a history command') from relay_test;
reset role;
select life_test.ok(s.state = 'active' and s.attach_code_hash is null and s.attach_expires_at is null,
  'signed attach releases the waiting session and retires its legacy code')
  from public.life_browser_sessions s join relay_test f on (s.user_id,s.id) = (f.owner,f.browser);
update public.life_browser_sessions s set allow_history = false
  from relay_test f where (s.user_id,s.id) = (f.owner,f.browser);
select life_test.ok(not pg_temp.complete_browser(history_key,'{"kind":"history","entries":[]}'),
  'disabling history before claim prevents the queued read') from relay_test;
set local role service_role;
select life_test.ok(pg_temp.browser_release(history_key)->>'code' = 'denied',
  'the history denial releases no content') from relay_test;
select life_test.ok(public.life_register_browser_attach(owner,phone,browser,'LMA-124','older-attach',true),'register older attempt') from relay_test;
select life_test.ok(pg_temp.browser_begin(older_key,'attach','{"attach_ref":"LMA-124"}') ? 'command','queue the older attempt') from relay_test;
select life_test.ok(public.life_register_browser_attach(owner,phone,browser,'LMA-125','newer-attach',false),'issue a new version') from relay_test;
select life_test.ok(pg_temp.browser_begin(newer_key,'attach','{"attach_ref":"LMA-125"}') ? 'command','queue the newer attempt') from relay_test;
reset role;
select life_test.ok((select c.cancelled_at is not null from public.life_device_commands c join lemma_life.browser_calls b
  on (b.user_id,b.command_id) = (c.user_id,c.id) where (b.user_id,b.request_key) = (f.owner,f.older_key)),
  'the old in-flight attachment is cancelled before delivery') from relay_test f;
select life_test.ok(not pg_temp.complete_browser(older_key,jsonb_build_object('kind','session','session_id',browser)),
  'the superseded attach can no longer claim its command') from relay_test;
select life_test.ok(pg_temp.complete_browser(newer_key,jsonb_build_object('kind','session','session_id',browser)),
  'the current attach can still complete') from relay_test;
set local role service_role;
select life_test.ok(pg_temp.browser_release(newer_key)#>>'{value,session}' = browser::text,'the newest attachment is bound') from relay_test;
select life_test.ok(pg_temp.browser_release(older_key)->>'code' = 'expired','a late attach cannot overwrite a newer binding') from relay_test;
select life_test.ok(pg_temp.browser_begin(gen_random_uuid(),'history','{}')->>'code' = 'denied',
  'an attach option cannot enable history against the owner session switch');
reset role;
select life_test.ok(not c.allow_history,'attach history cannot widen the session permission')
  from lemma_life.browser_attach_codes c join relay_test f on c.user_id = f.owner where c.attach_ref = 'older-attach';

-- Owner takeover blocks page content at enqueue, claim, upload and release.
do $$
declare
  f relay_test;
  paused_state text;
  op text;
  call_id uuid;
  command_id uuid;
  observed_at timestamptz;
  auth_session uuid;
  enrolled_key text;
  response jsonb;
  private_page jsonb;
begin
  select * into strict f from relay_test;
  select o.session_id,d.key_id into auth_session,enrolled_key from life_test.owners o
    join public.life_device_keys d on (d.user_id,d.app_device_id,d.purpose) = (o.id,f.phone,'device') where o.id = f.owner;
  private_page := jsonb_build_object('kind','snapshot','document',jsonb_build_object('session_id',f.browser,
    'snapshot_ref','paused-private','summary','Owner private page','targets','[]'::jsonb));
  foreach paused_state in array array['paused','handed_over'] loop
    update public.life_browser_sessions set state = paused_state where (user_id,id) = (f.owner,f.browser);
    foreach op in array array['snapshot','next','tabs','history'] loop
      call_id := gen_random_uuid();
      response := pg_temp.browser_begin(call_id,op,'{}');
      perform life_test.ok(response = jsonb_build_object('code',paused_state),
        'owner takeover denies ' || op || ' before enqueue');
      perform life_test.ok(not exists (select 1 from lemma_life.browser_calls where request_key = call_id),
        'takeover denial creates no device command');
    end loop;

    update public.life_browser_sessions set state = 'active' where (user_id,id) = (f.owner,f.browser);
    call_id := gen_random_uuid();
    perform life_test.ok(pg_temp.browser_begin(call_id,'snapshot','{}') ? 'command','active snapshot queues');
    update public.life_browser_sessions set state = paused_state where (user_id,id) = (f.owner,f.browser);
    perform life_test.ok(not pg_temp.complete_browser(call_id,private_page),'takeover prevents queued content from being claimed');
    perform life_test.ok(pg_temp.browser_release(call_id) = jsonb_build_object('code',paused_state),
      'claim denial releases the takeover outcome only');

    update public.life_browser_sessions set state = 'active' where (user_id,id) = (f.owner,f.browser);
    call_id := gen_random_uuid();
    response := pg_temp.browser_begin(call_id,'snapshot','{}');
    command_id := (response#>>'{command,command_id}')::uuid;
    perform life_test.ok(public.life_phone_command(f.phone,command_id,1) is not null,'active phone claims the read');
    update public.life_browser_sessions set state = paused_state where (user_id,id) = (f.owner,f.browser);
    perform life_test.ok(not public.life_record_phone_result(f.owner,auth_session,command_id,enrolled_key,
      date_trunc('second',clock_timestamp()),'done',private_page,2,sha256(convert_to(private_page::text,'UTF8')),
      decode('3006020101020102','hex')),'takeover rejects upload after claim');
    perform life_test.ok(pg_temp.browser_release(call_id) = jsonb_build_object('code',paused_state),
      'upload denial releases no private page');

    update public.life_browser_sessions set state = 'active' where (user_id,id) = (f.owner,f.browser);
    call_id := gen_random_uuid();
    perform pg_temp.browser_begin(call_id,'snapshot','{}');
    perform life_test.ok(pg_temp.complete_browser(call_id,private_page),'active phone completes a signed page');
    observed_at := (public.life_browser_poll(f.owner,call_id)#>>'{result,completed_at}')::timestamptz;
    perform life_test.ok(observed_at is not null,'the active relay observes the signed page before takeover');
    update public.life_browser_sessions set state = paused_state where (user_id,id) = (f.owner,f.browser);
    perform life_test.ok(public.life_browser_poll(f.owner,call_id) = '{"state":"closed"}',
      'takeover closes polling for the signed private page');
    perform life_test.ok(pg_temp.browser_release(call_id,observed_at) = jsonb_build_object('code',paused_state),
      'takeover prevents release of an already signed private page');
    perform life_test.ok(exists (select 1 from lemma_life.mcp_call_details where request_key = call_id and outcome = paused_state),
      'takeover is audited before the denied result returns');
  end loop;
  update public.life_browser_sessions set state = 'active' where (user_id,id) = (f.owner,f.browser);
end
$$;
insert into auth.sessions(id,user_id,oauth_client_id,created_at)
  select revoked_session,owner,(chat->>'oauth')::uuid,now()-interval '3 minutes' from relay_test;
insert into lemma_life.connection_revocations(user_id,client_id,revoked_at,reconnected_at)
  select owner,(chat->>'client')::uuid,now()-interval '2 minutes',now()-interval '1 minute' from relay_test;
insert into lemma_life.mcp_reconnected_sessions(user_id,client_id,auth_session_id,revoked_at)
  select f.owner,v.client_id,(f.chat->>'session')::uuid,v.revoked_at from relay_test f
  join lemma_life.connection_revocations v on v.user_id = f.owner;
set local role service_role;
select life_test.ok(public.life_browser_begin(owner,(chat->>'oauth')::uuid,revoked_session,
  extract(epoch from now()+interval '2 minutes')::bigint,revoked_key,'browser_read','snapshot',browser,'{}',1000)->>'code' = 'denied',
  'a revoked OAuth session cannot queue browser work with a renewed client grant') from relay_test;
select life_test.ok(exists (select 1 from public.life_grant_uses a where a.request_key = f.revoked_key and a.decision = 'denied'),
  'the revoked caller is audited') from relay_test f;

savepoint snapshot_release_order;
reset role;
do $$
declare
  f relay_test;
  first_op text;
  first_key uuid;
  second_key uuid;
  overlap_key uuid;
  action_id uuid;
  late_key uuid;
  response jsonb;
  latest_alias text;
  snapshot_payload jsonb;
begin
  select * into strict f from relay_test;
  foreach first_op in array array['snapshot','next'] loop
    first_key := gen_random_uuid();
    second_key := gen_random_uuid();
    overlap_key := gen_random_uuid();
    action_id := gen_random_uuid();
    snapshot_payload := jsonb_build_object('kind','snapshot','document',jsonb_build_object(
      'session_id',f.browser,'snapshot_ref','ordered-first','summary','First signed page',
      'targets',jsonb_build_array(jsonb_build_object('target_ref','first-phone-target','kind','button','label','First'))));
    perform life_test.ok(pg_temp.browser_begin(first_key,first_op,'{}') ? 'command','the first ordered read queues');
    perform life_test.ok(pg_temp.browser_begin(overlap_key,'snapshot','{}') = '{"code":"refused"}'::jsonb
      and not exists (select 1 from lemma_life.browser_calls where request_key = overlap_key),
      'a second snapshot-producing read cannot run while the first is queued');
    perform life_test.ok(pg_temp.complete_browser(first_key,snapshot_payload),'the phone completes snapshot A first');
    perform life_test.ok(pg_temp.browser_begin(second_key,case first_op when 'snapshot' then 'next' else 'snapshot' end,'{}') ? 'command',
      'snapshot B queues after A completes and before A releases');
    snapshot_payload := jsonb_set(jsonb_set(snapshot_payload,'{document,snapshot_ref}','"ordered-second"'),
      '{document,targets,0,target_ref}','"second-phone-target"');
    perform life_test.ok(pg_temp.complete_browser(second_key,snapshot_payload),'the phone then completes snapshot B');
    perform life_test.ok((public.life_browser_poll(f.owner,first_key)->>'state') = 'result'
      and (public.life_browser_poll(f.owner,second_key)->>'state') = 'result',
      'both signed snapshots are available before either HTTP release');
    response := pg_temp.browser_release(second_key);
    latest_alias := response#>>'{value,payload,document,targets,0,target_ref}';
    perform life_test.ok(latest_alias is not null and response#>>'{value,payload,document,snapshot_ref}' = 'ordered-second',
      'B releases first with its own action reference');
    perform life_test.ok(pg_temp.browser_release(first_key) = '{"code":"stale_ref"}'::jsonb,
      'the later HTTP release of A returns no obsolete page or target');
    perform life_test.ok(exists (select 1 from lemma_life.browser_bindings b
      where (b.user_id,b.session_id,b.snapshot_ref) = (f.owner,f.browser,'ordered-second')
        and b.snapshot_targets->>latest_alias = 'second-phone-target'),
      'the newest phone snapshot and target map survive the reversed release');
    perform life_test.ok((select count(*) = 3 and count(distinct u.request_key) = 3
      from public.life_grant_uses u join lemma_life.mcp_call_details d using(user_id,request_key)
      where u.user_id = f.owner and ((u.request_key = first_key and d.outcome = 'stale_ref')
        or (u.request_key = second_key and d.outcome = 'done') or (u.request_key = overlap_key and d.outcome = 'refused'))),
      'the two releases and overlapping refusal each have exactly one committed receipt');
    response := pg_temp.browser_begin(action_id,'act',jsonb_build_object('steps',jsonb_build_array(
      jsonb_build_object('kind','click','target_ref',latest_alias))));
    perform life_test.ok(response#>'{command,args}' = jsonb_build_object('snapshot_ref','ordered-second','steps',
      jsonb_build_array(jsonb_build_object('kind','click','target_ref','second-phone-target'))),
      'an action using B still queues the current phone target');
    perform life_test.ok(pg_temp.complete_browser(action_id,'{"kind":"steps","results":[{"step_index":0,"outcome":"applied"}]}'),
      'the phone completes the action on B');
    perform life_test.ok(pg_temp.browser_release(action_id)#>>'{value,status}' = 'done','the action releases normally');
  end loop;

  first_key := gen_random_uuid();
  late_key := gen_random_uuid();
  action_id := gen_random_uuid();
  perform life_test.ok(pg_temp.browser_begin(first_key,'snapshot','{}') ? 'command','queue the page for the consume check');
  perform life_test.ok(pg_temp.complete_browser(first_key,snapshot_payload),'complete the page for the consume check');
  latest_alias := pg_temp.browser_release(first_key)#>>'{value,payload,document,targets,0,target_ref}';
  perform life_test.ok(pg_temp.browser_begin(late_key,'snapshot','{}') ? 'command','queue another read before the action');
  perform life_test.ok(pg_temp.complete_browser(late_key,snapshot_payload),'hold a completed read until after the action queues');
  perform life_test.ok(pg_temp.browser_begin(action_id,'act',jsonb_build_object('steps',jsonb_build_array(
    jsonb_build_object('kind','click','target_ref',latest_alias)))) ? 'command','an action consumes the released snapshot');
  perform life_test.ok(pg_temp.browser_release(late_key) = '{"code":"stale_ref"}'::jsonb
    and exists (select 1 from lemma_life.browser_bindings b where (b.user_id,b.session_id) = (f.owner,f.browser)
      and b.snapshot_ref is null and b.snapshot_targets = '{}'),
    'an older completed read cannot revive a page map consumed by an action');
  perform life_test.ok(pg_temp.complete_browser(action_id,'{"code":"denied"}','refused'),'the phone refuses the interrupted action');
  perform life_test.ok(pg_temp.browser_release(action_id)->>'code' = 'refused','the refused action is released and audited');
  perform life_test.ok((select count(*) = 1 from public.life_grant_uses u
    join lemma_life.mcp_call_details d using(user_id,request_key)
    where (u.user_id,u.request_key,d.outcome) = (f.owner,late_key,'stale_ref')),
    'the consumed-map refusal has one receipt');
end
$$;
rollback to savepoint snapshot_release_order;
release savepoint snapshot_release_order;
set local role service_role;
select life_test.ok(pg_temp.browser_begin(snapshot_key,'snapshot','{}') ? 'command','queue the first snapshot') from relay_test;
reset role;
select life_test.ok(pg_temp.complete_browser(snapshot_key,jsonb_build_object('kind','snapshot','document',
    jsonb_build_object('session_id',browser,'snapshot_ref','old-snapshot','summary','Fixture snapshot',
      'targets','[{"target_ref":"target-fixture","kind":"button","label":"Fixture button"}]'::jsonb))),
  'the phone posts the first snapshot') from relay_test;
set local role service_role;
select life_test.ok(pg_temp.browser_release(snapshot_key)#>>'{value,payload,document,targets,0,target_ref}' = 'e1',
  'the released snapshot gives an action-compatible reference for an opaque phone target') from relay_test;
select life_test.ok(pg_temp.browser_begin(fresh_key,'next','{}') ? 'command','queue the next snapshot') from relay_test;
reset role;
select life_test.ok(pg_temp.complete_browser(fresh_key,jsonb_build_object('kind','snapshot','document',
    jsonb_build_object('session_id',browser,'snapshot_ref','new-snapshot','summary','Fixture snapshot',
      'targets','[{"target_ref":"field-fixture","kind":"field","label":"Sample theme",
        "choices":[{"option_ref":"option-fixture","label":"Paper"}]}]'::jsonb))),
  'the phone posts the refreshed snapshot') from relay_test;
set local role service_role;
select life_test.ok(pg_temp.browser_release(fresh_key)#>'{value,payload,document,targets,0}' =
  '{"target_ref":"e2","kind":"field","label":"Sample theme","choices":[{"option_ref":"option-fixture","label":"Paper"}]}',
  'a fresh snapshot assigns a new handle and preserves the phone option reference') from relay_test;
select life_test.ok(pg_temp.browser_begin(gen_random_uuid(),'act','{"steps":[{"kind":"click","target_ref":"e1"}]}')->>'code' = 'stale_ref',
  'an action for an earlier snapshot cannot target the current page');
reset role;
update public.life_browser_sessions s set state='paused' from relay_test f where (s.user_id,s.id) = (f.owner,f.browser);
set local role service_role;
select life_test.ok(pg_temp.browser_begin(gen_random_uuid(),'act','{"steps":[{"kind":"click","target_ref":"e2"}]}')->>'code' = 'paused',
  'Drive with a paused session refuses new actions');
reset role;
update public.life_browser_sessions s set state='handed_over' from relay_test f where (s.user_id,s.id) = (f.owner,f.browser);
set local role service_role;
select life_test.ok(pg_temp.browser_begin(gen_random_uuid(),'act','{"steps":[{"kind":"click","target_ref":"e2"}]}')->>'code' = 'handed_over',
  'Drive with a handed-over session refuses new actions');
reset role;
update public.life_browser_sessions s set state='active' from relay_test f where (s.user_id,s.id) = (f.owner,f.browser);
set local role service_role;
select life_test.ok(pg_temp.browser_begin(action_key,'act',
  '{"steps":[{"kind":"select","target_ref":"e2","option_ref":"option-fixture"}]}')#>'{command,args}' =
  '{"snapshot_ref":"new-snapshot","steps":[{"kind":"select","target_ref":"field-fixture","option_ref":"option-fixture"}]}',
  'the selected option and original target go to the phone with the verified snapshot') from relay_test;
select life_test.ok(pg_temp.browser_begin(gen_random_uuid(),'act','{"steps":[{"kind":"click","target_ref":"e2"}]}')->>'code' = 'stale_ref',
  'one action batch consumes the snapshot binding');
reset role;
select life_test.ok(not exists (select 1 from lemma_life.mcp_browser_step_receipts),'step receipt waits for release');
select life_test.ok(pg_temp.complete_browser(action_key,'{"kind":"steps","results":[{"step_index":0,"outcome":"applied"}]}'),
  'the phone posts the action result') from relay_test;
update public.life_device_commands c set expires_at = r.completed_at
  from relay_test f join lemma_life.browser_calls b on (b.user_id,b.request_key) = (f.owner,f.action_key)
  join public.life_device_results r on (r.user_id,r.command_id) = (b.user_id,b.command_id)
  where (c.user_id,c.id) = (r.user_id,r.command_id);
select lemma_life.purge_device_commands();
select life_test.ok((select c.args = '{}' from public.life_device_commands c join lemma_life.browser_calls b
  on (b.user_id,b.command_id) = (c.user_id,c.id) where (b.user_id,b.request_key) = (f.owner,f.action_key)),
  'device cleanup removes action arguments before the audit is released') from relay_test f;
set local role service_role;
select life_test.ok(pg_temp.browser_release(action_key)#>>'{value,status}' = 'done','phone result releases the action') from relay_test;
reset role;
select life_test.ok((select step_kind = 'select' and outcome = 'applied' and action_class is null
  from lemma_life.mcp_browser_step_receipts a where (a.user_id,a.request_key) = (f.owner,f.action_key)),
  'the release transaction records the step kind and outcome with no classifier claim') from relay_test f;
set local role service_role;
select life_test.ok(pg_temp.browser_begin(pause_snapshot_key,'snapshot','{}') ? 'command','queue a snapshot before pausing') from relay_test;
reset role;
select life_test.ok(pg_temp.complete_browser(pause_snapshot_key,jsonb_build_object('kind','snapshot','document',
    jsonb_build_object('session_id',browser,'snapshot_ref','before-pause','summary','Fixture snapshot','targets','[]'::jsonb))),
  'the phone posts the snapshot before pausing') from relay_test;
set local role service_role;
select life_test.ok(pg_temp.browser_release(pause_snapshot_key) ? 'value','release the snapshot before pausing') from relay_test;
select life_test.ok(pg_temp.browser_begin(pause_action_key,'act','{"steps":[{"kind":"scroll","direction":"down","viewport_steps":1}]}') ? 'command',
  'an active session queues an action') from relay_test;
reset role;
update public.life_browser_sessions s set state='paused' from relay_test f where (s.user_id,s.id) = (f.owner,f.browser);
select life_test.ok(not pg_temp.complete_browser(pause_action_key,'{"kind":"steps","results":[]}'),
  'pausing before claim prevents execution') from relay_test;
select life_test.ok((select c.status = 'cancelled' from public.life_device_commands c join lemma_life.browser_calls b
  on (b.user_id,b.command_id) = (c.user_id,c.id) where (b.user_id,b.request_key) = (f.owner,f.pause_action_key)),
  'the queued action cannot execute after the owner gives back control') from relay_test f;
update public.life_browser_sessions s set state='active' from relay_test f where (s.user_id,s.id) = (f.owner,f.browser);

-- A phone can apply a step before pausing the session and signing its result.
do $$
declare
  f relay_test;
  takeover record;
  auth_session uuid;
  snapshot_id uuid;
  call_id uuid;
  command_id uuid;
  target_ref jsonb;
  payload jsonb;
  response jsonb;
begin
  select * into strict f from relay_test;
  select o.session_id into strict auth_session from life_test.owners o where o.id = f.owner;
  perform life_test.claim('security-fixture');
  for takeover in select * from (values
    ('handed_over','hand_over','handed_over','{"reason":"owner_required"}'::jsonb),
    ('paused','approval','waiting_for_owner','{"request_ref":"request-fixture"}'::jsonb)
  ) as cases(state,pause_reason,outcome,details) loop
    snapshot_id := gen_random_uuid();
    call_id := gen_random_uuid();
    perform pg_temp.browser_begin(snapshot_id,'snapshot','{}');
    perform life_test.ok(pg_temp.complete_browser(snapshot_id,jsonb_build_object('kind','snapshot','document',
      jsonb_build_object('session_id',f.browser,'snapshot_ref','partial-action','summary','Fixture snapshot',
        'targets','[{"target_ref":"target-fixture","kind":"button","label":"Fixture button"}]'::jsonb))),
      'the phone posts a snapshot for the interrupted batch');
    target_ref := pg_temp.browser_release(snapshot_id)#>'{value,payload,document,targets,0,target_ref}';
    response := pg_temp.browser_begin(call_id,'act',jsonb_build_object('steps',jsonb_build_array(
      jsonb_build_object('kind','click','target_ref',target_ref),
      '{"kind":"scroll","direction":"down","viewport_steps":1}'::jsonb)));
    command_id := (response#>>'{command,command_id}')::uuid;
    perform life_test.ok(public.life_phone_command(f.phone,command_id,1) is not null,'the phone claims both steps while active');

    update public.life_browser_sessions set state = takeover.state,pause_reason = takeover.pause_reason
      where (user_id,id) = (f.owner,f.browser);
    perform life_test.ok(public.life_phone_command(f.phone,command_id,1) is null,'takeover prevents a repeated claim');
    perform life_test.ok(public.life_phone_result_authority(f.owner,auth_session,command_id)->>'version' = '2',
      'the original claim still authorizes a signed action result');
    perform life_test.ok(public.life_browser_poll(f.owner,call_id) = '{"state":"pending"}',
      'the relay waits for the interrupted action receipt');
    payload := takeover.details || '{"results":[{"step_index":0,"outcome":"applied"}]}'::jsonb;
    perform life_test.ok(pg_temp.complete_browser(call_id,payload,takeover.outcome,true),
      'the phone posts its signed prefix after the session changes state');
    perform life_test.ok(pg_temp.browser_release(call_id) = jsonb_build_object('code',takeover.outcome,'details',
      jsonb_build_object('session',f.browser,'payload',payload,'untrusted',true)),
      'release returns the signed interruption and applied prefix');
    perform life_test.ok((select jsonb_agg(jsonb_build_array(position,step_kind,outcome) order by position)
      from lemma_life.mcp_browser_step_receipts where (user_id,request_key) = (f.owner,call_id)) =
      '[[1,"click","applied"],[2,"scroll","unreported"]]',
      'the journal records the applied step and the unreported remainder before release');
    perform life_test.ok((select outcome from lemma_life.mcp_call_details where (user_id,request_key) = (f.owner,call_id)) = takeover.outcome,
      'the journal retains the signed terminal outcome');
    perform life_test.ok(pg_temp.browser_begin(gen_random_uuid(),'tabs','{}') = jsonb_build_object('code',takeover.state),
      'recording the interrupted batch leaves browser reads blocked');
    update public.life_browser_sessions set state = 'active',pause_reason = null where (user_id,id) = (f.owner,f.browser);
  end loop;
end
$$;

set local role service_role;
select life_test.ok(pg_temp.browser_begin(stopped_key,'tabs','{}')#>>'{command,kind}' = 'tabs','attached caller queues read') from relay_test;
select life_test.ok(pg_temp.browser_begin(stopped_act_snapshot_key,'snapshot','{}') ? 'command',
  'queue a snapshot for an action interrupted by Stop') from relay_test;
reset role;
select life_test.ok(pg_temp.complete_browser(stopped_key,'{"kind":"tabs","tabs":[]}'),
  'the phone posts the tab list before Stop') from relay_test;
select life_test.ok(pg_temp.complete_browser(stopped_act_snapshot_key,jsonb_build_object('kind','snapshot','document',
  jsonb_build_object('session_id',browser,'snapshot_ref','before-stop','summary','Fixture snapshot','targets','[]'::jsonb))),
  'the phone posts the snapshot before Stop') from relay_test;
set local role service_role;
select life_test.ok(pg_temp.browser_release(stopped_act_snapshot_key) ? 'value','release the snapshot before Stop') from relay_test;
select pg_temp.browser_begin(stopped_act_key,'act','{"steps":[{"kind":"scroll","direction":"down","viewport_steps":1}]}')
  #>>'{command,command_id}' as stopped_act_command from relay_test \gset
reset role;
select life_test.ok(public.life_phone_command(phone,:'stopped_act_command',1) is not null,'the phone claims the action before Stop') from relay_test;
update public.life_browser_sessions s set state = 'paused',pause_reason = 'approval'
  from relay_test f where (s.user_id,s.id) = (f.owner,f.browser);
set local role authenticated;
select life_test.claim('security-fixture');
select public.life_security_stop(owner) from relay_test;
set local role service_role;
select life_test.ok(pg_temp.browser_release(stopped_key)->>'code' = 'expired','Stop prevents release of a result already posted by the phone')
  from relay_test;
select life_test.ok((select count(*) from public.life_grant_uses a where a.request_key = f.stopped_key and a.decision = 'denied')=1,
  'Stop denial still has a transaction receipt') from relay_test f;
reset role;
select life_test.ok(not pg_temp.complete_browser(stopped_act_key,
  '{"request_ref":"request-fixture","results":[{"step_index":0,"outcome":"applied"}]}','waiting_for_owner',true),
  'Stop invalidates a previously claimed action during an approval pause') from relay_test;
select life_test.ok(exists (select 1 from public.life_browser_events e where (e.user_id,e.session_id,e.kind) = (f.owner,f.browser,'stopped')),
  'Stop preserves the base session event') from relay_test f;
delete from public.life_browser_sessions s using relay_test f where (s.user_id,s.id) = (f.owner,f.browser);
select life_test.ok(exists (select 1 from lemma_life.mcp_browser_step_receipts a where a.request_key = f.action_key),
  'the v1 step journal survives session cleanup') from relay_test f;
update lemma_life.mcp_browser_step_receipts set created_at = now()-interval '181 days';
select lemma_life.purge_mcp_step_receipts();
select life_test.ok(not exists (select 1 from lemma_life.mcp_browser_step_receipts),'the v1 step journal expires after 180 days');
rollback;
\echo OS-L18 browser attach, snapshot references, expiry, release audit and Stop passed
