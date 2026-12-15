-- Run after the add-on Browser safety migration and the shared security fixture.
begin;
create temp table safety_sessions as
  select f.*,s.mode,s.scope,gen_random_uuid() as browser,gen_random_uuid() as access_request,gen_random_uuid() as access_grant,
    '99000000-0000-4000-8000-000000000001'::uuid as phone
  from life_test.security_chat f cross join (values ('drive','life.browser'),('watch','life.watch'),('lookup','life.lookup')) s(mode,scope);
grant select on safety_sessions to service_role,authenticated;
insert into public.life_access_requests(user_id,id,client_id,scope,requested_seconds,generation,created_at,deadline_at,decision,decided_at)
  select owner,access_request,(chat->>'client')::uuid,scope,900,0,now(),now()+interval '10 minutes','approved',clock_timestamp()
  from safety_sessions;
insert into public.life_grants(user_id,id,request_id,client_id,scope,generation,issued_at,expires_at)
  select owner,access_grant,access_request,(chat->>'client')::uuid,scope,0,now(),now()+interval '15 minutes' from safety_sessions;
insert into public.life_browser_sessions(user_id,id,device_id,generation,mode,client_id,task,state,expires_at)
  select owner,browser,phone,0,mode,(chat->>'client')::uuid,'Fixture browser safety','active',now()+interval '5 minutes'
  from safety_sessions;
insert into lemma_life.browser_attachment_versions(user_id,session_id,version)
  select owner,browser,1 from safety_sessions;
insert into lemma_life.browser_bindings(user_id,session_id,client_id,scope,grant_id,attachment_version,snapshot_ref,snapshot_targets)
  select owner,browser,(chat->>'client')::uuid,scope,access_grant,1,'fixture-snapshot','{"e1":"e42"}'
  from safety_sessions;

-- OS-L40 is applied by the suite before the OS-L28 fixtures. Register a real
-- separate public key; cryptographic signatures are exercised by the Node
-- A18 interoperability tests, while this fixture tests the SQL trust boundary.
create temp table safety_approval(kind text primary key,receipt jsonb not null);
grant select,insert on safety_approval to authenticated,service_role;
insert into public.app_devices(user_id,id,device_key,platform,label)
  select owner,'99000000-0000-4000-8000-000000000009','fixture-only-other-approval-device','android','Other fixture'
  from safety_sessions where mode = 'drive';
set local role authenticated;
select life_test.claim('security-fixture');
insert into safety_approval select 'drive',public.register_app_device_approval(s.phone,d.device_key,
  'p256v1:A7c09cQzHL0kSPy8Sa5SXzjagEYtPyTv7JkHXS2lAJJw',1)
  from safety_sessions s join public.app_devices d on (d.user_id,d.id) = (s.owner,s.phone) where s.mode = 'drive';
insert into safety_approval select 'other',public.register_app_device_approval('99000000-0000-4000-8000-000000000009',
  'fixture-only-other-approval-device','p256v1:A7c09cQzHL0kSPy8Sa5SXzjagEYtPyTv7JkHXS2lAJJw',1);
select life_test.denies($sql$select public.life_browser_approval_authority(
  gen_random_uuid(),gen_random_uuid(),gen_random_uuid())$sql$);
reset role;

-- The edge crypto tests cover the raw signed frame. The SQL fixture submits only
-- the digest, signature and digested nonce that it passes after verification.
create function pg_temp.safety_approval_marker(p_kind text,p_index integer default 0)
returns jsonb language plpgsql as $$
declare
  enrolled jsonb := (select receipt from safety_approval where kind = 'drive');
  issued bigint := floor(extract(epoch from clock_timestamp())*1000)::bigint;
  nonce_digest text := encode(sha256(uuid_send(gen_random_uuid())),'hex');
begin
  return jsonb_build_object('step_index',p_index,'event','approved_with_passkey','origin','https://catalogue.invalid',
    'approval',jsonb_build_object('enrollment_id',enrolled->>'enrollment_id',
      'key_id',lemma_life.compressed_p256_key_id(decode(translate(substr(enrolled->>'approval_key',8),'-_','+/'),'base64')),
      'frame_sha256',encode(sha256(convert_to(coalesce(p_kind,'order') || ':' || nonce_digest,'UTF8')),'hex'),
      'nonce_sha256',nonce_digest,'issued_at_ms',issued,'signature_der_base64','MAYCAQECAQI='));
end
$$;

create function pg_temp.safety_begin(p_mode text,p_key uuid,p_step jsonb,p_wait_ms integer default 20000)
returns jsonb language sql as $$
  select public.life_browser_begin(owner,(chat->>'oauth')::uuid,(chat->>'session')::uuid,
    extract(epoch from now()+interval '2 minutes')::bigint,p_key,'browser_act','act',browser,
    jsonb_build_object('steps',jsonb_build_array(p_step)),p_wait_ms)
  from safety_sessions where mode = p_mode
