-- Run after the add-on Browser safety migration and the shared security fixture.
begin;
create temp table safety_sessions as
  select f.*,s.mode,s.scope,gen_random_uuid() as browser,
    '99000000-0000-4000-8000-000000000001'::uuid as phone
  from life_test.security_chat f cross join (values ('drive','life.browser'),('watch','life.watch'),('lookup','life.lookup')) s(mode,scope);
grant select on safety_sessions to service_role,authenticated;
with approved as (
  insert into public.life_access_requests(user_id,client_id,scope,requested_seconds,generation,created_at,deadline_at,decision,decided_at)
    select owner,(chat->>'client')::uuid,scope,900,0,now(),now()+interval '10 minutes','approved',clock_timestamp()
    from safety_sessions
  returning user_id,id,client_id,scope
)
insert into public.life_grants(user_id,request_id,client_id,scope,generation,issued_at,expires_at)
  select user_id,id,client_id,scope,0,now(),now()+interval '15 minutes' from approved;
insert into public.life_browser_sessions(user_id,id,device_id,generation,mode,client_id,task,state,expires_at)
  select owner,browser,phone,0,mode,(chat->>'client')::uuid,'Fixture browser safety','active',now()+interval '5 minutes'
  from safety_sessions;
insert into lemma_life.browser_attachment_versions(user_id,session_id,version)
  select owner,browser,1 from safety_sessions;
insert into lemma_life.browser_bindings(user_id,session_id,client_id,scope,grant_id,attachment_version,snapshot_ref,snapshot_targets)
  select f.owner,f.browser,g.client_id,f.scope,g.id,1,'fixture-snapshot','{"e1":"field-fixture"}'
  from safety_sessions f join public.life_grants g on (g.user_id,g.scope) = (f.owner,f.scope);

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

create function pg_temp.approval_json(p_value jsonb)
returns text language plpgsql immutable as $$
declare rendered text;
begin
  if jsonb_typeof(p_value) = 'object' then
    select '{' || coalesce(string_agg(to_json(key)::text || ':' || pg_temp.approval_json(value),','
      order by key collate "C"),'') || '}' into rendered from jsonb_each(p_value);
  elsif jsonb_typeof(p_value) = 'array' then
    select '[' || coalesce(string_agg(pg_temp.approval_json(value),',' order by position),'') || ']'
      into rendered from jsonb_array_elements(p_value) with ordinality a(value,position);
  else rendered := p_value::text;
  end if;
  return rendered;
end
$$;
create function pg_temp.safety_approval_marker(p_kind text,p_index integer default 0)
returns jsonb language plpgsql as $$
declare
  enrolled jsonb := (select receipt from safety_approval where kind = 'drive');
  issued bigint := floor(extract(epoch from clock_timestamp())*1000)::bigint;
  native_step text := replace(gen_random_uuid()::text,'-','');
  summary jsonb;
  frame text;
begin
  summary := jsonb_build_object('sessionId','fixture-native-session','stepId',native_step,'tabId','t1',
    'origin','https://catalogue.invalid','element',jsonb_build_object('ref','e1','snapshotId','12345:1'),
    'action',case when p_kind is null then 'order' else 'secret.fill.' || p_kind end,
    'details',case when p_kind = 'code' then jsonb_build_object('sender','VM-FIXTURE','receivedAtMs',issued-1000)
      when p_kind = 'password' then '{}'::jsonb else
      '{"items":["Fixture item"],"total":"INR 1.00","paymentLabel":"UPI","deliveryLabel":"Fixture"}'::jsonb end);
  frame := pg_temp.approval_json(jsonb_build_object('type','lemma.browser.step-approval','version',1,
    'issuedAtMs',issued,'expiresAtMs',issued+60000,'nonce',native_step,'summary',summary,
    'summarySha256',encode(sha256(convert_to(pg_temp.approval_json(summary),'UTF8')),'hex')));
  return jsonb_build_object('step_index',p_index,'event','approved_with_passkey','origin','https://catalogue.invalid',
    'approval',jsonb_build_object('enrollment_id',enrolled->>'enrollment_id',
      'key_id',lemma_life.compressed_p256_key_id(decode(translate(substr(enrolled->>'approval_key',8),'-_','+/'),'base64')),
      'frame_json',frame,'signature_der_base64','MAYCAQECAQI='));
