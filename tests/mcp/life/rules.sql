begin;
create temporary table rule_session_fixture as select f.*,gen_random_uuid() as other_phone,gen_random_uuid() as other_session,
  '99000000-0000-4000-8000-000000000001'::uuid as original_phone,
  '99000000-0000-4000-8000-000000000002'::uuid as original_session
  from life_test.security_chat f;
grant select on rule_session_fixture to service_role,authenticated;
insert into public.app_devices(user_id,id,device_key,platform,label)
  select owner,other_phone,:'replacement_public_key','android','Second fixture phone' from rule_session_fixture;
set local role authenticated;
select life_test.claim('security-fixture');
select public.life_register_device_key(original_phone,'rules',:'rules_public_key',repeat('d',64))->>'key_id' as original_rules_key
  from rule_session_fixture \gset
select public.life_register_device_key(other_phone,'device',:'replacement_public_key') from rule_session_fixture;
select public.life_register_device_key(other_phone,'rules','p256v1:AmsX0fLhLEJH-Lzm5WOkQPJ3A32BLeszoPShOUXYmMKW',repeat('e',64))
  ->>'key_id' as other_rules_key from rule_session_fixture \gset
reset role;
insert into public.life_browser_sessions(user_id,id,device_id,generation,mode,started_at,expires_at)
  select owner,other_session,other_phone,0,'watch',clock_timestamp(),clock_timestamp()+interval '5 minutes' from rule_session_fixture;
insert into lemma_life.rule_policy_revisions(user_id,revision)
  select owner,repeat('c',64) from rule_session_fixture
  on conflict (user_id) do update set revision = excluded.revision;

set local role authenticated;
select life_test.claim('security-fixture');
select life_test.ok(public.life_site_rules_snapshot(owner)->>'sessionId' = other_session::text
  and public.life_site_rules_snapshot(owner)->>'sessionRevision' <> repeat('c',64)
  and public.life_site_rules_snapshot(owner)->>'defaultsRevision' = repeat('e',64),
  'session revision and defaults come from the current phone and session') from rule_session_fixture;
set local role service_role;
select life_test.ok(public.life_rule_authority(f.owner,o.session_id,:'original_rules_key',jsonb_build_object(
  'scope','session','sessionId',f.other_session,'targetKind','site','target','https://catalogue.invalid','action','navigate')) is null,
  'the original registered phone does not authorize the second phone session')
from rule_session_fixture f join life_test.owners o on o.id = f.owner;
select life_test.ok(public.life_rule_authority(f.owner,o.session_id,:'original_rules_key',jsonb_build_object(
  'scope','session','sessionId',f.original_session,'targetKind','site','target','https://catalogue.invalid','action','navigate')) is null,
  'the previous session revision cannot be replayed after a session switch')
from rule_session_fixture f join life_test.owners o on o.id = f.owner;
select life_test.ok(public.life_rule_authority(f.owner,o.session_id,:'other_rules_key',jsonb_build_object(
  'scope','session','sessionId',f.other_session,'targetKind','site','target','https://catalogue.invalid','action','navigate'))
    @> jsonb_build_object('phoneId',f.other_phone,'defaultsRevision',repeat('e',64),
      'publicKey','026b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296'),
  'the active phone supplies its enrolled P-256 point and defaults revision')
from rule_session_fixture f join life_test.owners o on o.id = f.owner;
select life_test.ok(public.life_rule_record(f.owner,o.session_id,:'original_rules_key',jsonb_build_object(
  'scope','permanent','targetKind','site','target','https://catalogue.invalid','action','read','decision','allow','revision',repeat('c',64)),
  jsonb_build_object('statement',concat_ws(chr(10),'org.lemma.browser.rules/policy-edit/v1',:'original_rules_key',f.owner,
    f.original_phone,repeat('c',64),repeat('d',64),'site','https://catalogue.invalid','read','permanent','blocked','allow',
    floor(extract(epoch from clock_timestamp())),ceil(extract(epoch from clock_timestamp()+interval '1 minute')),''),
    'signature','fixture already verified by the edge'))->>'applied' = 'true',
  'the verified phone loosening applies') from rule_session_fixture f join life_test.owners o on o.id = f.owner;
reset role;
select life_test.ok(lemma_life.rule_choice(owner,'site','https://catalogue.invalid','read',null)->>'decision' = 'allow',
  'the phone snapshot sees the verified edit') from rule_session_fixture;
set local role authenticated;
select life_test.claim('security-fixture');
select public.life_site_rules_snapshot(owner)->>'revision' as before_legacy_block from rule_session_fixture \gset
select public.life_block_site_rule('99000000-0000-4000-8000-000000000003','99000000-0000-4000-8000-000000000004','read');
select life_test.ok(public.life_site_rules_snapshot(owner)->>'revision' <> :'before_legacy_block',
  'a legacy block invalidates existing policy proofs') from rule_session_fixture;
reset role;
select life_test.ok(lemma_life.rule_choice(owner,'site','https://catalogue.invalid','read',null)->>'decision' = 'blocked',
  'the newer legacy block supersedes an older signed allow') from rule_session_fixture;
select revision as retained_revision from lemma_life.rule_policy_revisions r
  join rule_session_fixture f on f.owner = r.user_id \gset
delete from public.life_sites where origin = 'https://catalogue.invalid' and user_id in (select owner from rule_session_fixture);
select life_test.ok(r.site_id is null and r.decision = 'blocked' and policy.revision = :'retained_revision',
  'disconnecting a Lookup source preserves the browser policy and revision')
  from public.life_site_rules r join lemma_life.rule_policy_revisions policy on policy.user_id = r.user_id
  join rule_session_fixture f on f.owner = r.user_id where r.origin = 'https://catalogue.invalid' and r.action_class = 'read';
insert into public.life_sites(user_id,id,origin,label)
  select owner,'99000000-0000-4000-8000-000000000014','https://catalogue.invalid','Catalogue' from rule_session_fixture;
select life_test.ok(r.site_id = '99000000-0000-4000-8000-000000000014' and policy.revision = :'retained_revision',
  'reconnecting a Lookup source restores the association without writing a new policy')
  from public.life_site_rules r join lemma_life.rule_policy_revisions policy on policy.user_id = r.user_id
  join rule_session_fixture f on f.owner = r.user_id where r.origin = 'https://catalogue.invalid' and r.action_class = 'read';
rollback;
\echo OS-L19 session rule revision and phone binding passed
