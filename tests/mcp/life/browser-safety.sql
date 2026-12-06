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
    payload := payload || jsonb_build_object('audit',jsonb_build_array(jsonb_build_object(
      'step_index',0,'event',p_event,'origin','https://catalogue.invalid')));
  end if;
  perform pg_temp.safety_snapshot();
  perform life_test.ok(pg_temp.safety_begin('drive',request,step)#>'{command,args,steps,0}' =
    jsonb_set(step,'{target_ref}','"field-fixture"'),'Drive resolves the field alias and keeps the typed action');
  perform life_test.ok(pg_temp.complete_safety(request,p_status,payload),'Drive signed result retains its original batch outcome');
  perform life_test.ok(not exists (select 1 from lemma_life.mcp_browser_safety_receipts where request_key = request),
    'the step journal waits for the release transaction');
  released := pg_temp.safety_release(request);
  perform life_test.ok(coalesce(released#>>'{value,status}',released->>'code') = p_status and
    coalesce(released#>'{value,payload}',released#>'{details,payload}') = payload,
    'release returns the bound signed safety receipt');
  perform life_test.ok(exists (select 1 from lemma_life.mcp_browser_safety_receipts
    where request_key = request and outcome = p_outcome and event is not distinct from p_event),
    'the signed safety status and any owner event are journalled');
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

-- Claim and release recheck global settings if the owner tightens after enqueue.
select pg_temp.safety_snapshot();
select life_test.ok(pg_temp.safety_begin('drive',:'code_key',
  '{"kind":"secure_fill","target_ref":"e1","fill_kind":"code"}') ? 'command','queue a code fill before turning off SMS codes');
select pg_temp.safety_snapshot();
select life_test.ok(pg_temp.safety_begin('drive',:'password_key',
  '{"kind":"secure_fill","target_ref":"e1","fill_kind":"password"}') ? 'command','queue a password fill before turning it off');
select life_test.ok(pg_temp.complete_safety(:'password_key','done','{"kind":"steps","results":[{"step_index":0,"outcome":"filled"}],
  "audit":[{"step_index":0,"event":"password_filled","origin":"https://catalogue.invalid"}]}'),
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