end
$$;

create function pg_temp.safety_begin(p_mode text,p_key uuid,p_step jsonb)
returns jsonb language sql as $$
  select public.life_browser_begin(owner,(chat->>'oauth')::uuid,(chat->>'session')::uuid,
    extract(epoch from now()+interval '2 minutes')::bigint,p_key,'browser_act','act',browser,
    jsonb_build_object('steps',jsonb_build_array(p_step)),20000)
  from safety_sessions where mode = p_mode
$$;
create function pg_temp.safety_release(p_key uuid)
returns jsonb language sql as $$
  select public.life_browser_release(owner,(chat->>'oauth')::uuid,(chat->>'session')::uuid,
    extract(epoch from now()+interval '2 minutes')::bigint,p_key,
    (public.life_browser_poll(owner,p_key)#>>'{result,completed_at}')::timestamptz,true)
  from safety_sessions where mode = 'drive'
$$;
create function pg_temp.safety_snapshot()
returns void language sql as $$
  update lemma_life.browser_bindings b set snapshot_ref = 'fixture-snapshot',snapshot_targets = '{"e1":"field-fixture"}'
    from safety_sessions f where f.mode = 'drive' and (b.user_id,b.session_id) = (f.owner,f.browser)
$$;
create function pg_temp.complete_safety(p_key uuid,p_status text,p_payload jsonb)
returns boolean language plpgsql as $$
declare
  fixture record;
begin
  select s.owner,s.phone,c.command_id,o.session_id,d.key_id into strict fixture
    from safety_sessions s join lemma_life.browser_calls c on (c.user_id,c.request_key) = (s.owner,p_key)
    join life_test.owners o on o.id = s.owner
    join public.life_device_keys d on (d.user_id,d.app_device_id,d.purpose) = (s.owner,s.phone,'device')
    where s.mode = 'drive';
  perform life_test.claim('security-fixture');
  if public.life_phone_command(fixture.phone,fixture.command_id,1) is null then return false; end if;
  return public.life_record_phone_result(fixture.owner,fixture.session_id,fixture.command_id,fixture.key_id,
    date_trunc('second',clock_timestamp()),p_status,p_payload,2,
    sha256(convert_to(p_payload::text,'UTF8')),decode('3006020101020102','hex'));
end
$$;

select gen_random_uuid() as watch_key,gen_random_uuid() as lookup_key,gen_random_uuid() as code_key,
  gen_random_uuid() as password_key,gen_random_uuid() as disabled_key,gen_random_uuid() as stopped_key \gset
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
  if p_event is not null then
    payload := payload || jsonb_build_object('audit',case when p_event = 'approved_with_passkey'
      then jsonb_build_array(pg_temp.safety_approval_marker(null)) else jsonb_build_array(jsonb_build_object(
        'step_index',0,'event',p_event,'origin','https://catalogue.invalid')) ||
        case when p_outcome = 'filled' then jsonb_build_array(pg_temp.safety_approval_marker(p_kind)) else '[]'::jsonb end end);
  end if;
  perform pg_temp.safety_snapshot();
  perform life_test.ok(pg_temp.safety_begin('drive',request,step)#>'{command,args,steps,0}' =
    jsonb_set(step,'{target_ref}','"field-fixture"'),'Drive resolves the field alias and keeps the typed action');
  perform life_test.ok(pg_temp.complete_safety(request,p_status,payload),'Drive signed result retains its original batch outcome');
  perform life_test.ok(not exists (select 1 from lemma_life.mcp_browser_safety_receipts where request_key = request),
    'the step journal waits for the release transaction');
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
    coalesce(released#>'{value,payload}',released#>'{details,payload}') = payload,
    'release returns the bound signed safety receipt');
  perform life_test.ok(exists (select 1 from lemma_life.mcp_browser_safety_receipts
    where request_key = request and outcome = p_outcome and event is not distinct from p_event),
    'the signed safety status and any owner event are journalled');
  if p_outcome = 'filled' or p_event = 'approved_with_passkey' then
    perform life_test.ok(exists (select 1 from lemma_life.mcp_browser_safety_receipts saved,
      jsonb_array_elements(payload->'audit') marker where saved.request_key = request
        and marker->>'event' = 'approved_with_passkey' and saved.approval_proof = marker->'approval'
        and saved.approval_public_key = (select receipt->>'approval_key' from safety_approval where kind = 'drive')),
      'the private receipt keeps the exact frame, signature and public key');
    delete from public.life_device_commands where id = (select command_id from lemma_life.browser_calls where request_key = request);
    perform life_test.ok(exists (select 1 from lemma_life.mcp_browser_safety_receipts
      where request_key = request and approval_proof is not null),'per-use proof survives short-lived queue cleanup');
  end if;
end
$$;
select pg_temp.safety_roundtrip('waiting_for_owner','passkey_required',null);
select pg_temp.safety_roundtrip('waiting_for_owner','code_waiting','code');
select pg_temp.safety_roundtrip('handed_over','your_turn_payment',null);
select pg_temp.safety_roundtrip('done','filled','code','code_filled');
select pg_temp.safety_roundtrip('done','filled','password','password_filled');
select pg_temp.safety_roundtrip('refused','declined','code');
select pg_temp.safety_roundtrip('refused','expired','password');
select pg_temp.safety_roundtrip('done','applied',null,'approved_with_passkey');
select pg_temp.safety_roundtrip('done','applied',null,'paid_in_upi_app');

-- A matching enrollment ID in the receipt must still belong to the queued
-- device. This case would pass if the device join were accidentally removed.
do $$
declare
  request uuid := gen_random_uuid();
  other_enrollment uuid := (select (receipt->>'enrollment_id')::uuid from safety_approval where kind = 'other');
  marker jsonb := jsonb_set(pg_temp.safety_approval_marker('code'),'{approval,enrollment_id}',to_jsonb(other_enrollment::text));
  payload jsonb := jsonb_build_object('kind','steps','results','[{"step_index":0,"outcome":"filled"}]'::jsonb,
    'audit',jsonb_build_array('{"step_index":0,"event":"code_filled","origin":"https://catalogue.invalid"}'::jsonb,marker));
begin
  perform pg_temp.safety_snapshot();
  perform life_test.ok(pg_temp.safety_begin('drive',request,
    '{"kind":"secure_fill","target_ref":"e1","fill_kind":"code"}') ? 'command','queue a device-binding regression');
  perform life_test.ok(pg_temp.complete_safety(request,'done',payload),'store a synthetic signed wrong-device receipt');
  perform life_test.ok((select public.life_browser_approval_authority(owner,request,other_enrollment) = '{}'::jsonb
    from safety_sessions where mode = 'drive'),'a named enrollment still must belong to the queued device');
  perform life_test.ok(pg_temp.safety_release(request) = '{"code":"refused"}'::jsonb,
    'release rechecks the proof device independently of the edge');
  perform life_test.ok(not exists (select 1 from lemma_life.mcp_browser_safety_receipts where request_key = request
    and approval_proof is not null),'the owner audit never labels the wrong device proof approved');
end
$$;

select life_test.denies($sql$update lemma_life.mcp_browser_safety_receipts
  set approval_proof = jsonb_set(approval_proof,'{signature_der_base64}','null'::jsonb)
  where approval_proof is not null$sql$,'23514');
select life_test.denies($sql$update lemma_life.mcp_browser_safety_receipts
  set approval_proof = jsonb_set(approval_proof,'{frame_json}',
    to_jsonb(jsonb_set((approval_proof->>'frame_json')::jsonb,'{nonce}','null'::jsonb)::text))
  where approval_proof is not null$sql$,'23514');

-- Replaying exactly the same proof in another queued result cannot create a
-- second approval. The original completed fill and proof remain in the audit.
do $$
declare
  first_request uuid := gen_random_uuid();
  second_request uuid := gen_random_uuid();
  request uuid;
  marker jsonb := pg_temp.safety_approval_marker('code');
  payload jsonb := jsonb_build_object('kind','steps','results','[{"step_index":0,"outcome":"filled"}]'::jsonb,
    'audit',jsonb_build_array('{"step_index":0,"event":"code_filled","origin":"https://catalogue.invalid"}'::jsonb,marker));
begin
  foreach request in array array[first_request,second_request] loop
    perform pg_temp.safety_snapshot();
    perform life_test.ok(pg_temp.safety_begin('drive',request,
      '{"kind":"secure_fill","target_ref":"e1","fill_kind":"code"}') ? 'command','queue a proof-replay regression');
    perform life_test.ok(pg_temp.complete_safety(request,'done',payload),'store the signed fixture receipt');
    if request = first_request then
      perform life_test.ok(pg_temp.safety_release(request)#>>'{value,status}' = 'done','consume the first per-use proof');
    else
      perform life_test.ok(pg_temp.safety_release(request) = '{"code":"refused"}'::jsonb,'refuse a replayed per-use proof');
    end if;
  end loop;
  perform life_test.ok((select count(*) = 1 from lemma_life.mcp_browser_safety_receipts
    where approval_key_id = marker#>>'{approval,key_id}'
      and approval_nonce = (marker#>>'{approval,frame_json}')::jsonb->>'nonce'),
    'only the original approval remains, with no duplicate receipt');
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
    payload := jsonb_build_object('kind','steps','results','[{"step_index":0,"outcome":"filled"}]'::jsonb,
      'audit',jsonb_build_array('{"step_index":0,"event":"code_filled","origin":"https://catalogue.invalid"}'::jsonb,
        pg_temp.safety_approval_marker('code')));
    perform pg_temp.safety_snapshot();
    perform life_test.ok((select public.life_browser_begin(owner,(chat->>'oauth')::uuid,(chat->>'session')::uuid,
      extract(epoch from now()+interval '2 minutes')::bigint,request,'browser_act','act',browser,
      '{"steps":[{"kind":"secure_fill","target_ref":"e1","fill_kind":"code"},{"kind":"click","target_ref":"e1"}]}',20000) ? 'command'
      from safety_sessions where mode = 'drive'),'queue a mixed safety batch');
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

-- A contract-valid step time in year 0000 cannot crash ingestion or release; the signed completion time is used.
do $$
declare
  request uuid := gen_random_uuid();
  payload jsonb := '{"kind":"steps","results":[{"step_index":0,"outcome":"applied"}],
    "audit":[{"step_index":0,"event":"paid_in_upi_app","origin":"https://catalogue.invalid","performed_at":"0000-01-01T00:00:00Z"}]}';
begin
  perform pg_temp.safety_snapshot();
  perform life_test.ok(pg_temp.safety_begin('drive',request,'{"kind":"click","target_ref":"e1"}') ? 'command','queue a payment step');
  perform life_test.ok(pg_temp.complete_safety(request,'done',payload),'store a result with a year-0000 step time');
  perform life_test.ok(pg_temp.safety_release(request)#>>'{value,status}' = 'done','release does not fail on the step time');
  perform life_test.ok(exists (select 1 from lemma_life.mcp_browser_safety_receipts r join public.life_device_results d
    on d.user_id = r.user_id and d.command_id = (select command_id from lemma_life.browser_calls where request_key = request)
    where r.request_key = request and r.event = 'paid_in_upi_app' and r.performed_at = d.completed_at),
    'the payment is journalled at the signed completion time');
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
select life_test.ok(pg_temp.complete_safety(:'stopped_key','waiting_for_owner',
  '{"kind":"steps","results":[{"step_index":0,"outcome":"passkey_required"}]}'),'phone posts a safety result before Stop');
set local role authenticated;
select life_test.claim('security-fixture');
select public.life_security_stop(owner) from safety_sessions where mode = 'drive';
reset role;
select life_test.ok(pg_temp.safety_release(:'stopped_key') = '{"code":"expired"}',
  'Stop prevents release of a safety result that was already posted');
update lemma_life.mcp_browser_safety_receipts set created_at = now()-interval '181 days';
select lemma_life.purge_mcp_step_receipts();
select life_test.ok(not exists (select 1 from lemma_life.mcp_browser_safety_receipts),
  'safety event rows use the existing 180-day step receipt retention');
rollback;
\echo OS-L28 browser safety queue, signed release, owner audit and tightening passed
