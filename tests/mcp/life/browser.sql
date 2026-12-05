-- Run in the disposable Life harness after the known security fixture.
begin;
create temp table relay_test as select *,gen_random_uuid() as call_key,gen_random_uuid() as stopped_key,
  gen_random_uuid() as older_key,gen_random_uuid() as newer_key,
  gen_random_uuid() as snapshot_key,gen_random_uuid() as fresh_key,
  '99000000-0000-4000-8000-000000000001'::uuid as phone,'99000000-0000-4000-8000-000000000002'::uuid as browser
  from life_test.security_chat;
grant select on relay_test to service_role,authenticated;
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
create function pg_temp.browser_release(key uuid)
returns jsonb language sql as $$
  select public.life_browser_release(owner,(chat->>'oauth')::uuid,(chat->>'session')::uuid,
    extract(epoch from now()+interval '2 minutes')::bigint,key,
    (public.life_browser_poll(owner,key)#>>'{result,completed_at}')::timestamptz,true)
  from relay_test
$$;

set local role service_role;
select life_test.ok(public.life_register_browser_attach(owner,phone,browser,'LMA-456','attach-expired',false),'register expiry test code') from relay_test;
reset role;
update lemma_life.browser_attach_codes set expires_at = clock_timestamp()-interval '1 second' where attach_ref = 'attach-expired';
set local role service_role;
select life_test.ok(pg_temp.browser_begin(gen_random_uuid(),'attach','{"attach_ref":"LMA-456"}')->>'code' = 'expired','expired code refuses attach');
select life_test.ok(public.life_register_browser_attach(owner,phone,browser,'LMA-123','attach-fixture',false),
  'phone registers an attach code') from relay_test;
select life_test.ok(pg_temp.browser_begin(gen_random_uuid(),'attach','{"attach_ref":"LMA-123"}')->>'code' = 'waiting_for_owner',
  'an unfamiliar client cannot use an unbound attach code');
reset role;
insert into lemma_life.browser_trusted_clients(user_id,device_id,client_id)
  select owner,phone,(chat->>'client')::uuid from relay_test;
select life_test.ok((select expires_at from lemma_life.browser_attach_codes where consumed_at is null) <= clock_timestamp()+interval '5 minutes',
  'attach expires within five minutes');
set local role service_role;
select life_test.ok(pg_temp.browser_begin(call_key,'attach','{"attach_ref":"LMA-123"}')#>>'{command,args,attach_ref}' = 'attach-fixture',
  'attach queues only the phone reference') from relay_test;
select life_test.ok(pg_temp.browser_begin(gen_random_uuid(),'attach','{"attach_ref":"LMA-123"}')->>'code' = 'refused',
  'attach code is single-use before the phone responds');
reset role;
insert into public.life_device_results(user_id,command_id,outcome,payload)
  select b.user_id,b.command_id,'done',jsonb_build_object('kind','session','session_id',b.session_id)
  from lemma_life.browser_calls b join relay_test f on (f.owner,f.call_key) = (b.user_id,b.request_key);
set local role service_role;
select life_test.ok(pg_temp.browser_release(call_key)#>>'{value,session}' = browser::text,'phone result attaches the caller')
  from relay_test;
select life_test.ok((select count(*) from public.life_grant_uses a where a.request_key = f.call_key) = 1,
  'successful attach is audited once') from relay_test f;
select life_test.ok(pg_temp.browser_release(call_key)->>'code' = 'expired','result cannot be released twice') from relay_test;
select life_test.ok(public.life_register_browser_attach(owner,phone,browser,'LMA-124','older-attach',false),'register older attempt') from relay_test;
select life_test.ok(pg_temp.browser_begin(older_key,'attach','{"attach_ref":"LMA-124"}') ? 'command','queue the older attempt') from relay_test;
select life_test.ok(public.life_register_browser_attach(owner,phone,browser,'LMA-125','newer-attach',false),'issue a new version') from relay_test;
select life_test.ok(pg_temp.browser_begin(newer_key,'attach','{"attach_ref":"LMA-125"}') ? 'command','queue the newer attempt') from relay_test;
reset role;
select life_test.ok((select c.cancelled_at is not null from public.life_device_commands c join lemma_life.browser_calls b
  on (b.user_id,b.command_id) = (c.user_id,c.id) where (b.user_id,b.request_key) = (f.owner,f.older_key)),
  'the old in-flight attachment is cancelled before delivery') from relay_test f;
insert into public.life_device_results(user_id,command_id,outcome,payload)
  select b.user_id,b.command_id,'done',jsonb_build_object('kind','session','session_id',b.session_id)
  from lemma_life.browser_calls b join relay_test f on f.owner = b.user_id and b.request_key in (f.older_key,f.newer_key);
set local role service_role;
select life_test.ok(pg_temp.browser_release(newer_key)#>>'{value,session}' = browser::text,'the newest attachment is bound') from relay_test;
select life_test.ok(pg_temp.browser_release(older_key)->>'code' = 'expired','a late attach cannot overwrite a newer binding') from relay_test;
select life_test.ok(pg_temp.browser_begin(snapshot_key,'snapshot','{}') ? 'command','queue the first snapshot') from relay_test;
reset role;
insert into public.life_device_results(user_id,command_id,outcome,payload)
  select b.user_id,b.command_id,'done',jsonb_build_object('kind','snapshot','document',
    jsonb_build_object('session_id',b.session_id,'snapshot_ref','old-snapshot','summary','Fixture snapshot',
      'targets','[{"target_ref":"target-fixture","kind":"button","label":"Fixture button"}]'::jsonb))
  from lemma_life.browser_calls b join relay_test f on (f.owner,f.snapshot_key) = (b.user_id,b.request_key);
set local role service_role;
select life_test.ok(pg_temp.browser_release(snapshot_key)#>>'{value,payload,document,targets,0,target_ref}' = 'e1',
  'the released snapshot gives an action-compatible reference for an opaque phone target') from relay_test;
select life_test.ok(pg_temp.browser_begin(fresh_key,'next','{}') ? 'command','queue the next snapshot') from relay_test;
reset role;
insert into public.life_device_results(user_id,command_id,outcome,payload)
  select b.user_id,b.command_id,'done',jsonb_build_object('kind','snapshot','document',
    jsonb_build_object('session_id',b.session_id,'snapshot_ref','new-snapshot','summary','Fixture snapshot',
      'targets','[{"target_ref":"field-fixture","kind":"field","label":"Sample theme",
        "choices":[{"option_ref":"option-fixture","label":"Paper"}]}]'::jsonb))
  from lemma_life.browser_calls b join relay_test f on (f.owner,f.fresh_key) = (b.user_id,b.request_key);
set local role service_role;
select life_test.ok(pg_temp.browser_release(fresh_key)#>'{value,payload,document,targets,0}' =
  '{"target_ref":"e2","kind":"field","label":"Sample theme","choices":[{"option_ref":"option-fixture","label":"Paper"}]}',
  'a fresh snapshot assigns a new handle and preserves the phone option reference') from relay_test;
select life_test.ok(pg_temp.browser_begin(gen_random_uuid(),'act','{"steps":[{"kind":"click","target_ref":"e1"}]}')->>'code' = 'stale_ref',
  'an action for an earlier snapshot cannot target the current page');
select life_test.ok(pg_temp.browser_begin(gen_random_uuid(),'act',
  '{"steps":[{"kind":"select","target_ref":"e2","option_ref":"option-fixture"}]}')#>'{command,args}' =
  '{"snapshot_ref":"new-snapshot","steps":[{"kind":"select","target_ref":"field-fixture","option_ref":"option-fixture"}]}',
  'the selected option and original target go to the phone with the verified snapshot');
select life_test.ok(pg_temp.browser_begin(gen_random_uuid(),'act','{"steps":[{"kind":"click","target_ref":"e2"}]}')->>'code' = 'stale_ref',
  'one action batch consumes the snapshot binding');
select life_test.ok(pg_temp.browser_begin(stopped_key,'tabs','{}')#>>'{command,kind}' = 'tabs','attached caller queues read') from relay_test;
reset role;
insert into public.life_device_results(user_id,command_id,outcome,payload)
  select b.user_id,b.command_id,'done','{"kind":"tabs","tabs":[]}'::jsonb
  from lemma_life.browser_calls b join relay_test f on (f.owner,f.stopped_key) = (b.user_id,b.request_key);
set local role authenticated;
select life_test.claim('security-fixture');
select public.life_security_stop(owner) from relay_test;
set local role service_role;
select life_test.ok(pg_temp.browser_release(stopped_key)->>'code' = 'expired','Stop prevents release of a result already posted by the phone')
  from relay_test;
select life_test.ok((select count(*) from public.life_grant_uses a where a.request_key = f.stopped_key and a.decision = 'denied')=1,
  'Stop denial still has a transaction receipt') from relay_test f;
rollback;
\echo OS-L18 browser attach, snapshot references, expiry, release audit and Stop passed
