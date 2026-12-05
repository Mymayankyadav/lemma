begin;
create temporary table rule_session_fixture as select f.*,gen_random_uuid() as other_phone,gen_random_uuid() as other_session,
  '99000000-0000-4000-8000-000000000001'::uuid as original_phone,
  '99000000-0000-4000-8000-000000000002'::uuid as original_session
  from life_test.security_chat f;
grant select on rule_session_fixture to service_role,authenticated;
insert into public.life_device_keys(user_id,id,label,public_key)
  select owner,other_phone,'Second fixture phone',decode(repeat('cd',32),'hex') from rule_session_fixture;
insert into public.life_browser_sessions(user_id,id,device_id,generation,mode,started_at,expires_at)
  select owner,other_session,other_phone,0,'watch',clock_timestamp(),clock_timestamp()+interval '5 minutes' from rule_session_fixture;
insert into lemma_life.rule_signing_keys(user_id,phone_id,key_id,spki)
  select owner,original_phone,repeat('a',64),repeat('A',124) from rule_session_fixture union all
  select owner,other_phone,repeat('b',64),repeat('B',124) from rule_session_fixture;
insert into lemma_life.rule_policy_revisions(user_id,revision,defaults_revision)
  select owner,repeat('c',64),repeat('d',64) from rule_session_fixture;

set local role authenticated;
select life_test.claim('security-fixture');
select life_test.ok(public.life_site_rules_snapshot(owner)->>'sessionId' = other_session::text
  and public.life_site_rules_snapshot(owner)->>'sessionRevision' <> repeat('c',64),
  'session revision is bound to the current phone and session') from rule_session_fixture;
set local role service_role;
select life_test.ok(public.life_rule_authority(f.owner,o.session_id,repeat('a',64),jsonb_build_object(
  'scope','session','sessionId',f.other_session,'targetKind','site','target','https://catalogue.invalid','action','navigate')) is null,
  'the original registered phone does not authorize the second phone session')
from rule_session_fixture f join life_test.owners o on o.id = f.owner;
select life_test.ok(public.life_rule_authority(f.owner,o.session_id,repeat('a',64),jsonb_build_object(
  'scope','session','sessionId',f.original_session,'targetKind','site','target','https://catalogue.invalid','action','navigate')) is null,
  'the previous session revision cannot be replayed after a session switch')
from rule_session_fixture f join life_test.owners o on o.id = f.owner;
select life_test.ok(public.life_rule_authority(f.owner,o.session_id,repeat('b',64),jsonb_build_object(
  'scope','session','sessionId',f.other_session,'targetKind','site','target','https://catalogue.invalid','action','navigate'))->>'phoneId'
    = f.other_phone::text,'the active phone supplies the trusted revision')
from rule_session_fixture f join life_test.owners o on o.id = f.owner;
rollback;
\echo OS-L19 session rule revision and phone binding passed