$$;
create function pg_temp.safety_release(p_key uuid)
returns jsonb language sql as $$
  select public.life_browser_release(owner,(chat->>'oauth')::uuid,(chat->>'session')::uuid,
    extract(epoch from now()+interval '2 minutes')::bigint,p_key,
    (public.life_browser_poll(owner,p_key)#>>'{result,completed_at}')::timestamptz,true)
  from safety_sessions where mode = 'drive'
$$;
create function pg_temp.safety_next()
returns jsonb language sql as $$
  select public.life_browser_begin(owner,(chat->>'oauth')::uuid,(chat->>'session')::uuid,
    extract(epoch from now()+interval '8 minutes')::bigint,gen_random_uuid(),'browser_read','next',browser,'{}',20000)
  from safety_sessions where mode = 'drive'
$$;
create function pg_temp.safety_snapshot()
returns void language sql as $$
  update lemma_life.browser_bindings b set snapshot_ref = 'fixture-snapshot',snapshot_targets = '{"e1":"e42"}'
    from safety_sessions f where f.mode = 'drive' and (b.user_id,b.session_id) = (f.owner,f.browser)
$$;
create function pg_temp.complete_safety(p_key uuid,p_status text,p_payload jsonb,p_use_legacy boolean default false,p_signed_at timestamptz default null)
returns boolean language plpgsql as $$
declare
  fixture record;
begin
  select s.owner,s.phone,c.command_id,o.session_id,d.key_id,command.status into strict fixture
    from safety_sessions s join lemma_life.browser_calls c on (c.user_id,c.request_key) = (s.owner,p_key)
    join public.life_device_commands command on (command.user_id,command.id) = (c.user_id,c.command_id)
    join life_test.owners o on o.id = s.owner
    join public.life_device_keys d on (d.user_id,d.app_device_id,d.purpose) = (s.owner,s.phone,'device')
    where s.mode = 'drive';
  perform life_test.claim('security-fixture');
  if fixture.status = 'queued' and public.life_phone_command(fixture.phone,fixture.command_id,1) is null then return false; end if;
  if fixture.status not in ('queued','claimed','done') then return false; end if;
  if not p_use_legacy and (p_payload ?| array['audit','payment'] or p_payload->'results'->-1->>'outcome' in
    ('code_waiting','passkey_required','filled','declined','expired','your_turn_payment')) then
    return public.life_browser_record_safety_result(fixture.owner,fixture.session_id,fixture.command_id,fixture.key_id,
      coalesce(p_signed_at,date_trunc('second',clock_timestamp())),p_status,p_payload,2,
      sha256(convert_to(p_payload::text,'UTF8')),decode('3006020101020102','hex'));
  end if;
  return public.life_record_phone_result(fixture.owner,fixture.session_id,fixture.command_id,fixture.key_id,
    coalesce(p_signed_at,date_trunc('second',clock_timestamp())),p_status,p_payload,2,
    sha256(convert_to(p_payload::text,'UTF8')),decode('3006020101020102','hex'));
end
$$;

select gen_random_uuid() as watch_key,gen_random_uuid() as lookup_key,gen_random_uuid() as code_key,
  gen_random_uuid() as password_key,gen_random_uuid() as disabled_key,gen_random_uuid() as stopped_key,
  gen_random_uuid() as stopped_payment_key \gset
set local role service_role;
select life_test.ok(pg_temp.safety_begin('watch',:'watch_key',
  '{"kind":"secure_fill","target_ref":"e1","fill_kind":"code"}') = '{"code":"denied"}',
  'Watch rejects secure fill with a valid Watch grant and bound snapshot');
select life_test.ok(pg_temp.safety_begin('lookup',:'lookup_key',
  '{"kind":"secure_fill","target_ref":"e1","fill_kind":"password"}') = '{"code":"expired"}',
  'Lookup cannot use the supervised act queue');
reset role;
select life_test.ok(not exists (select 1 from public.life_device_commands where correlation_id in (:'watch_key',:'lookup_key')),
  'refusing secure fill outside Drive queues nothing');

create function pg_temp.safety_roundtrip(p_status text,p_outcome text,p_kind text,p_event text default null)
returns void language plpgsql as $$
declare
  request uuid := gen_random_uuid();
  step jsonb := case when p_kind is null then '{"kind":"click","target_ref":"e1"}'::jsonb
    else jsonb_build_object('kind','secure_fill','target_ref','e1','fill_kind',p_kind) end;
  payload jsonb := jsonb_build_object('kind','steps','results',jsonb_build_array(jsonb_build_object('step_index',0,'outcome',p_outcome)));
  released jsonb;
begin
  perform pg_temp.safety_snapshot();
  perform life_test.ok(pg_temp.safety_begin('drive',request,step)#>'{command,args,steps,0}' =
    jsonb_set(step,'{target_ref}','"e42"'),'Drive resolves the field alias and keeps the typed action');
  if p_event is not null then
    payload := payload || jsonb_build_object('audit',case when p_event = 'approved_with_passkey'
      then jsonb_build_array(pg_temp.safety_approval_marker(null)) else jsonb_build_array(jsonb_build_object(
        'step_index',0,'event',p_event,'origin','https://catalogue.invalid')) ||
        case when p_outcome = 'filled' then jsonb_build_array(pg_temp.safety_approval_marker(p_kind)) else '[]'::jsonb end end);
  end if;
  perform life_test.ok(pg_temp.complete_safety(request,p_status,payload),'Drive signed result retains its original batch outcome');
  perform life_test.ok(exists (select 1 from lemma_life.mcp_browser_safety_receipts
    where request_key = request and event is not null) = (p_event is not null),
    'the owner evidence commits with the signed receipt before chat release');
  if p_outcome = 'filled' or p_event = 'approved_with_passkey' then
    perform life_test.ok((select public.life_browser_approval_authority(s.owner,request,(a.receipt->>'enrollment_id')::uuid)->>'approval_key'
      = a.receipt->>'approval_key' from safety_sessions s cross join safety_approval a where s.mode = 'drive' and a.kind = 'drive'),
      'the service resolves the separate key through the queued owner and device');
    perform life_test.ok((select public.life_browser_approval_authority(gen_random_uuid(),request,(receipt->>'enrollment_id')::uuid)
      = '{}'::jsonb from safety_approval where kind = 'drive'),'another owner cannot resolve the proof key');
    perform life_test.ok((select public.life_browser_approval_authority(s.owner,request,(a.receipt->>'enrollment_id')::uuid)
      = '{}'::jsonb from safety_sessions s cross join safety_approval a where s.mode = 'drive' and a.kind = 'other'),
      'an enrollment for another device is not the queued approval authority');
  end if;
  released := pg_temp.safety_release(request);
  perform life_test.ok(coalesce(released#>>'{value,status}',released->>'code') = p_status and
    coalesce(released#>'{value,payload}',released#>'{details,payload}') = payload - array['audit','payment'],
    'release returns only the bound step statuses');
  perform life_test.ok(exists (select 1 from lemma_life.mcp_browser_safety_receipts
    where request_key = request and outcome = p_outcome and event is not distinct from p_event),
    'the signed safety status and any owner event are journalled');
  if p_outcome = 'filled' or p_event = 'approved_with_passkey' then
    perform life_test.ok(exists (select 1 from lemma_life.mcp_browser_safety_receipts saved,
      jsonb_array_elements(payload->'audit') marker where saved.request_key = request
        and marker->>'event' = 'approved_with_passkey'
        and saved.approval_proof = (marker->'approval') - array['nonce_sha256','issued_at_ms']
        and saved.approval_nonce_sha256 = marker#>>'{approval,nonce_sha256}'
        and saved.approval_public_key = (select receipt->>'approval_key' from safety_approval where kind = 'drive')),
      'the private receipt keeps the frame digest, signature and key without raw review data');
    delete from public.life_device_commands where id = (select command_id from lemma_life.browser_calls where request_key = request);
    perform life_test.ok(exists (select 1 from lemma_life.mcp_browser_safety_receipts
      where request_key = request and approval_proof is not null),'per-use proof survives short-lived queue cleanup');
  end if;
  if p_status = 'waiting_for_owner' then
    perform life_test.ok((select c.status = 'claimed' and not exists (select 1 from public.life_device_results r where r.command_id = c.id)
      from public.life_device_commands c where c.correlation_id = request::text), 'a signed wait keeps the original claim open');
    perform life_test.ok(pg_temp.safety_next() = '{"code":"waiting_for_owner"}', 'next can observe a pending owner without consuming it');
    perform life_test.ok(pg_temp.safety_begin('drive',gen_random_uuid(),step) = '{"code":"waiting_for_owner"}',
      'another act cannot redo the pending step');
    update lemma_life.browser_owner_waits set claim_until = clock_timestamp()-interval '90 seconds' where request_key = request;
    if p_kind = 'code' then
      payload := '{"kind":"steps","results":[{"step_index":0,"outcome":"filled"}]}'::jsonb || jsonb_build_object('audit',jsonb_build_array(
        jsonb_build_object('step_index',0,'event','code_filled','origin','https://catalogue.invalid'),pg_temp.safety_approval_marker('code')));
    else
      payload := '{"kind":"steps","results":[{"step_index":0,"outcome":"applied"}]}'::jsonb;
      perform life_test.ok(not pg_temp.complete_safety(request,'done',payload,true),'a wait cannot be settled by an ordinary applied receipt');
      payload := payload || jsonb_build_object('audit',jsonb_build_array(pg_temp.safety_approval_marker(null)));
    end if;
    perform life_test.ok(pg_temp.complete_safety(request,'done',payload),'the original signed claim settles after the chat has returned');
    perform life_test.ok(pg_temp.complete_safety(request,'done',payload,false,
      (select date_trunc('second',r.completed_at) from public.life_device_results r join public.life_device_commands c
        on (r.user_id,r.command_id) = (c.user_id,c.id) where c.correlation_id = request::text)),'an identical terminal retry succeeds');
    perform life_test.ok(not pg_temp.complete_safety(request,'refused','{"kind":"steps","results":[{"step_index":0,"outcome":"declined"}]}'),
      'a conflicting terminal cannot replace the first');
    perform life_test.ok(pg_temp.safety_next()#>'{value,payload}' = payload-'audit','next returns the value-free completion once');
    perform life_test.ok((select delivered_at is not null from lemma_life.browser_owner_waits where request_key = request)
      and exists (select 1 from lemma_life.mcp_browser_safety_receipts where request_key = request and event = 'approved_with_passkey'),
      'a late approval is journalled before the next read');
  end if;
end
$$;
-- BUG2133: the original phone settles a released owner wait after Pause or takeover.
savepoint bug_2133;
select gen_random_uuid() as late_fill_key \gset
select pg_temp.safety_snapshot();
create temp table late_fill as
  select s.owner,o.session_id as auth_session,s.phone,s.browser,k.key_id,k.public_key,
    :'late_fill_key'::uuid as request,
    (pg_temp.safety_begin('drive',:'late_fill_key','{"kind":"secure_fill","target_ref":"e1","fill_kind":"code"}')
      #>>'{command,command_id}')::uuid as command
  from safety_sessions s join life_test.owners o on o.id = s.owner
  join public.life_device_keys k on (k.user_id,k.app_device_id,k.purpose) = (s.owner,s.phone,'device') and k.revoked_at is null
  where s.mode = 'drive';
select life_test.claim('security-fixture');
select life_test.ok(public.life_phone_command(phone,command,1) is not null,'the original phone claims the fill') from late_fill;

update public.life_browser_sessions s set state = 'handed_over' from late_fill f where (s.user_id,s.id) = (f.owner,f.browser);
select life_test.ok(public.life_phone_result_authority(owner,auth_session,command)#>>'{command,command_id}' = command::text,
  'an unreleased claim still has result authority after takeover') from late_fill;
update public.life_browser_sessions s set state = 'active' from late_fill f where (s.user_id,s.id) = (f.owner,f.browser);
select life_test.ok(pg_temp.safety_release(request) = '{"code":"waiting_for_owner"}',
  'the HTTP cutoff releases the secure fill while its phone claim is pending') from late_fill;

create function pg_temp.check_late_fill(p_state text)
returns void language plpgsql as $$
declare
  f late_fill;
  authority jsonb;
  payload jsonb;
begin
  select * into strict f from late_fill;
  update public.life_browser_sessions set state = p_state where (user_id,id) = (f.owner,f.browser);
  authority := public.life_phone_result_authority(f.owner,f.auth_session,f.command);
  perform life_test.ok(authority#>>'{command,command_id}' = f.command::text and authority#>>'{command,device_id}' = f.phone::text
    and authority->>'keyId' = f.key_id and authority->>'publicKey' = encode(f.public_key,'hex'),
    'released owner-wait result authority in ' || p_state);
  perform life_test.ok((lemma_life.live_phone_command(f.owner,f.command,false)).id is null,
    'releasing the call prevents new phone work in ' || p_state);
  perform life_test.ok(public.life_phone_result_authority(f.owner,f.auth_session,f.request) is null
    and (select public.life_phone_result_authority(o.id,o.session_id,f.command) is null
      and public.life_phone_result_authority(f.owner,o.session_id,f.command) is null from life_test.owners o where o.name = 'other'),
    'result authority binds the command, owner and phone login');
  payload := '{"kind":"steps","results":[{"step_index":0,"outcome":"filled"}]}'::jsonb || jsonb_build_object('audit',
    jsonb_build_array(jsonb_build_object('step_index',0,'event','code_filled','origin','https://catalogue.invalid'),
      pg_temp.safety_approval_marker('code')));
  perform life_test.ok(not public.life_browser_record_safety_result(f.owner,f.auth_session,f.command,'other-phone-key',
    date_trunc('second',clock_timestamp()),'done',payload,2,sha256(convert_to(payload::text,'UTF8')),decode('3006020101020102','hex'))
    and not public.life_browser_record_safety_result(f.owner,f.auth_session,f.command,f.key_id,
    date_trunc('second',clock_timestamp()),'done',payload,2,sha256(convert_to(payload::text,'UTF8')),decode('00','hex')),
    'a different phone key or malformed signature cannot settle the fill');
  perform life_test.ok(pg_temp.complete_safety(f.request,'done',payload),'store the completed owner fill in ' || p_state);
  perform life_test.ok((select state = p_state from public.life_browser_sessions where (user_id,id) = (f.owner,f.browser)),
    'receiving the result preserves the session state');
  update public.life_browser_sessions set state = 'active' where (user_id,id) = (f.owner,f.browser);
  perform life_test.ok(pg_temp.safety_next()#>'{value,payload}' = payload - 'audit','chat sees the completed fill on its next active read');
end
$$;

savepoint pending_fill;
select pg_temp.check_late_fill('active');
rollback to pending_fill;
select pg_temp.check_late_fill('paused');
rollback to pending_fill;
select pg_temp.check_late_fill('handed_over');
rollback to pending_fill;

update public.life_device_commands c set issued_at = issued_at - interval '1 minute',expires_at = clock_timestamp() - interval '1 millisecond'
  from late_fill f where (c.user_id,c.id) = (f.owner,f.command);
select life_test.ok(public.life_phone_result_authority(owner,auth_session,command) is null,'an expired command loses result authority') from late_fill;
rollback to pending_fill;
update public.life_browser_sessions s set started_at = started_at - interval '1 minute',expires_at = clock_timestamp() - interval '1 millisecond'
  from late_fill f where (s.user_id,s.id) = (f.owner,f.browser);
select life_test.ok(public.life_phone_result_authority(owner,auth_session,command) is null,'an expired session loses result authority') from late_fill;
rollback to pending_fill;
set local role authenticated;
select public.life_security_stop(owner) from safety_sessions where mode = 'drive';
reset role;
select life_test.ok(public.life_phone_result_authority(owner,auth_session,command) is null,'Stop ends the released fill authority') from late_fill;
rollback to bug_2133;
release savepoint bug_2133;

select pg_temp.safety_roundtrip('waiting_for_owner','passkey_required',null);
select pg_temp.safety_roundtrip('waiting_for_owner','code_waiting','code');
select pg_temp.safety_roundtrip('done','filled','code','code_filled');
select pg_temp.safety_roundtrip('done','filled','password','password_filled');
select pg_temp.safety_roundtrip('refused','declined','code');
select pg_temp.safety_roundtrip('refused','expired','password');
select pg_temp.safety_roundtrip('done','applied',null,'approved_with_passkey');

-- The poll and release can see different signed waits with the same wire timestamp.
do $$
declare
  f record;
  request uuid := gen_random_uuid();
  polled jsonb;
  released jsonb;
  sms jsonb := '{"kind":"steps","results":[{"step_index":0,"outcome":"code_waiting"}]}';
  passkey jsonb := '{"kind":"steps","results":[{"step_index":0,"outcome":"passkey_required"}]}';
  declined jsonb := '{"kind":"steps","results":[{"step_index":0,"outcome":"declined"}]}';
begin
  select * into strict f from safety_sessions where mode = 'drive';
  perform pg_temp.safety_snapshot();
  perform life_test.ok(pg_temp.safety_begin('drive',request,'{"kind":"secure_fill","target_ref":"e1","fill_kind":"code"}') ? 'command',
    'queue the SMS fill');
  perform life_test.ok(pg_temp.complete_safety(request,'waiting_for_owner',sms),'record the SMS wait');
  polled := public.life_browser_poll(f.owner,request)->'result';
  perform life_test.ok(polled->'payload' = sms,'the relay polls the initial signed wait');
  perform life_test.ok(pg_temp.complete_safety(request,'waiting_for_owner',passkey,false,(polled->>'completed_at')::timestamptz),
    'record the passkey wait in the same UTC second');
  released := public.life_browser_release(f.owner,(f.chat->>'oauth')::uuid,(f.chat->>'session')::uuid,
    extract(epoch from now()+interval '2 minutes')::bigint,request,(polled->>'completed_at')::timestamptz,true);
  perform life_test.ok(released = jsonb_build_object('code','waiting_for_owner','details',
    jsonb_build_object('session',f.browser,'untrusted',true,'payload',passkey)), 'release audits and returns the latest signed wait');
  perform life_test.ok(pg_temp.complete_safety(request,'refused',declined),'the phone can still settle the original claim');
  perform life_test.ok(pg_temp.safety_next()#>'{details,payload}' = declined,'next delivers the terminal decision');
  perform life_test.ok((select delivered_at is not null from lemma_life.browser_owner_waits where request_key = request),
    'the terminal decision is marked delivered');
end
$$;

-- If the native timeout races delivery, expiry is visible without inventing an approval or reissuing the click.
do $$
declare
  request uuid := gen_random_uuid();
  command uuid;
begin
  perform pg_temp.safety_snapshot();
  command := (pg_temp.safety_begin('drive',request,'{"kind":"click","target_ref":"e1"}')#>>'{command,command_id}')::uuid;
  perform life_test.ok(pg_temp.complete_safety(request,'waiting_for_owner',
    '{"kind":"steps","results":[{"step_index":0,"outcome":"passkey_required"}]}'),'phone starts the passkey wait');
  perform life_test.ok(pg_temp.safety_release(request)->>'code' = 'waiting_for_owner','chat receives the signed initial wait');
  update lemma_life.browser_owner_waits set claim_until = clock_timestamp()-interval '2 minutes',
    owner_until = clock_timestamp()-interval '1 second' where request_key = request;
  delete from public.life_device_commands where id = command;
  perform life_test.ok(pg_temp.safety_next()#>'{details,payload,results}' = '[{"step_index":0,"outcome":"expired"}]',
    'the passkey wait expires once even after the short-lived command is purged');
  perform life_test.ok(not exists (select 1 from lemma_life.mcp_browser_safety_receipts
    where request_key = request and event is not null),'expiry creates no fill or approval');
end
$$;

-- When the chat cuts off before the first signed status, a real claimed action can still settle.
do $$
declare
  f record;
  queued jsonb;
  request uuid;
  result jsonb;
  reason text;
begin
  select * into strict f from safety_sessions where mode = 'drive';
  foreach reason in array array['declined','expired'] loop
    request := gen_random_uuid();
    perform pg_temp.safety_snapshot();
    queued := public.life_browser_begin(f.owner,(f.chat->>'oauth')::uuid,(f.chat->>'session')::uuid,
      extract(epoch from now()+interval '8 minutes')::bigint,request,'browser_act','act',f.browser,
      '{"steps":[{"kind":"secure_fill","target_ref":"e1","fill_kind":"code"}]}',20000)->'command';
    perform life_test.ok((queued->>'expires_at')::timestamptz - (queued->>'issued_at')::timestamptz > interval '4 minutes',
      'SMS retrieval has its bounded five-minute window');
    perform life_test.claim('security-fixture');
    perform life_test.ok(public.life_phone_command(f.phone,(queued->>'command_id')::uuid,1) is not null,'the phone claims the command once');
    perform life_test.ok(pg_temp.safety_release(request) = '{"code":"waiting_for_owner"}','the chat cutoff preserves a real secure-fill claim');
    perform life_test.ok(public.life_phone_command(f.phone,(queued->>'command_id')::uuid,1) is null,'released work cannot be claimed again');
    update lemma_life.browser_owner_waits set claim_until = clock_timestamp()-interval '1 minute' where request_key = request;
    result := jsonb_build_object('kind','steps','results',jsonb_build_array(jsonb_build_object('step_index',0,'outcome',reason)));
    perform life_test.ok(pg_temp.complete_safety(request,'refused',result),'a later owner cancellation or expiry closes the claim');
    perform life_test.ok(pg_temp.safety_next()#>'{details,payload}' = result,'the chat can read the late terminal reason');
  end loop;
end
$$;

-- An ordinary timed-out claim may report a safety result until its replacement is queued.
do $$
declare
  f record;
  request uuid := gen_random_uuid();
  replacement uuid := gen_random_uuid();
  command uuid;
  read_result jsonb;
  step jsonb := '{"kind":"click","target_ref":"e1"}';
begin
  select * into strict f from safety_sessions where mode = 'drive';
  perform pg_temp.safety_snapshot();
  command := (pg_temp.safety_begin('drive',request,step)#>>'{command,command_id}')::uuid;
  perform life_test.claim('security-fixture');
  perform life_test.ok(public.life_phone_command(f.phone,command,1) is not null,'claim the ordinary click');
  perform life_test.ok(public.life_browser_release(f.owner,(f.chat->>'oauth')::uuid,(f.chat->>'session')::uuid,
    extract(epoch from now()+interval '2 minutes')::bigint,request,null,true) = '{"code":"needs_phone"}',
    'an ordinary click with no signed wait reports the cutoff');
  perform life_test.ok((select status = 'claimed' from public.life_device_commands where id = command),
    'the original phone can still report a signed safety result');
  update public.life_browser_sessions set state = 'paused' where (user_id,id) = (f.owner,f.browser);
  perform life_test.ok(public.life_phone_result_authority(f.owner,(select session_id from life_test.owners where id = f.owner),command) is null,
    'a released ordinary click that returned needs_phone has no result authority during Pause');
  update public.life_browser_sessions set state = 'active' where (user_id,id) = (f.owner,f.browser);
  read_result := pg_temp.safety_next();
  perform life_test.ok(read_result->>'code' is distinct from 'waiting_for_owner','next does not report an unobserved owner wait');
  if read_result ? 'command' then perform pg_temp.safety_release((read_result#>>'{command,correlation_id}')::uuid); end if;
  perform pg_temp.safety_snapshot();
  perform life_test.ok(pg_temp.safety_begin('drive',replacement,step) ? 'command','a fresh act can replace the timed-out click');
  perform life_test.ok((select status = 'cancelled' from public.life_device_commands where id = command) and
    public.life_phone_result_authority(f.owner,(select session_id from life_test.owners where id = f.owner),command) is null,
    'the replaced claim can no longer report a result');
  perform pg_temp.safety_release(replacement);
end
$$;


-- A matching enrollment ID in the receipt must still belong to the queued
-- device. This case would pass if the device join were accidentally removed.
do $$
declare
  request uuid := gen_random_uuid();
  other_enrollment uuid := (select (receipt->>'enrollment_id')::uuid from safety_approval where kind = 'other');
  marker jsonb;
  payload jsonb;
begin
  perform pg_temp.safety_snapshot();
  perform life_test.ok(pg_temp.safety_begin('drive',request,
    '{"kind":"secure_fill","target_ref":"e1","fill_kind":"code"}') ? 'command','queue a device-binding regression');
  marker := jsonb_set(pg_temp.safety_approval_marker('code'),'{approval,enrollment_id}',to_jsonb(other_enrollment::text));
  payload := jsonb_build_object('kind','steps','results','[{"step_index":0,"outcome":"filled"}]'::jsonb,
    'audit',jsonb_build_array('{"step_index":0,"event":"code_filled","origin":"https://catalogue.invalid"}'::jsonb,marker));
  perform life_test.ok(not pg_temp.complete_safety(request,'done',
    jsonb_set(payload,'{audit,1}',jsonb_set(pg_temp.safety_approval_marker('code'),'{approval,issued_at_ms}','0'))),
    'a per-use signature predating its queued command cannot enter the journal');
  perform life_test.ok(not pg_temp.complete_safety(request,'done',
    jsonb_set(jsonb_set(payload,'{audit,1}',pg_temp.safety_approval_marker('code')),
      '{audit,0,performed_at}','"2001-01-01T00:00:00Z"')),
    'a signed step time predating the queued command cannot enter the journal');
  perform life_test.ok(not pg_temp.complete_safety(request,'done',payload),'reject a signed wrong-device receipt');
  perform life_test.ok((select public.life_browser_approval_authority(owner,request,other_enrollment) = '{}'::jsonb
    from safety_sessions where mode = 'drive'),'a named enrollment still must belong to the queued device');
  perform life_test.ok(not exists (select 1 from public.life_device_results d join lemma_life.browser_calls b
    on (d.user_id,d.command_id) = (b.user_id,b.command_id) where b.request_key = request),
    'a wrong-device proof rolls back the signed result as well as its journal');
  perform life_test.ok(not exists (select 1 from lemma_life.mcp_browser_safety_receipts where request_key = request
    and approval_proof is not null),'the owner audit never labels the wrong device proof approved');
end
$$;

select life_test.denies($sql$update lemma_life.mcp_browser_safety_receipts
  set approval_proof = jsonb_set(approval_proof,'{signature_der_base64}','null'::jsonb)
  where approval_proof is not null$sql$,'23514');
select life_test.denies($sql$update lemma_life.mcp_browser_safety_receipts
  set approval_proof = approval_proof || '{"frame_json":"raw approval frame"}'::jsonb
  where approval_proof is not null$sql$,'23514');

-- Replaying exactly the same proof in another queued result cannot create a
-- second approval. The original completed fill and proof remain in the audit.
do $$
declare
  first_request uuid := gen_random_uuid();
  second_request uuid := gen_random_uuid();
  request uuid;
  marker jsonb;
  payload jsonb;
begin
  foreach request in array array[first_request,second_request] loop
    perform pg_temp.safety_snapshot();
    perform life_test.ok(pg_temp.safety_begin('drive',request,
      '{"kind":"secure_fill","target_ref":"e1","fill_kind":"code"}') ? 'command','queue a proof-replay regression');
    if request = first_request then
      marker := pg_temp.safety_approval_marker('code');
      payload := jsonb_build_object('kind','steps','results','[{"step_index":0,"outcome":"filled"}]'::jsonb,
    'audit',jsonb_build_array('{"step_index":0,"event":"code_filled","origin":"https://catalogue.invalid"}'::jsonb,marker));
      perform life_test.ok(pg_temp.complete_safety(request,'done',payload),'store the signed fixture receipt');
      perform life_test.ok(pg_temp.safety_release(request)#>>'{value,status}' = 'done','consume the first per-use proof');
    else
      perform life_test.ok(not pg_temp.complete_safety(request,'done',payload),'refuse a replayed per-use proof at ingestion');
      perform life_test.ok(not exists (select 1 from public.life_device_results d join lemma_life.browser_calls b
        on (d.user_id,d.command_id) = (b.user_id,b.command_id) where b.request_key = request),
        'a replay leaves no partially stored result');
    end if;
  end loop;
  perform life_test.ok((select count(*) = 1 from lemma_life.mcp_browser_safety_receipts
    where approval_key_id = marker#>>'{approval,key_id}'
      and approval_nonce_sha256 = marker#>>'{approval,nonce_sha256}'),
    'only the original approval remains, with no duplicate receipt');
end
$$;


-- A signed, completed batch can report a fill and a site refusal on different steps.
do $$
declare
  f record;
  request uuid;
  command uuid;
  payload jsonb;
  released jsonb;
  late boolean;
  refusal jsonb := '{"origin":"https://reading.invalid","reason":"notListed"}';
begin
  select * into strict f from safety_sessions where mode = 'drive';
  foreach late in array array[false,true] loop
    request := gen_random_uuid();
    perform pg_temp.safety_snapshot();
    command := (public.life_browser_begin(f.owner,(f.chat->>'oauth')::uuid,(f.chat->>'session')::uuid,
      extract(epoch from now()+interval '2 minutes')::bigint,request,'browser_act','act',f.browser,
      '{"steps":[{"kind":"secure_fill","target_ref":"e1","fill_kind":"code"},{"kind":"click","target_ref":"e1"}]}',
      20000)#>>'{command,command_id}')::uuid;
    perform life_test.ok(public.life_phone_command(f.phone,command,1) is not null,'claim the mixed site refusal batch');
    if late then
      perform life_test.ok(pg_temp.safety_release(request)->>'code' = 'waiting_for_owner','the owner is still filling');
    end if;
    payload := jsonb_build_object('kind','steps','site_refusal',refusal,'results',
      '[{"step_index":0,"outcome":"filled"},{"step_index":1,"outcome":"refused","code":"denied"}]'::jsonb,
      'audit',jsonb_build_array('{"step_index":0,"event":"code_filled","origin":"https://catalogue.invalid"}'::jsonb,
        pg_temp.safety_approval_marker('code')));
    perform life_test.ok(pg_temp.complete_safety(request,'done',payload),'store the fill proof and site refusal atomically');
    released := case when late then pg_temp.safety_next() else pg_temp.safety_release(request) end;
    perform life_test.ok(released#>'{value,payload,site_refusal}' = refusal
      and released#>>'{value,payload,results,0,outcome}' = 'filled' and released#>>'{value,payload,results,1,outcome}' = 'refused'
      and not (released#>'{value,payload}' ? 'audit'), 'release the reason and indexed outcomes without approval evidence');
    perform life_test.ok((select count(*) = 2 from lemma_life.mcp_browser_safety_receipts
      where request_key = request and event in ('approved_with_passkey','code_filled')), 'keep both owner audit records');
  end loop;
end
$$;

-- An owner touch or stale target can interrupt after a successful fill. Keep
-- its proof and owner event while the remaining steps stay unreported.
do $$
declare
  status text;
  request uuid;
  payload jsonb;
begin
  foreach status in array array['paused','stale_ref','refused','handed_over','waiting_for_owner'] loop
    request := gen_random_uuid();
    perform pg_temp.safety_snapshot();
    perform life_test.ok((select public.life_browser_begin(owner,(chat->>'oauth')::uuid,(chat->>'session')::uuid,
      extract(epoch from now()+interval '2 minutes')::bigint,request,'browser_act','act',browser,
      '{"steps":[{"kind":"secure_fill","target_ref":"e1","fill_kind":"code"},{"kind":"click","target_ref":"e1"}]}',20000) ? 'command'
      from safety_sessions where mode = 'drive'),'queue a mixed safety batch');
    payload := jsonb_build_object('kind','steps','results','[{"step_index":0,"outcome":"filled"}]'::jsonb,
      'audit',jsonb_build_array('{"step_index":0,"event":"code_filled","origin":"https://catalogue.invalid"}'::jsonb,
        pg_temp.safety_approval_marker('code')));
    perform life_test.ok(pg_temp.complete_safety(request,status,payload),'post an interrupted signed prefix');
    perform life_test.ok(pg_temp.safety_release(request)->>'code' = status,'retain the coarse interruption result');
    perform life_test.ok(exists (select 1 from lemma_life.mcp_browser_safety_receipts where request_key = request
      and event = 'approved_with_passkey' and approval_proof is not null),'retain the completed fill proof before interruption');
  end loop;
end
$$;

-- The ordinary prefix must also survive when the phone pauses before reaching
-- any secure fill, in both the old and extended interruption envelopes.
do $$
declare
  request uuid;
  payload jsonb;
  prefix jsonb := '[{"step_index":0,"outcome":"applied"}]'::jsonb;
begin
  for payload in select jsonb_build_object('kind','steps','results',prefix)
    union all select jsonb_build_object('reason','owner_required','results',prefix)
  loop
    request := gen_random_uuid();
    perform pg_temp.safety_snapshot();
    perform life_test.ok((select public.life_browser_begin(owner,(chat->>'oauth')::uuid,(chat->>'session')::uuid,
      extract(epoch from now()+interval '2 minutes')::bigint,request,'browser_act','act',browser,
      '{"steps":[{"kind":"click","target_ref":"e1"},{"kind":"secure_fill","target_ref":"e1","fill_kind":"code"}]}',20000) ? 'command'
      from safety_sessions where mode = 'drive'),'queue an ordinary prefix followed by a secure fill');
    perform life_test.ok(pg_temp.complete_safety(request,'paused',payload),'post the paused prefix');
    perform life_test.ok(pg_temp.safety_release(request)#>'{details,payload,results}' = prefix,
      'release retains the completed ordinary prefix');
    perform life_test.ok(exists (select 1 from lemma_life.mcp_browser_step_receipts
      where request_key = request and position = 1 and outcome = 'applied'),'journal the completed ordinary step');
    perform life_test.ok(exists (select 1 from lemma_life.mcp_browser_safety_receipts
      where request_key = request and position = 2 and outcome = 'unreported' and event is null),
      'the pending secure fill is never labelled filled or approved');
  end loop;
end
$$;

-- The legacy store is service-only too, but can't authorize a safety release
-- without the atomic evidence rows. A receipt with valid crypto uses that route.
do $$
declare
  request uuid := gen_random_uuid();
  payload jsonb;
begin
  perform pg_temp.safety_snapshot();
  perform life_test.ok(pg_temp.safety_begin('drive',request,
    '{"kind":"secure_fill","target_ref":"e1","fill_kind":"code"}') ? 'command','queue the safety write boundary case');
  payload := jsonb_build_object('kind','steps','results','[{"step_index":0,"outcome":"filled"}]'::jsonb,
    'audit',jsonb_build_array('{"step_index":0,"event":"code_filled","origin":"https://catalogue.invalid"}'::jsonb,
      pg_temp.safety_approval_marker('code')));
  perform life_test.ok(pg_temp.complete_safety(request,'done',payload,true),'stage a result without an owner audit');
  perform life_test.ok(pg_temp.safety_release(request) = '{"code":"refused"}','release requires the atomic journal');
  perform life_test.ok(not exists (select 1 from lemma_life.mcp_browser_safety_receipts
    where request_key = request and event is not null),'an unchecked legacy write creates no owner event');
end
$$;

-- The wait returns before owner confirmation. An expired command or losing its
-- arguments cannot erase an authenticated decision for the live Drive attachment.
do $$
declare
  request uuid;
  owner uuid := (select s.owner from safety_sessions s where s.mode = 'drive');
  auth_session uuid := (select o.session_id from life_test.owners o where o.id = owner);
  command uuid;
  authority jsonb;
  outcome text;
  waiting jsonb := '{"kind":"steps","results":[{"step_index":0,"outcome":"your_turn_payment"}],
    "payment":{"step_index":0,"origin":"https://catalogue.invalid"}}';
  confirmation jsonb;
  signed_at timestamptz;
  signature bytea := decode('3006020101020102','hex');
begin
  foreach outcome in array array['paid','cancelled'] loop
    request := gen_random_uuid();
    perform pg_temp.safety_snapshot();
    perform life_test.ok(pg_temp.safety_begin('drive',request,'{"kind":"click","target_ref":"e1"}') ? 'command','queue a payment step');
    perform life_test.ok(pg_temp.complete_safety(request,'handed_over',waiting),'atomically store the signed payment handover');
    perform life_test.ok(pg_temp.safety_release(request) = jsonb_build_object('code','handed_over','details',
      jsonb_build_object('session',(select browser from safety_sessions s where s.mode = 'drive'),'payload',waiting-'payment','untrusted',true)),
      'the chat gets the waiting reason with no private payment evidence');
    perform life_test.ok(not exists (select 1 from lemma_life.mcp_browser_safety_receipts
      where request_key = request and event = 'paid_in_upi_app'),'handing over creates no paid entry');
    perform life_test.ok(pg_temp.safety_begin('drive',gen_random_uuid(),'{"kind":"click","target_ref":"e1"}') = '{"code":"handed_over"}',
      'the owner has control while the payment is pending');
    select command_id into strict command from lemma_life.browser_calls b where b.request_key = request;
    update public.life_device_commands set args = '{}',issued_at = issued_at - interval '1 minute',
      expires_at = clock_timestamp() - interval '1 millisecond' where id = command;
    authority := public.life_browser_payment_authority(owner,auth_session,command);
    perform life_test.ok(authority#>'{command,step_index}' = '0'::jsonb and authority#>>'{command,kind}' = 'payment_completion'
      and public.life_browser_payment_authority(owner,(select session_id from life_test.owners where name = 'other'),command) is null,
      'a late confirmation gets only the original owner, device, command and step context');
    confirmation := jsonb_build_object('kind','payment_completion','step_index',0,'outcome',outcome);
    signed_at := date_trunc('second',clock_timestamp());
    perform life_test.ok(not public.life_browser_record_payment(owner,auth_session,command,authority->>'keyId',signed_at,
      'done',confirmation || '{"step_index":1}'::jsonb,(authority->>'version')::bigint,sha256('wrong step'::bytea),signature),
      'the owner receipt cannot change the pending step');
    perform life_test.ok(public.life_browser_record_payment(owner,auth_session,command,authority->>'keyId',signed_at,
      'done',confirmation,(authority->>'version')::bigint,sha256(convert_to(confirmation::text,'UTF8')),signature),
      'accept the signed owner decision after the chat release and command expiry');
    perform life_test.ok(public.life_browser_record_payment(owner,auth_session,command,authority->>'keyId',signed_at,
      'done',confirmation,(authority->>'version')::bigint,sha256(convert_to(confirmation::text,'UTF8')),signature),
      'the exact owner decision is idempotent');
    perform life_test.ok(not public.life_browser_record_payment(owner,auth_session,command,authority->>'keyId',signed_at,
      'done',confirmation || jsonb_build_object('outcome',case when outcome = 'paid' then 'cancelled' else 'paid' end),
      (authority->>'version')::bigint,sha256('contradictory retry'::bytea),signature),'a second decision cannot change the first');
    perform life_test.ok((select count(*) from lemma_life.mcp_browser_safety_receipts
      where request_key = request and event = 'paid_in_upi_app' and origin = 'https://catalogue.invalid') =
      case when outcome = 'paid' then 1 else 0 end,'only owner-confirmed payment creates one paid entry for its original site');
    perform life_test.ok((select s.state = 'handed_over' from public.life_browser_sessions s
      where s.id = (select browser from safety_sessions where mode = 'drive')),
      'recording the payment decision leaves the owner in control');
    -- The fake phone resumes independently, as in the owner's Give back action.
    update public.life_browser_sessions set state = 'active',pause_reason = null
      where id = (select browser from safety_sessions where mode = 'drive');
  end loop;
end
$$;

-- A payment handover can finish the batch after the chat has returned a wait.
do $$
declare
  f record;
  request uuid := gen_random_uuid();
  progress jsonb := '{"kind":"steps","results":[{"step_index":0,"outcome":"passkey_required"}]}';
  result jsonb := '{"kind":"steps","results":[{"step_index":0,"outcome":"applied"},
    {"step_index":1,"outcome":"your_turn_payment"}],"payment":{"step_index":1,"origin":"https://catalogue.invalid"}}';
begin
  select * into strict f from safety_sessions where mode = 'drive';
  perform pg_temp.safety_snapshot();
  perform life_test.ok(public.life_browser_begin(f.owner,(f.chat->>'oauth')::uuid,(f.chat->>'session')::uuid,
    extract(epoch from now()+interval '2 minutes')::bigint,request,'browser_act','act',f.browser,
    '{"steps":[{"kind":"click","target_ref":"e1"},{"kind":"click","target_ref":"e1"}]}',20000) ? 'command',
    'queue a Drive batch that needs owner approval before payment');
  perform life_test.ok(pg_temp.complete_safety(request,'waiting_for_owner',progress),'store the signed passkey wait');
  perform life_test.ok(pg_temp.safety_release(request)#>'{details,payload}' = progress,'the original call reports the wait');
  result := result || jsonb_build_object('audit',jsonb_build_array(pg_temp.safety_approval_marker(null)));
  perform life_test.ok(pg_temp.complete_safety(request,'handed_over',result),'store the later signed payment handover');
  perform life_test.ok(pg_temp.safety_next() = jsonb_build_object('code','handed_over','details',
    jsonb_build_object('session',f.browser,'payload',result-array['audit','payment'],'untrusted',true)),
    'next delivers the indexed payment handover after a passkey wait');
  perform life_test.ok(pg_temp.safety_next() = '{"code":"handed_over"}',
    'a second call reports owner control without replaying the statuses or queueing work');
  delete from lemma_life.browser_payment_handovers where request_key = request;
  update public.life_browser_sessions set state = 'active',pause_reason = null where id = f.browser;
end
$$;

-- A phone can publish the handover on either side of the final poll and release.
do $$
declare
  f record;
  request uuid;
  command uuid;
  receipt_before_release boolean;
  step_kind text;
  result jsonb := '{"kind":"steps","results":[{"step_index":0,"outcome":"your_turn_payment"}],
    "payment":{"step_index":0,"origin":"https://catalogue.invalid"}}';
begin
  select * into strict f from safety_sessions where mode = 'drive';
  for receipt_before_release,step_kind in select * from (values (true,'click'),(false,'click'),(true,'scroll'),(false,'scroll')) as timing(first,kind) loop
    request := gen_random_uuid();
    perform pg_temp.safety_snapshot();
    -- Use the public RPC's shortest chat window for the elapsed-deadline case.
    command := (pg_temp.safety_begin('drive',request,case when step_kind = 'scroll'
      then '{"kind":"scroll","direction":"down","viewport_steps":1}'::jsonb
      else '{"kind":"click","target_ref":"e1"}'::jsonb end,
      case when step_kind = 'scroll' and not receipt_before_release then 1000 else 20000 end)#>>'{command,command_id}')::uuid;
    perform life_test.claim('security-fixture');
    perform life_test.ok(public.life_phone_command(f.phone,command,1) is not null,'claim the payment step');
    if receipt_before_release then
      perform life_test.ok(pg_temp.complete_safety(request,'handed_over',result),'record payment after the final poll');
    elsif step_kind = 'scroll' then
      perform pg_sleep_until(claim_until + interval '100 milliseconds') from lemma_life.browser_owner_waits where request_key = request;
    end if;
    perform public.life_browser_release(f.owner,(f.chat->>'oauth')::uuid,(f.chat->>'session')::uuid,
      extract(epoch from now()+interval '2 minutes')::bigint,request,null,true);
    if not receipt_before_release then
      perform life_test.ok(pg_temp.complete_safety(request,'handed_over',result),'record payment after the chat deadline');
    end if;
    perform life_test.ok(pg_temp.safety_next()#>'{details,payload}' = result-'payment',
      'next picks up a signed payment handover missed at the final poll');
    perform life_test.ok(pg_temp.safety_next() = '{"code":"handed_over"}',
      'reading the payment status keeps Drive handed over');
    delete from lemma_life.browser_payment_handovers where request_key = request;
    update public.life_browser_sessions set state = 'active',pause_reason = null where id = f.browser;
  end loop;
end
$$;

-- Claim and release recheck global settings if the owner tightens after enqueue.
select pg_temp.safety_snapshot();
select life_test.ok(pg_temp.safety_begin('drive',:'code_key',
  '{"kind":"secure_fill","target_ref":"e1","fill_kind":"code"}') ? 'command','queue a code fill before turning off SMS codes');
select pg_temp.safety_snapshot();
select life_test.ok(pg_temp.safety_begin('drive',:'password_key',
  '{"kind":"secure_fill","target_ref":"e1","fill_kind":"password"}') ? 'command','queue a password fill before turning it off');
select life_test.ok(pg_temp.complete_safety(:'password_key','done',jsonb_build_object(
  'kind','steps','results','[{"step_index":0,"outcome":"filled"}]'::jsonb,
  'audit',jsonb_build_array('{"step_index":0,"event":"password_filled","origin":"https://catalogue.invalid"}'::jsonb,
    pg_temp.safety_approval_marker('password')))),
  'the phone reported a filled password before tightening');
update public.life_device_commands set args = '{}' where correlation_id = :'password_key';
set local role authenticated;
select life_test.claim('security-fixture');
select life_test.ok(public.life_site_rule_tighten(owner,jsonb_build_object('revision',public.life_site_rules_snapshot(owner)->>'revision',
  'targetKind','group','target','_browser_safety','scope','permanent','action','secret.fill.code','decision','blocked'))->>'applied' = 'true',
  'the owner can disable SMS codes') from safety_sessions where mode = 'drive';
select life_test.ok(public.life_site_rule_tighten(owner,jsonb_build_object('revision',public.life_site_rules_snapshot(owner)->>'revision',
  'targetKind','group','target','_browser_safety','scope','permanent','action','secret.fill.password','decision','blocked'))->>'applied' = 'true',
  'the owner can disable passwords') from safety_sessions where mode = 'drive';
reset role;
select life_test.ok(not pg_temp.complete_safety(:'code_key','waiting_for_owner','{"kind":"steps","results":[{"step_index":0,"outcome":"code_waiting"}]}'),
  'turning off SMS codes cancels a queued fill before phone claim');
select life_test.ok((select status = 'cancelled' from public.life_device_commands where correlation_id = :'code_key'),
  'the now-disabled SMS command is cancelled');
select life_test.ok(pg_temp.safety_release(:'password_key') = '{"code":"refused"}',
  'turning off passwords suppresses an in-flight fill response');
select life_test.ok(exists (select 1 from lemma_life.mcp_browser_safety_receipts where request_key = :'password_key' and event = 'password_filled'),
  'an already-completed fill is retained for owner audit when its chat release is blocked');
select pg_temp.safety_snapshot();
select life_test.ok(pg_temp.safety_begin('drive',:'disabled_key',
  '{"kind":"secure_fill","target_ref":"e1","fill_kind":"code"}') = '{"code":"refused"}',
  'disabling a fill kind prevents further enqueue');

set local role authenticated;
select life_test.claim('security-fixture');
select life_test.ok(public.life_security_audit(owner,null,null,'browser_act') @> '[
  {"event":"code_filled","origin":"https://catalogue.invalid"},
  {"event":"password_filled","origin":"https://catalogue.invalid"},
  {"event":"approved_with_passkey","origin":"https://catalogue.invalid"},
  {"event":"paid_in_upi_app","origin":"https://catalogue.invalid"}]',
  'the owner audit exposes site and time for the four safety events') from safety_sessions where mode = 'drive';
select life_test.ok(not exists (select 1 from safety_sessions s,
  jsonb_array_elements(public.life_security_audit(s.owner,null,null,'browser_act')) as line(receipt)
  where s.mode = 'drive' and receipt ? 'event' and
    (receipt->>'at' is null or receipt - array['id','at','client','tool','operation','outcome','session','event','origin'] <> '{}'::jsonb)),
  'safety event rows expose only their date, site and fixed metadata');
select life_test.denies($sql$select * from lemma_life.mcp_browser_safety_receipts$sql$);
reset role;

select pg_temp.safety_snapshot();
select life_test.ok(pg_temp.safety_begin('drive',:'stopped_key','{"kind":"click","target_ref":"e1"}') ? 'command',
  'queue a passkey-guarded step before Stop');
select pg_temp.safety_snapshot();
select life_test.ok(pg_temp.safety_begin('drive',:'stopped_payment_key','{"kind":"click","target_ref":"e1"}') ? 'command',
  'queue a payment step before Stop');
select life_test.ok(pg_temp.complete_safety(:'stopped_key','waiting_for_owner',
  '{"kind":"steps","results":[{"step_index":0,"outcome":"passkey_required"}]}'),'phone posts a safety result before Stop');
select life_test.ok(pg_temp.complete_safety(:'stopped_payment_key','handed_over',
  '{"kind":"steps","results":[{"step_index":0,"outcome":"your_turn_payment"}],"payment":{"step_index":0,"origin":"https://catalogue.invalid"}}'),
  'the original owner payment handover is still pending');
set local role authenticated;
select life_test.claim('security-fixture');
select public.life_security_stop(owner) from safety_sessions where mode = 'drive';
reset role;
select life_test.ok(pg_temp.safety_release(:'stopped_key') = '{"code":"expired"}',
  'Stop prevents release of a safety result that was already posted');
select life_test.ok(not pg_temp.complete_safety(:'stopped_key','refused','{"kind":"steps","results":[{"step_index":0,"outcome":"declined"}]}'),
  'Stop invalidates the original waiting claim before a late owner receipt can be stored');
select life_test.ok(public.life_browser_payment_authority(b.user_id,o.session_id,b.command_id) is null,
  'Stop also ends pending payment confirmation authority')
from lemma_life.browser_calls b join life_test.owners o on o.id = b.user_id where b.request_key = :'stopped_payment_key';
update lemma_life.mcp_browser_safety_receipts set created_at = now()-interval '181 days';
select lemma_life.purge_mcp_step_receipts();
select life_test.ok(not exists (select 1 from lemma_life.mcp_browser_safety_receipts),
  'safety event rows use the existing 180-day step receipt retention');
rollback;
\echo OS-L28 browser safety queue, signed release, owner audit and tightening passed
