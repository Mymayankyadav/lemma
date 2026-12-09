-- Signed B27 and A5 bytes are verified by the gateway tests. The disposable
-- SQL harness supplies the result of that verification as the service role.
begin;
create temporary table site_access_test as
  select id as owner,gen_random_uuid() as oauth_id,gen_random_uuid() as client_id,
    gen_random_uuid() as oauth_session,session_id as phone_session,
    '99000000-0000-4000-8000-000000000001'::uuid as phone,gen_random_uuid() as browser,gen_random_uuid() as other_phone,gen_random_uuid() as other_browser,
    gen_random_uuid() as first_request,gen_random_uuid() as duplicate_site_request,
    gen_random_uuid() as never_ask_request,gen_random_uuid() as timeout_request,
    gen_random_uuid() as repeat_key,gen_random_uuid() as mismatch_key,gen_random_uuid() as admit_key
  from life_test.owners where name = 'security-fixture';
grant select on site_access_test to authenticated,service_role;

-- The Lookup concurrency fixture commits three requests for the shared client.
-- Give this fixture its own OAuth session, client budget and standing Drive permission.
insert into auth.oauth_clients(id) select oauth_id from site_access_test;
insert into auth.sessions(id,user_id,oauth_client_id) select oauth_session,owner,oauth_id from site_access_test;
insert into public.life_clients(user_id,id,oauth_client_id,label,status)
  select owner,client_id,oauth_id,'Site access fixture','active' from site_access_test;
with approved as (
  insert into public.life_access_requests(user_id,client_id,scope,requested_seconds,generation,created_at,deadline_at,decision,decided_at)
    select owner,client_id,'life.browser',900,0,now(),now()+interval '10 minutes','approved',clock_timestamp() from site_access_test
  returning user_id,id,client_id,scope
)
insert into public.life_grants(user_id,request_id,client_id,scope,generation,issued_at,expires_at)
  select user_id,id,client_id,scope,0,now(),now()+interval '15 minutes' from approved;

insert into public.life_browser_sessions(user_id,id,device_id,generation,mode,task,expires_at)
  select owner,browser,phone,0,'drive','Site access relay fixture',clock_timestamp()+interval '12 minutes' from site_access_test;
create function pg_temp.site_request(p_id uuid,p_origin text,p_key uuid default gen_random_uuid(),p_reason text default 'Review these sample notes')
returns jsonb language sql as $$
  select public.life_site_access_request(owner,oauth_id,oauth_session,
    extract(epoch from clock_timestamp()+interval '5 minutes')::bigint,browser,p_key,p_id,
    jsonb_build_object('origin',p_origin,'level','everyday','reason',p_reason)) from site_access_test
$$;
create function pg_temp.site_answers()
returns jsonb language sql as $$
  select public.life_site_access_answers(owner,oauth_id,oauth_session,
    extract(epoch from clock_timestamp()+interval '5 minutes')::bigint,browser) from site_access_test
$$;

-- Production enrollment and OS-L18 approval establish real command authority.
set local role authenticated;
select life_test.claim('security-fixture');
select life_test.ok(public.register_app_device_approval(phone,:'a5_public_key',
  'p256v1:' || translate(encode(decode('027cf27b188d034f7e8a52380304b51ac3c08969e277f21b35a60b48fc47669978','hex'),'base64'),'+/','-_'),1)
  ->>'enrollment_id' is not null,'pins an approval key distinct from the rules and result keys') from site_access_test;
-- An installed origin is not seeded into life_sites or an editable group.
select public.life_site_access_sync(owner,phone)->>'command_id' as inventory_command from site_access_test \gset
select life_test.ok(public.life_phone_command(phone,:'inventory_command',1)->>'kind' = 'site-access-list',
  'an owner can request a signed phone inventory without a browser or MCP request') from site_access_test;

savepoint retired_inventory;
select life_test.ok(public.life_site_access_list(owner)->>'syncing' = 'true',
  'the owner sees an outstanding inventory on the enrolled phone') from site_access_test;
select public.life_revoke_device_keys(phone) from site_access_test;
select life_test.ok(public.life_site_access_list(owner) = '{"sites":[],"syncing":false}',
  'retiring the only phone ends the outstanding inventory on the empty site list') from site_access_test;
rollback to retired_inventory;
release savepoint retired_inventory;

savepoint forced_site_inventory;
select public.life_site_access_sync(owner,phone)::text as forced_inventory from site_access_test \gset
select life_test.ok(:'forced_inventory'::jsonb->>'command_id' <> :'inventory_command'
  and public.life_phone_command(phone,(:'forced_inventory'::jsonb->>'command_id')::uuid,
    (:'forced_inventory'::jsonb->>'version')::bigint) @> '{"kind":"site-access-list","protocol_version":1}',
  'a forced refresh supersedes a claimed inventory with fresh work') from site_access_test;
set local role service_role;
select life_test.ok(public.life_phone_result_authority(owner,phone_session,:'inventory_command') is null,
  'a superseded inventory can no longer replace the current snapshot') from site_access_test;
rollback to forced_site_inventory;
release savepoint forced_site_inventory;
set local role service_role;
create temporary table local_site_snapshot as
  select f.owner,f.phone,f.phone_session,a.pin,jsonb_build_object('defaults_revision',repeat('d',64),
    'installed',jsonb_build_array(jsonb_build_object('origin','https://installed.invalid','level','transaction',
      'since',to_char(clock_timestamp()-interval '1 day','YYYY-MM-DD"T"HH24:MI:SS"Z"'))),
    'grants',jsonb_build_array(jsonb_build_object('origin','https://local-only.invalid','grant_id','local-drive-grant',
      'level','everyday','duration','session','proof',jsonb_build_object('statement',concat_ws(chr(10),
        'org.lemma.browser.rules/site-grant/v1','local-drive-grant',f.owner::text,f.phone::text,'https://local-only.invalid',
        'general','session','local-drive-fixture',floor(extract(epoch from clock_timestamp()-interval '1 minute'))::bigint::text,
        floor(extract(epoch from clock_timestamp()+interval '5 minutes'))::bigint::text,repeat('d',64),''),
        'signature_base64','MAYCAQECAQI=','passkey_signature_base64','MAYCAQECAQI=',
        'approval_key_id',a.pin#>>'{siteGrant,approvalKeyId}'),
      '_site_grant_authority',jsonb_build_object('rulesKeyId',a.pin#>>'{siteGrant,rulesKeyId}',
        'approvalKeyId',a.pin#>>'{siteGrant,approvalKeyId}','approvalEnrollmentId',a.pin#>>'{siteGrant,approvalEnrollmentId}'))),
    '_site_inventory_authority',a.pin->'siteInventory') as body
  from site_access_test f cross join lateral (select public.life_phone_result_authority(f.owner,f.phone_session,:'inventory_command') as pin) a;
select life_test.ok(public.life_record_phone_result(owner,phone_session,:'inventory_command',pin->>'keyId',
  date_trunc('second',clock_timestamp()),'done',body,2,decode(repeat('bd',32),'hex'),decode('3006020101020102','hex')),
  'a signed full snapshot mirrors an installed origin and a local Drive grant through OS-L18') from local_site_snapshot;
reset role;
grant select on local_site_snapshot to authenticated,service_role;
select life_test.ok(not exists (select 1 from public.life_sites where origin='https://installed.invalid')
  and not exists (select 1 from lemma_life.site_access_requests),
  'the regression uses neither a Core installed-site seed nor a prior MCP site request');
set local role authenticated;
select life_test.ok(public.life_site_access_list(owner)->'sites' @> '[{"origin":"https://installed.invalid","level":"transaction"},
  {"origin":"https://local-only.invalid","source":"granted","duration":"session","grant_id":"local-drive-grant"}]',
  'web and iPad list the phone snapshot including a local session ID') from site_access_test;
select life_test.denies('insert into lemma_life.site_access_inventory(user_id) select owner from site_access_test');
select public.life_site_access_revoke(owner,'{"kind":"grant","grant_id":"local-drive-grant"}','web')->>'operation_id' as local_revoke
  from site_access_test \gset
reset role;
select d.command_id as local_revoke_command from lemma_life.site_access_revoke_deliveries d
  where d.operation_id=:'local_revoke' \gset
set local role authenticated;
select life_test.ok(public.life_phone_command(phone,:'local_revoke_command',1)->>'kind' = 'site-access-revoke',
  'the local Drive grant can be revoked from web') from site_access_test;
set local role service_role;
select life_test.ok(public.life_record_phone_result(owner,phone_session,:'local_revoke_command',pin->>'keyId',
  date_trunc('second',clock_timestamp()),'done',jsonb_build_object('operation_id',:'local_revoke','status','revoked'),
  2,decode(repeat('be',32),'hex'),decode('3006020101020102','hex')), 'the phone confirms the local grant revoke') from local_site_snapshot;
set local role authenticated;
select public.life_site_access_sync(owner,phone)->>'command_id' as replay_inventory_command from site_access_test \gset
select public.life_phone_command(phone,:'replay_inventory_command',1) from site_access_test;
set local role service_role;
select life_test.denies(format('select public.life_record_phone_result(%L,%L,%L,%L,date_trunc(''second'',clock_timestamp()),''done'',%L,2,%L,%L)',
  owner,phone_session,:'replay_inventory_command',pin->>'keyId',body::text,decode(repeat('bf',32),'hex'),decode('3006020101020102','hex')))
  from local_site_snapshot;
select life_test.ok(public.life_record_phone_result(owner,phone_session,:'replay_inventory_command',pin->>'keyId',
  date_trunc('second',clock_timestamp()),'done',jsonb_set(body,'{grants}','[]'),2,decode(repeat('c0',32),'hex'),decode('3006020101020102','hex')),
  'a fresh full snapshot cannot resurrect a revoked ID and can report an empty active store') from local_site_snapshot;

set local role service_role;
select public.life_mcp_request_access(owner,oauth_id,oauth_session,
  extract(epoch from clock_timestamp()+interval '5 minutes')::bigint,gen_random_uuid(),
  '{"op":"request","kind":"drive","task":"Site access relay fixture"}')#>>'{value,requestId}' as drive_request from site_access_test \gset
select life_test.ok(public.life_phone_decide_access(owner,phone,:'drive_request',true,browser),
  'approves a Drive session for site requests') from site_access_test;
select life_test.ok(public.life_mcp_admit(owner,oauth_id,oauth_session,
  extract(epoch from clock_timestamp()+interval '5 minutes')::bigint,admit_key,'browser_request_site',true,false)
  ->>'outcome' = 'allowed','admits the registered Life MCP tool') from site_access_test;
select life_test.ok(pg_temp.site_request(first_request,'https://reading.invalid') =
  jsonb_build_object('value',jsonb_build_object('request_id',first_request,'status','pending')),
  'queues a new site request and responds pending') from site_access_test;
select life_test.ok(pg_temp.site_request(first_request,'https://reading.invalid',repeat_key)#>>'{value,status}' = 'pending',
  'the same request ID returns pending without queuing again') from site_access_test;
select life_test.ok(pg_temp.site_request(first_request,'https://reading.invalid',mismatch_key,'Different request')#>>'{value,reason}' = 'invalid',
  'the same ID with different arguments cannot rewrite the request') from site_access_test;
select life_test.ok(pg_temp.site_request(duplicate_site_request,'https://reading.invalid')#>>'{value,status}' = 'pending',
  'queues a distinct request ID for the same origin') from site_access_test;
select life_test.ok(pg_temp.site_request(never_ask_request,'https://wallet.invalid')#>>'{value,status}' = 'pending',
  'defers the never-ask decision to the enrolled phone') from site_access_test;
select life_test.ok(pg_temp.site_request(timeout_request,'https://timeout.invalid')#>>'{value,status}' = 'pending',
  'queues a request whose phone can be offline') from site_access_test;
reset role;
select life_test.ok((select count(*) from lemma_life.site_access_requests r join site_access_test f on f.owner = r.user_id) = 4,
  'site request deduplication persists across HTTP call keys');
select life_test.ok((select count(*) from lemma_life.mcp_call_details d join site_access_test f
  on d.user_id = f.owner and d.request_key in (f.repeat_key,f.mismatch_key) where d.tool = 'browser_request_site') = 2,
  'the repeat and mismatched replay each have a gateway receipt');
select life_test.ok((select count(*) from realtime.messages m join lemma_life.site_access_requests r on (m.payload->>'id')::uuid = r.command_id
  where m.event='command_pending' and m.private) = 4,'site requests use the private OS-L18 wake');
select r.command_id as first_command from lemma_life.site_access_requests r join site_access_test f on f.first_request=r.request_id \gset
select r.command_id as duplicate_command from lemma_life.site_access_requests r join site_access_test f on f.duplicate_site_request=r.request_id \gset
select r.command_id as never_command from lemma_life.site_access_requests r join site_access_test f on f.never_ask_request=r.request_id \gset
set local role authenticated;
select life_test.claim('security-fixture');
select life_test.ok(public.life_phone_command(phone,:'first_command',1) @> jsonb_build_object(
  'kind','site-access-request','protocol_version',2,'session_id',browser,'args',jsonb_build_object('request_id',first_request,
    'origin','https://reading.invalid','level','everyday','reason','Review these sample notes')),
  'the ordinary versioned phone claim returns the v2 site command') from site_access_test;
select life_test.ok(public.life_phone_command(phone,:'duplicate_command',1)->>'kind' = 'site-access-request',
  'claims the second request through the same relay') from site_access_test;
select life_test.ok(public.life_phone_command(phone,:'never_command',1)->>'kind' = 'site-access-request',
  'claims the never-ask request through the same relay') from site_access_test;

set local role service_role;
create temp table site_access_authority as
  select public.life_phone_result_authority(owner,phone_session,:'first_command') as result from site_access_test;
select life_test.ok(result#>>'{siteGrant,approvalEnrollmentId}' is not null
  and result#>>'{siteGrant,rulesKeyId}' <> result#>>'{siteGrant,approvalKeyId}',
  'returns distinct enrolled keys and a pinned revision for proof verification') from site_access_authority;
select life_test.ok(public.life_record_phone_result(f.owner,f.phone_session,:'never_command',a.result->>'keyId',
  date_trunc('second',clock_timestamp()),'refused',jsonb_build_object('request_id',f.never_ask_request,'status','refused','reason','never-ask'),
  2,decode(repeat('aa',32),'hex'),decode('3006020101020102','hex')),
  'records a signed never-ask refusal without inserting a grant') from site_access_test f cross join site_access_authority a;
reset role;
select life_test.ok((select r.answer = jsonb_build_object('request_id',f.never_ask_request,'status','refused','reason','never-ask')
  and r.answered_at is not null from lemma_life.site_access_requests r join site_access_test f
  on (r.user_id,r.request_id) = (f.owner,f.never_ask_request)),
  'regression: a signed refusal commits its terminal answer without PL/pgSQL name ambiguity');
grant select on site_access_authority to service_role;

savepoint site_answer_paused;
update public.life_browser_sessions s set state = 'paused' from site_access_test f where (s.user_id,s.id) = (f.owner,f.browser);
set local role service_role;
select life_test.ok(pg_temp.site_request(never_ask_request,'https://wallet.invalid')#>>'{value,reason}' = 'never-ask',
  'a still-bound paused session can repeat its completed site request') from site_access_test;
select life_test.ok(pg_temp.site_answers()->'answers' @> jsonb_build_array(jsonb_build_object(
  'request_id',never_ask_request,'status','refused','reason','never-ask')),
  'the next read can collect the existing answer while paused') from site_access_test;
select life_test.ok(pg_temp.site_request(gen_random_uuid(),'https://new-request.invalid')->>'code' = 'paused',
  'a paused session cannot queue a new phone approval');
reset role;
rollback to site_answer_paused;
release savepoint site_answer_paused;
savepoint site_answer_handed_over;
update public.life_browser_sessions s set state = 'handed_over' from site_access_test f where (s.user_id,s.id) = (f.owner,f.browser);
set local role service_role;
select life_test.ok(pg_temp.site_request(never_ask_request,'https://wallet.invalid')#>>'{value,reason}' = 'never-ask',
  'a still-bound handed_over session can repeat its completed site request') from site_access_test;
select life_test.ok(pg_temp.site_answers()->'answers' @> jsonb_build_array(jsonb_build_object(
  'request_id',never_ask_request,'status','refused','reason','never-ask')),
  'the next read can collect the existing answer while handed_over') from site_access_test;
select life_test.ok(pg_temp.site_request(gen_random_uuid(),'https://new-request.invalid')->>'code' = 'handed_over',
  'a handed_over session cannot queue a new phone approval');
reset role;
rollback to site_answer_handed_over;
release savepoint site_answer_handed_over;

create temp table site_access_signed_result as
  select r.command_id,r.request_id,grant_ref, jsonb_build_object('request_id',r.request_id,'status','granted','level','read-only',
    'duration','until-revoked','grant_id',grant_ref,'proof',jsonb_build_object('statement',concat_ws(chr(10),
      'org.lemma.browser.rules/site-grant/v1',grant_ref,f.owner::text,f.phone::text,r.origin,'reference','until-revoked','',
      floor(extract(epoch from r.requested_at))::bigint::text,'253402300799',repeat('d',64),''),
      'signature_base64','MAYCAQECAQI=','passkey_signature_base64','MAYCAQECAQI=',
      'approval_key_id',a.result#>>'{siteGrant,approvalKeyId}'),'_site_grant_authority',jsonb_build_object(
      'rulesKeyId',a.result#>>'{siteGrant,rulesKeyId}','approvalKeyId',a.result#>>'{siteGrant,approvalKeyId}',
      'approvalEnrollmentId',a.result#>>'{siteGrant,approvalEnrollmentId}')) as body
  from lemma_life.site_access_requests r join site_access_test f on r.user_id=f.owner
  cross join site_access_authority a
  join (values (:'first_command'::uuid,'signed-first'),(:'duplicate_command'::uuid,'signed-duplicate')) grants(command_id,grant_ref)
    on grants.command_id = r.command_id;
grant select on site_access_signed_result to service_role;

create function pg_temp.record_grant(p_command uuid,p_body jsonb)
returns boolean language sql as $$
  select public.life_record_phone_result(f.owner,f.phone_session,p_command,a.result->>'keyId',
    date_trunc('second',clock_timestamp()),'done',p_body,2,decode(repeat('ab',32),'hex'),decode('3006020101020102','hex'))
  from site_access_test f cross join site_access_authority a
$$;
create function pg_temp.ack_revoke(p_command uuid,p_operation uuid,p_signed boolean default true)
returns boolean language sql as $$
  select public.life_record_phone_result(f.owner,f.phone_session,p_command,a.result->>'keyId',
    date_trunc('second',clock_timestamp()),'done',jsonb_build_object('operation_id',p_operation,'status','revoked'),2,
    decode(repeat('ac',32),'hex'), case when p_signed then decode('3006020101020102','hex') end)
  from site_access_test f cross join lateral (select public.life_phone_result_authority(f.owner,f.phone_session,p_command) as result) a
$$;
set local role authenticated;
select public.life_site_access_sync(owner,phone)->>'command_id' as delayed_inventory_command from site_access_test \gset
select public.life_phone_command(phone,:'delayed_inventory_command',1) from site_access_test;
select date_trunc('second',clock_timestamp())::text as delayed_inventory_completed \gset
set local role service_role;
select life_test.denies(format('select pg_temp.record_grant(%L,%L)',command_id,
  jsonb_set(body,'{_site_grant_authority,approvalEnrollmentId}',to_jsonb(gen_random_uuid()))::text))
  from site_access_signed_result where grant_ref='signed-first';
select life_test.denies(format('select pg_temp.record_grant(%L,%L)',command_id,
  jsonb_set(body,'{proof,statement}',to_jsonb(replace(body#>>'{proof,statement}','reading.invalid','tampered.invalid')))::text))
  from site_access_signed_result where grant_ref='signed-first';
select life_test.ok(pg_temp.record_grant(command_id,body),'commits a verified signed grant and its answer atomically')
  from site_access_signed_result order by grant_ref;
-- The earlier signed inventory is delivered after both new grant results.
select life_test.ok(public.life_record_phone_result(owner,phone_session,:'delayed_inventory_command',pin->>'keyId',
  :'delayed_inventory_completed'::timestamptz,'done',jsonb_set(body,'{grants}','[]'),2,
  decode(repeat('c1',32),'hex'),decode('3006020101020102','hex')),
  'a delayed inventory can commit without revoking grants first mirrored after it was requested') from local_site_snapshot;
reset role;
select life_test.ok((select count(*) from public.life_site_grants where origin='https://reading.invalid' and revoked_at is null) = 2,
  'regression: out-of-order inventory does not tombstone either newer active grant');
set local role authenticated;
select life_test.ok(public.life_site_access_list(owner)->'sites' @> '[{"origin":"https://reading.invalid","status":"active"}]',
  'the web list keeps the newer active phone grant after delayed inventory') from site_access_test;

savepoint retired_site_defaults;
select public.life_register_device_key(phone,'rules',:'rules_public_key',repeat('e',64)) from site_access_test;
select life_test.ok(not public.life_site_access_list(owner)->'sites' @> '[{"origin":"https://reading.invalid","status":"active"}]',
  'a phone defaults revision change hides grants signed against the previous revision') from site_access_test;
rollback to retired_site_defaults;
release savepoint retired_site_defaults;

savepoint retired_site_enrollment;
select public.life_revoke_device_keys(phone) from site_access_test;
select life_test.ok(not public.life_site_access_list(owner)->'sites' @> '[{"origin":"https://reading.invalid","status":"active"}]'
  and exists (select 1 from public.life_site_grants g where g.origin='https://reading.invalid' and g.signed_statement <> ''),
  'retiring the issuing enrollment hides active access and preserves signed evidence') from site_access_test;
rollback to retired_site_enrollment;
release savepoint retired_site_enrollment;
select public.life_site_access_sync(owner,phone)->>'command_id' as fresh_inventory_command from site_access_test \gset
select public.life_phone_command(phone,:'fresh_inventory_command',1) from site_access_test;
set local role service_role;
select life_test.ok(public.life_record_phone_result(owner,phone_session,:'fresh_inventory_command',pin->>'keyId',
  date_trunc('second',clock_timestamp()),'done',jsonb_set(body,'{grants}',(select jsonb_agg(
    (g.body - array['request_id','status']) || '{"origin":"https://reading.invalid"}'::jsonb) from site_access_signed_result g)),
  2,decode(repeat('c2',32),'hex'),decode('3006020101020102','hex')),
  'the next signed inventory can still mirror the same grant IDs after the stale inventory') from local_site_snapshot;
-- A site refusal must not erase applied actions from OS-L18's step audit.
reset role;
savepoint site_access_batch_audit;
update lemma_life.browser_bindings b set snapshot_ref = 'site-access-batch-fixture'
  from site_access_test f where (b.user_id,b.session_id) = (f.owner,f.browser);
select gen_random_uuid() as batch_site_key \gset
set local role service_role;
select public.life_browser_begin(owner,oauth_id,oauth_session,extract(epoch from clock_timestamp()+interval '5 minutes')::bigint,
  :'batch_site_key','browser_act','act',browser,'{"steps":[{"kind":"scroll","direction":"down","viewport_steps":1},
  {"kind":"scroll","direction":"up","viewport_steps":1}]}',20000)#>>'{command,command_id}' as batch_site_command
  from site_access_test \gset
set local role authenticated;
select life_test.ok(public.life_phone_command(phone,:'batch_site_command',1)->>'kind' = 'act',
  'the partial-action fixture uses the ordinary browser command') from site_access_test;
select date_trunc('second',clock_timestamp())::text as batch_site_completed \gset
set local role service_role;
select life_test.ok(public.life_record_phone_result(f.owner,f.phone_session,:'batch_site_command',a.result->>'keyId',
  :'batch_site_completed','done','{"kind":"steps","results":[{"step_index":0,"outcome":"applied"},
    {"step_index":1,"outcome":"refused","code":"denied"}],
    "site_refusal":{"origin":"https://reading.invalid","reason":"notListed"}}',
  2,decode(repeat('c3',32),'hex'),decode('3006020101020102','hex')),
  'stores the gateway-verified batch with both step outcomes and the site refusal')
  from site_access_test f cross join site_access_authority a;
select life_test.ok(public.life_browser_release(owner,oauth_id,oauth_session,
  extract(epoch from clock_timestamp()+interval '5 minutes')::bigint,:'batch_site_key',:'batch_site_completed',true)
  #>>'{value,payload,site_refusal,reason}' = 'notListed','releases the refusal metadata with the normal batch result') from site_access_test;
reset role;
select life_test.ok((select array_agg(r.outcome order by r.position) from lemma_life.mcp_browser_step_receipts r
  where r.request_key=:'batch_site_key') = array['applied','refused'],
  'regression: site refusal keeps the applied action in the existing per-step audit');
rollback to site_access_batch_audit;
release savepoint site_access_batch_audit;
set local role service_role;
select life_test.ok(pg_temp.site_request(first_request,'https://reading.invalid')#>'{value}' =
  jsonb_build_object('request_id',first_request,'status','granted','level','read-only','duration','until-revoked','grant_id','signed-first'),
  'the repeat returns the approved level and ID without proof material') from site_access_test;

reset role;
update lemma_life.site_access_requests r set deadline_at = clock_timestamp()-interval '1 second'
  from site_access_test f where (r.user_id,r.request_id)=(f.owner,f.timeout_request);
select lemma_life.sweep_site_access();
set local role service_role;
select pg_temp.site_answers()::text as site_answers \gset
select life_test.ok(:'site_answers'::jsonb->'answers' @> jsonb_build_array(
  jsonb_build_object('request_id',never_ask_request,'status','refused','reason','never-ask'),
  jsonb_build_object('request_id',timeout_request,'status','refused','reason','timeout')),
  'the next browser read poll sees exact refusal reasons, including an expired queue') from site_access_test;
select life_test.ok(pg_temp.site_answers() = '{"answers":[]}', 'the read delivery cursor advances once');
select life_test.ok(pg_temp.site_request(never_ask_request,'https://wallet.invalid')#>>'{value,reason}' = 'never-ask',
  'repeat requests recover the result even after browser read delivery') from site_access_test;

reset role;
select life_test.ok((select count(*) from public.life_site_grants g join site_access_test f on g.user_id = f.owner
  where g.origin='https://reading.invalid' and g.revoked_at is null and g.signed_statement <> '' and g.rules_signature <> '' and
    g.approval_signature <> '') = 2,'active grants retain the complete signed statements and both signatures');
select life_test.ok(not has_table_privilege('anon','public.life_site_grants','INSERT,UPDATE,DELETE,TRUNCATE')
  and not has_table_privilege('authenticated','public.life_site_grants','INSERT,UPDATE,DELETE,TRUNCATE')
  and not has_table_privilege('service_role','public.life_site_grants','INSERT'),
  'default Supabase grants do not permit direct browser writes or bypass the service recording transaction');
set local role anon;
select life_test.denies('select * from public.life_site_grants');
set local role authenticated;
select life_test.claim('other');
select life_test.ok((select count(*) from public.life_site_grants) = 0,'another first-party owner cannot read the grants');
select life_test.denies('select public.life_site_access_list(owner) from site_access_test');
select life_test.denies($sql$select public.life_site_access_revoke(life_test.id('other'),
  '{"kind":"grant","grant_id":"signed-first"}','web')$sql$,'22023');
select life_test.claim('security-fixture',true);
select life_test.ok((select count(*) from public.life_site_grants) = 0,'an OAuth token cannot read the owner grants');
select life_test.denies('select public.life_site_access_list(owner) from site_access_test');
select life_test.claim('security-fixture');
select life_test.ok((select count(*) from public.life_site_grants) = 3,'the first-party owner sees the phone-signed mirrors');
select life_test.denies('insert into public.life_site_grants(user_id) select owner from site_access_test');
select life_test.denies('update public.life_site_grants set revoked_at=null');
select life_test.denies('delete from public.life_site_grants');
select life_test.denies('truncate public.life_site_grants');
select life_test.denies($sql$select public.life_site_access_revoke(owner,'{"kind":"grant","grant_id":"signed-first","level":"everyday"}',
  'web') from site_access_test$sql$,'22023');
select life_test.ok((public.life_site_access_list(owner)->'sites') @> '[{"origin":"https://installed.invalid", "source":"installed",
  "level":"transaction","duration":"installed","grant_id":null,"status":"active"}]',
  'the owner list includes the installed level and source') from site_access_test;
select life_test.ok((select count(*) from jsonb_array_elements(public.life_site_access_list(owner)->'sites') s
  where s->>'origin' = 'https://reading.invalid') = 1,'the list has one row per granted origin') from site_access_test;

-- Retirement can also precede the first revoke, leaving no delivery to settle.
savepoint site_phone_retired_before_revoke;
select public.life_revoke_device_keys(phone) from site_access_test;
select life_test.ok(public.life_site_access_revoke(owner,'{"kind":"grant","grant_id":"signed-first"}','web')->>'status' = 'revoked',
  'a grant whose sole phone is already retired settles without an impossible delivery') from site_access_test;
select life_test.ok(not public.life_site_access_list(owner)->'sites' @> '[{"origin":"https://reading.invalid"}]',
  'regression: revoking after retirement cannot leave the site at Revoking forever') from site_access_test;
rollback to site_phone_retired_before_revoke;
release savepoint site_phone_retired_before_revoke;

-- Queue a normal read before the revoke to test wake reordering.
set local role service_role;
select public.life_browser_begin(owner,oauth_id,oauth_session,extract(epoch from clock_timestamp()+interval '5 minutes')::bigint,
  gen_random_uuid(),'browser_read','tabs',browser,'{}',20000)#>>'{command,command_id}' as normal_command from site_access_test \gset
set local role authenticated;
select set_config('lemma.source','mcp',true),set_config('lemma.tool','invented',true),set_config('lemma.summary','forged',true);
select public.life_site_access_revoke(owner,'{"kind":"grant","grant_id":"signed-first"}','web')::text as grant_revoke from site_access_test \gset
select life_test.ok(:'grant_revoke'::jsonb->>'status' = 'revoking' and public.life_site_access_revoke(owner,
  '{"kind":"grant","grant_id":"signed-first"}','ipad') = :'grant_revoke'::jsonb,
  'retrying a revoke returns the same pending operation') from site_access_test;
select life_test.ok(public.life_phone_command(phone,:'normal_command',1) is null,
  'unacknowledged revokes block an otherwise live next command claim') from site_access_test;
select life_test.ok(public.life_site_access_list(owner)->'sites' @> '[{"origin":"https://reading.invalid","status":"revoking"}]',
  'revoking remains durable in the next owner list') from site_access_test;

reset role;
select life_test.ok((select count(*) from public.life_site_grants g join site_access_test f on f.owner=g.user_id
  where g.origin='https://reading.invalid' and g.revoked_at is not null and g.revoked_from='web') = 2,
  'revoking a visible site tightens all grants for that origin, preserving the original source');
select life_test.ok(exists (select 1 from lemma_life.site_access_audit a join site_access_test f on f.owner=a.user_id
  where a.operation='revoke' and a.origin='https://reading.invalid' and
    (a.source,a.tool,a.summary,a.revoked_from)=('app','site_access_revoke','Revoke site access','web')),
  'a browser cannot forge command provenance via GUCs');
select d.command_id as revoke_a,r.id as operation_a from lemma_life.site_access_revocations r
  join lemma_life.site_access_revoke_deliveries d on (d.user_id,d.operation_id) = (r.user_id,r.id)
  join site_access_test f on f.owner=r.user_id where r.grant_id='signed-first' \gset
select d.command_id as revoke_b_before,r.id as operation_b from lemma_life.site_access_revocations r
  join lemma_life.site_access_revoke_deliveries d on (d.user_id,d.operation_id) = (r.user_id,r.id)
  join site_access_test f on f.owner=r.user_id where r.grant_id='signed-duplicate' \gset
update public.life_device_commands set issued_at=clock_timestamp()-interval '121 seconds',expires_at=clock_timestamp()-interval '1 second'
  where id=:'revoke_b_before';
select lemma_life.sweep_site_access();
select d.command_id as revoke_b from lemma_life.site_access_revocations r
  join lemma_life.site_access_revoke_deliveries d on (d.user_id,d.operation_id) = (r.user_id,r.id)
  join site_access_test f on f.owner=r.user_id where r.id=:'operation_b' \gset
select life_test.ok(:'revoke_b_before'::uuid <> :'revoke_b'::uuid,'offline command expiry queues a fresh command with the same operation ID');

set local role authenticated;
select life_test.ok(public.life_phone_command(phone,:'revoke_a',1) = jsonb_build_object('kind','site-access-revoke',
  'protocol_version',1,'command_id',:'revoke_a'::uuid,'device_id',phone,'correlation_id',:'operation_a',
  'issued_at',to_char(c.issued_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'),
  'expires_at',to_char(c.expires_at at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'),
  'args',jsonb_build_object('operation_id',:'operation_a','target',jsonb_build_object('kind','grant','grant_id','signed-first'),
    'revoked_from','web')),'phone gets the A5 sessionless revoke with the original provenance')
  from site_access_test f join public.life_device_commands c on c.id=:'revoke_a';
select life_test.ok(public.life_phone_command(phone,:'revoke_b_before',1) is null,
  'a superseded revoke cannot be claimed') from site_access_test;
select life_test.ok(public.life_phone_command(phone,:'revoke_b',1)#>>'{args,operation_id}' = :'operation_b',
  'retry retains the operation ID that the phone deduplicates') from site_access_test;

set local role service_role;
select life_test.ok(not pg_temp.ack_revoke(:'revoke_a',:'operation_a',false),'unsigned phone completion cannot clear a pending revoke');
select life_test.denies(format('select pg_temp.ack_revoke(%L,%L)',:'revoke_a',:'operation_b'),'22023');
select life_test.ok(pg_temp.ack_revoke(:'revoke_a',:'operation_a'),'accepts the exact signed phone acknowledgement');
set local role authenticated;
select life_test.ok(public.life_site_access_list(owner)->'sites' @> '[{"origin":"https://reading.invalid","status":"revoking"}]',
  'one acknowledgement does not clear the site while another signed grant is still pending') from site_access_test;
set local role service_role;
select life_test.ok(pg_temp.ack_revoke(:'revoke_b',:'operation_b'),'accepts the final signed acknowledgement for this origin');

set local role authenticated;
select life_test.ok(not public.life_site_access_list(owner)->'sites' @> '[{"origin":"https://reading.invalid"}]',
  'the row disappears only after all signed acknowledgements') from site_access_test;
-- A second enrolled phone has an ordinary live browser command before the revoke.
reset role;
insert into public.app_devices(user_id,id,device_key,platform,label)
  select owner,other_phone,:'replacement_public_key','android','Other site access fixture phone' from site_access_test;
set local role authenticated;
select public.life_register_device_key(other_phone,'device',:'replacement_public_key') from site_access_test;
select public.life_register_device_key(other_phone,'rules','p256v1:AmsX0fLhLEJH-Lzm5WOkQPJ3A32BLeszoPShOUXYmMKW',repeat('e',64))
  ->>'key_id' as other_site_rules_key from site_access_test \gset
reset role;
insert into public.life_browser_sessions(user_id,id,device_id,generation,mode,task,expires_at)
  select owner,other_browser,other_phone,0,'drive','Second site access fixture',clock_timestamp()+interval '12 minutes' from site_access_test;
set local role service_role;
select public.life_mcp_request_access(owner,oauth_id,oauth_session,
  extract(epoch from clock_timestamp()+interval '5 minutes')::bigint,gen_random_uuid(),
  '{"op":"request","kind":"drive","task":"Second site access fixture"}')#>>'{value,requestId}' as other_site_request from site_access_test \gset
select life_test.ok(public.life_phone_decide_access(owner,other_phone,:'other_site_request',true,other_browser),
  'the second phone has its own approved Drive session') from site_access_test;
select public.life_browser_begin(owner,oauth_id,oauth_session,extract(epoch from clock_timestamp()+interval '5 minutes')::bigint,
  gen_random_uuid(),'browser_read','tabs',other_browser,'{}',20000)#>>'{command,command_id}' as other_site_command from site_access_test \gset
reset role;
select life_test.ok((lemma_life.live_phone_command(owner,:'other_site_command')).id = :'other_site_command'::uuid,
  'the second phone command is live before installed access is revoked') from site_access_test;
set local role authenticated;
select public.life_site_access_revoke(owner,'{"kind":"installed","origin":"https://installed.invalid"}','ipad')::text
  as installed_revoke from site_access_test \gset
select life_test.ok(:'installed_revoke'::jsonb->>'status'='revoking'
  and public.life_site_access_list(owner)->'sites' @> '[{"origin":"https://installed.invalid","status":"revoking"}]',
  'an installed origin remains visible until the phone applies its block') from site_access_test;
select life_test.ok((select count(*) = 4 and bool_and(choice @> '{"decision":"blocked","browserScopedDecision":"blocked"}')
  from jsonb_array_elements(public.life_site_rules_snapshot(owner)->'targets') t,
    jsonb_array_elements(t->'permanent') choice where t->>'target' = 'https://installed.invalid'
    and choice->>'action' in ('account.change','delete','secret.fill.code','secret.fill.password')),
  'Saved rules show all four additional browser actions blocked after an installed revoke') from site_access_test;
reset role;
select life_test.ok((select count(*) from lemma_life.policy_edits e join site_access_test f on f.owner=e.user_id
  where e.target='https://installed.invalid' and e.target_kind='site' and e.decision='blocked' and e.applied and e.unsigned) = 12,
  'revoking an installed site adds a tightening across the rule classes');
select d.command_id as installed_command,r.id as installed_operation from lemma_life.site_access_revocations r
  join lemma_life.site_access_revoke_deliveries d on (d.user_id,d.operation_id) = (r.user_id,r.id)
  join site_access_test f on f.owner=r.user_id and d.phone_id=f.phone where r.origin='https://installed.invalid' \gset
select d.command_id as installed_other_command from lemma_life.site_access_revoke_deliveries d
  join site_access_test f on (f.owner,f.other_phone) = (d.user_id,d.phone_id) where d.operation_id=:'installed_operation' \gset
set local role authenticated;
select life_test.ok(public.life_phone_command(other_phone,:'other_site_command',1) is null,
  'the installed revoke blocks ordinary work on the second phone before it applies the block') from site_access_test;
select life_test.ok(public.life_phone_command(phone,:'installed_command',1)#>'{args,target}' =
  '{"kind":"installed","origin":"https://installed.invalid"}', 'installed revoke names its exact origin on the phone wire') from site_access_test;
set local role service_role;
select life_test.ok(pg_temp.ack_revoke(:'installed_command',:'installed_operation'),'accepts the phone confirmation for the installed block');
set local role authenticated;
select life_test.ok(public.life_site_access_list(owner)->'sites' @> '[{"origin":"https://installed.invalid","status":"revoking"}]'
  and public.life_phone_command(other_phone,:'other_site_command',1) is null,
  'one phone acknowledgement cannot clear the row or unblock another phone') from site_access_test;
savepoint retired_site_phone;
select public.life_revoke_device_keys(other_phone) from site_access_test;
select life_test.ok(not public.life_site_access_list(owner)->'sites' @> '[{"origin":"https://installed.invalid"}]',
  'retiring the unacknowledged phone settles its delivery after the other phone has confirmed') from site_access_test;
reset role;
select life_test.ok(exists (select 1 from lemma_life.site_access_revoke_deliveries d join site_access_test f
  on (d.user_id,d.phone_id) = (f.owner,f.other_phone) where d.operation_id=:'installed_operation'
  and d.retired_at is not null and d.confirmed_at is null and d.signature is null),
  'key retirement is recorded separately and never manufactures a phone signature');
set local role service_role;
select public.life_browser_begin(owner,oauth_id,oauth_session,extract(epoch from clock_timestamp()+interval '5 minutes')::bigint,
  gen_random_uuid(),'browser_read','tabs',browser,'{}',20000)#>>'{command,command_id}' as after_retirement_command from site_access_test \gset
set local role authenticated;
select life_test.ok(public.life_phone_command(phone,:'after_retirement_command',1)->>'kind' = 'tabs',
  'regression: the remaining phone can claim ordinary work after applying its installed block') from site_access_test;
rollback to retired_site_phone;
release savepoint retired_site_phone;
select life_test.ok(public.life_phone_command(other_phone,:'installed_other_command',1)->>'kind' = 'site-access-revoke',
  'the second phone receives the same installed origin operation') from site_access_test;
set local role service_role;
select life_test.ok(pg_temp.ack_revoke(:'installed_other_command',:'installed_operation'),'the second phone confirms its own signed delivery');
set local role authenticated;
select life_test.ok(not public.life_site_access_list(owner)->'sites' @> '[{"origin":"https://installed.invalid"}]',
  'an acknowledged installed block disappears from granted access') from site_access_test;
-- Restore through the existing verified rule-edit transaction, then revoke again.
reset role;
select pg_sleep(greatest(0,lemma_life.rule_proof_not_before(f.owner,k.id,s.started_at) - extract(epoch from clock_timestamp()))::double precision)
  from site_access_test f join public.life_device_keys k on (k.user_id,k.key_id) = (f.owner,:'other_site_rules_key')
  left join lemma_life.active_rule_session(f.owner) s on true;
set local role authenticated;
select public.life_site_rules_snapshot(owner)->>'revision' as restored_site_revision from site_access_test \gset
set local role service_role;
select life_test.ok(public.life_rule_record(owner,phone_session,:'other_site_rules_key',jsonb_build_object(
  'scope','permanent','targetKind','site','target','https://installed.invalid','action','read','decision','allow','revision',:'restored_site_revision'),
  jsonb_build_object('statement',concat_ws(chr(10),'org.lemma.browser.rules/policy-edit/v1',:'other_site_rules_key',owner,
    other_phone,lpad('1',64,'0'),repeat('e',64),'site','https://installed.invalid','read','permanent','blocked','allow',
    floor(extract(epoch from clock_timestamp())),ceil(extract(epoch from clock_timestamp()+interval '1 minute')),''),
    'signature','fixture verified by gateway'))->>'applied' = 'true','a verified phone edit can restore installed access') from site_access_test;
set local role authenticated;
select life_test.ok(public.life_site_access_list(owner)->'sites' @> '[{"origin":"https://installed.invalid","status":"active"}]',
  'a restored installed origin returns to the web list') from site_access_test;
select public.life_site_access_revoke(owner,'{"kind":"installed","origin":"https://installed.invalid"}','web')::text as restored_revoke
  from site_access_test \gset
select life_test.ok(:'restored_revoke'::jsonb->>'status' = 'revoking'
  and :'restored_revoke'::jsonb->>'operation_id' <> :'installed_operation',
  'revoking restored access creates a fresh operation instead of reusing a completed receipt');
reset role;
select life_test.ok(lemma_life.rule_choice(owner,'site','https://installed.invalid','read',null)->>'decision' = 'blocked',
  'a second revoke tightens the restored rule before delivery') from site_access_test;
select life_test.ok((select count(*) from lemma_life.site_access_revoke_deliveries d
  where d.operation_id = (:'restored_revoke'::jsonb->>'operation_id')::uuid and d.confirmed_at is null) = 2,
  'a restored origin queues a fresh revoke to both phones');
set local role authenticated;
select life_test.ok(public.life_security_audit(owner,null,null,'browser') @> '[{"operation":"request","site_access":{"origin":"https://wallet.invalid"}},
  {"operation":"refusal","site_access":{"origin":"https://wallet.invalid"}},
  {"operation":"grant","site_access":{"origin":"https://reading.invalid","level":"read-only"}},
  {"operation":"revoke","site_access":{"origin":"https://installed.invalid","source":"ipad"}}]',
  'What it saw contains requests, grants, refusals and revokes without exposing the request reason') from site_access_test;
rollback;
\echo OS-L38 signed site access, owner scope, revoke provenance, durable relay and audit passed
