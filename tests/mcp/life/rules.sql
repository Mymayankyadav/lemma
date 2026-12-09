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
update public.life_browser_sessions s set started_at = date_trunc('second',clock_timestamp()) - interval '1 second'
  from rule_session_fixture f where (s.user_id,s.id) = (f.owner,f.original_session);
insert into public.life_browser_sessions(user_id,id,device_id,generation,mode,task,started_at,expires_at)
  select owner,other_session,other_phone,0,'watch','Watch the sample',date_trunc('second',clock_timestamp()),
    clock_timestamp()+interval '5 minutes' from rule_session_fixture;
insert into lemma_life.rule_policy_revisions(user_id,revision)
  select owner,repeat('c',64) from rule_session_fixture
  on conflict (user_id) do update set revision = excluded.revision;

-- Native statements use whole seconds. Wait until a fresh statement can
-- follow any real rule change exercised by the fixture.
create function pg_temp.wait_for_fresh_rule_proof(p_owner uuid,p_key text)
returns void language sql as $$
  select pg_sleep(greatest(0,lemma_life.rule_proof_not_before(p_owner,k.id,s.started_at) -
    extract(epoch from clock_timestamp()))::double precision)
  from public.life_device_keys k left join lemma_life.active_rule_session(p_owner) s on true
  where (k.user_id,k.key_id) = (p_owner,p_key)
$$;
select pg_temp.wait_for_fresh_rule_proof(owner,:'other_rules_key') from rule_session_fixture;

set local role authenticated;
select life_test.claim('security-fixture');
select public.life_site_rules_snapshot(owner)->>'revision' as active_revision from rule_session_fixture \gset
select life_test.ok(public.life_site_rules_snapshot(owner)->>'sessionId' = other_session::text
  and public.life_site_rules_snapshot(owner)->>'sessionRevision' = :'active_revision'
  and :'active_revision' <> repeat('c',64)
  and public.life_site_rules_snapshot(owner)->>'defaultsRevision' = repeat('e',64),
  'saved and session rules share the active revision and current phone defaults') from rule_session_fixture;
reset role;

-- Use a fixed fractional change time ahead of the read so even a slow
-- fixture can compare both the absolute cutoff and the database's remaining wait.
savepoint signing_window;
select date_trunc('second',clock_timestamp()) + interval '10.125 seconds' as policy_time \gset
update lemma_life.rule_policy_revisions p set invalidated_at = :'policy_time'::timestamptz
  from rule_session_fixture f where p.user_id = f.owner;
set local role authenticated;
select clock_timestamp() as before_snapshot \gset
select coalesce(public.life_site_rules_snapshot(owner)->'signingWindow','{}'::jsonb) as signing_window
  from rule_session_fixture \gset
select life_test.ok((:'signing_window'::jsonb->>'notBefore')::bigint = cutoff
  and (:'signing_window'::jsonb->>'waitMs')::bigint between
    greatest(0,ceil(1000 * (cutoff - extract(epoch from clock_timestamp())))) and
    greatest(0,ceil(1000 * (cutoff - extract(epoch from :'before_snapshot'::timestamptz)))),
  'the editor receives the first whole second after the Core change and its remaining server wait')
  from (select ceil(extract(epoch from :'policy_time'::timestamptz)) as cutoff) expected;
reset role;
insert into lemma_life.rule_phone_revisions(user_id,rules_key_id,revision,accepted_at)
  select f.owner,k.id,repeat('9',64),:'policy_time'::timestamptz + interval '2 seconds'
  from rule_session_fixture f join public.life_device_keys k on k.user_id = f.owner and k.key_id = :'other_rules_key';
set local role authenticated;
select life_test.ok((public.life_site_rules_snapshot(owner)#>>'{signingWindow,notBefore}')::bigint =
    ceil(extract(epoch from :'policy_time'::timestamptz + interval '2 seconds')),
  'the signing window covers the other phone even when it owns the current session') from rule_session_fixture;
reset role;
rollback to savepoint signing_window;
release savepoint signing_window;

create temporary table shared_active_rule_edits as
  select f.owner,o.session_id as auth_session,edit.scope,
    jsonb_build_object('scope',edit.scope,'sessionId',case when edit.scope = 'session' then f.other_session end,
      'targetKind','site','target','https://catalogue.invalid','action','read','decision','allow','revision',:'active_revision') as change,
    jsonb_build_object('statement',concat_ws(chr(10),'org.lemma.browser.rules/policy-edit/v1',:'other_rules_key',f.owner,
      f.other_phone,lpad('1',64,'0'),repeat('e',64),'site','https://catalogue.invalid','read',edit.scope,'blocked','allow',
      floor(extract(epoch from clock_timestamp())),ceil(extract(epoch from clock_timestamp()+interval '1 minute')),''),
      'signature','fixture already verified by the edge') as proof
  from rule_session_fixture f join life_test.owners o on o.id = f.owner
  cross join (values ('permanent'),('session')) edit(scope);
grant select on shared_active_rule_edits to service_role,authenticated;

set local role service_role;
select life_test.ok(public.life_rule_authority(f.owner,o.session_id,:'original_rules_key',jsonb_build_object(
  'scope','session','sessionId',f.other_session,'targetKind','site','target','https://catalogue.invalid','action','navigate')) is null,
  'the original registered phone does not authorize the second phone session')
from rule_session_fixture f join life_test.owners o on o.id = f.owner;
-- Enrollment is trusted, but an explicit web inventory record is not a phone.
-- Change it after a valid authority lookup to exercise the final recheck too.
select life_test.ok(public.life_rule_authority(f.owner,o.session_id,:'original_rules_key',jsonb_build_object(
  'scope','permanent','targetKind','site','target','https://catalogue.invalid','action','read'))
  @> jsonb_build_object('phoneId',f.original_phone,'editRevision',:'active_revision'),
  'another enrolled Android can authorize a saved edit against the same active revision')
from rule_session_fixture f join life_test.owners o on o.id = f.owner;
reset role;
update public.app_devices set platform = 'web' where user_id in (select owner from rule_session_fixture);
set local role authenticated;
select life_test.claim('security-fixture');
select life_test.ok(public.life_site_rules_snapshot(owner)->'defaultsRevision' = 'null'::jsonb,
  'web inventory keys do not advertise phone rules availability') from rule_session_fixture;
set local role service_role;
select life_test.ok(public.life_rule_authority(f.owner,o.session_id,:'original_rules_key',jsonb_build_object(
  'scope','permanent','targetKind','site','target','https://catalogue.invalid','action','read')) is null,
  'an enrolled web inventory key is not phone rule authority')
from rule_session_fixture f join life_test.owners o on o.id = f.owner;
select life_test.ok(public.life_rule_record(f.owner,o.session_id,:'original_rules_key',jsonb_build_object(
  'scope','permanent','targetKind','site','target','https://catalogue.invalid','action','read','decision','allow','revision',:'active_revision'),
  jsonb_build_object('statement',concat_ws(chr(10),'org.lemma.browser.rules/policy-edit/v1',:'original_rules_key',f.owner,
    f.original_phone,:'active_revision',repeat('d',64),'site','https://catalogue.invalid','read','permanent','blocked','allow',
    floor(extract(epoch from clock_timestamp())),ceil(extract(epoch from clock_timestamp()+interval '1 minute')),''),
    'signature','fixture verified before inventory changed')) @> '{"applied":false,"unsigned":true}'::jsonb,
  'the final transaction refuses a key whose inventory is web')
from rule_session_fixture f join life_test.owners o on o.id = f.owner;
reset role;
update public.app_devices set platform = 'android' where user_id in (select owner from rule_session_fixture);
set local role service_role;
select life_test.ok(public.life_rule_authority(f.owner,o.session_id,:'original_rules_key',jsonb_build_object(
  'scope','session','sessionId',f.original_session,'targetKind','site','target','https://catalogue.invalid','action','navigate')) is null,
  'the previous session revision cannot be replayed after a session switch')
from rule_session_fixture f join life_test.owners o on o.id = f.owner;
select life_test.ok(public.life_rule_authority(f.owner,o.session_id,:'other_rules_key',jsonb_build_object(
  'scope','session','sessionId',f.other_session,'targetKind','site','target','https://catalogue.invalid','action','navigate'))
    @> jsonb_build_object('phoneId',f.other_phone,'defaultsRevision',repeat('e',64),
      'publicKey','026b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296','editRevision',:'active_revision'),
  'the active phone supplies its enrolled P-256 point and defaults revision')
from rule_session_fixture f join life_test.owners o on o.id = f.owner;

select life_test.ok(public.life_rule_authority(owner,auth_session,:'other_rules_key',change)->>'editRevision' = :'active_revision',
  'one loaded phone context authorizes ' || scope) from shared_active_rule_edits;

savepoint shared_rule_context;
select life_test.ok(public.life_rule_record(owner,auth_session,:'other_rules_key',change,proof) @> '{"applied":true,"unsigned":false}',
  'the phone can save a signed session edit from the shared revision') from shared_active_rule_edits where scope = 'session';
select life_test.ok(public.life_rule_record(owner,auth_session,:'other_rules_key',change,proof) @> '{"applied":false,"stale":true}',
  'the session edit advances the revision for saved edits too') from shared_active_rule_edits where scope = 'permanent';
set local role authenticated;
select life_test.claim('security-fixture');
select life_test.ok(public.life_site_rule_accepted(owner,change,proof),
  'the exact signed edit is confirmed while its session remains current') from shared_active_rule_edits where scope = 'session';
reset role;
update public.life_browser_sessions set ended_at = clock_timestamp(),end_reason = 'owner'
  where id in (select other_session from rule_session_fixture);
set local role authenticated;
select life_test.claim('security-fixture');
select life_test.ok(not public.life_site_rule_accepted(owner,change,proof),
  'a receipt from an ended session cannot confirm the pending edit') from shared_active_rule_edits where scope = 'session';
rollback to shared_rule_context;
select life_test.ok(public.life_rule_record(owner,auth_session,:'other_rules_key',change,proof) @> '{"applied":true,"unsigned":false}',
  'the same loaded phone revision can instead save a signed permanent edit') from shared_active_rule_edits where scope = 'permanent';
rollback to shared_rule_context;

reset role;
create function pg_temp.scoped_rule_test_proof(p_owner uuid,p_phone uuid,p_key text,p_defaults text,p_change jsonb,p_prior text,p_phone_revision text)
returns jsonb language sql as $$
  select jsonb_build_object('statement',concat_ws(chr(10),'org.lemma.browser.rules/policy-edit/v1',p_key,p_owner,p_phone,
    p_phone_revision,p_defaults,p_change->>'targetKind',p_change->>'target',p_change->>'action',p_change->>'scope',
    p_prior,p_change->>'decision',floor(extract(epoch from clock_timestamp())),
    ceil(extract(epoch from clock_timestamp()+interval '1 minute')),''),'signature','fixture verified scoped-prior proof')
$$;

create function pg_temp.check_unordered_phone_revisions(p_report_tightening boolean)
returns void language plpgsql as $$
declare
  fixture rule_session_fixture;
  app_session uuid;
  rules_key_row uuid;
  rules_key text;
  defaults_revision text;
  first_revision text := repeat('a',64);
  second_revision text := lpad('5',64,'0');
  first_change jsonb;
  second_change jsonb;
  duplicate_change jsonb;
  first_proof jsonb;
  second_proof jsonb;
  current_revision text;
begin
  select * into strict fixture from rule_session_fixture;
  select session_id into strict app_session from life_test.owners where id = fixture.owner;
  select id,key_id,installed_defaults_revision into strict rules_key_row,rules_key,defaults_revision from public.life_device_keys
    where (user_id,app_device_id,purpose) = (fixture.owner,fixture.other_phone,'rules') and revoked_at is null;
  first_change := jsonb_build_object('targetKind','site','target','https://catalogue.invalid','action','read','scope','session',
    'sessionId',fixture.other_session,'revision',public.life_site_rules_snapshot(fixture.owner)->>'sessionRevision',
    'decision','ask-every-time');
  first_proof := pg_temp.scoped_rule_test_proof(fixture.owner,fixture.other_phone,rules_key,defaults_revision,
    first_change,'blocked',first_revision);
  perform life_test.ok(public.life_rule_record(fixture.owner,app_session,rules_key,first_change,first_proof)
    @> '{"applied":true,"unsigned":false}','the first A9 loosening succeeds at the aaa revision');

  second_change := first_change || jsonb_build_object('action','download','decision','allow',
    'revision',public.life_site_rules_snapshot(fixture.owner)->>'sessionRevision');
  if p_report_tightening then
    perform life_test.ok(public.life_site_rule_phone_revision(fixture.owner,fixture.other_phone,fixture.other_session,second_revision),
      'a phone-only tightening can report its native revision');
    perform life_test.ok(exists (select 1 from lemma_life.rule_phone_revisions r
      where (r.user_id,r.rules_key_id,r.revision) = (fixture.owner,rules_key_row,second_revision) and r.accepted_at is null),
      'the tightening is recorded with the key and leaves the next proof available');
  end if;
  perform life_test.ok(public.life_rule_authority(fixture.owner,app_session,rules_key,second_change,second_revision)
    @> '{"phoneRevisionAccepted":false,"priorDecision":null}', 'Core authorizes a fresh unordered revision for the next rule');
  second_proof := pg_temp.scoped_rule_test_proof(fixture.owner,fixture.other_phone,rules_key,defaults_revision,
    second_change,case when p_report_tightening then 'ask-every-time' else 'blocked' end,second_revision);
  perform life_test.ok(public.life_rule_record(fixture.owner,app_session,rules_key,second_change,second_proof)
    @> '{"applied":true,"unsigned":false}','the second A9 loosening succeeds at 0005');
  perform life_test.ok(public.life_site_rule_phone_revision(fixture.owner,fixture.other_phone,fixture.other_session,first_revision)
    and not public.life_site_rule_phone_revision(fixture.owner,fixture.original_phone,fixture.other_session,second_revision),
    'a repeated report is idempotent and a different phone cannot report for the active session');
  perform life_test.ok((select count(*) = 2 from lemma_life.rule_phone_revisions r
    where (r.user_id,r.rules_key_id) = (fixture.owner,rules_key_row)
      and r.revision in (first_revision,second_revision) and r.accepted_at is not null),
    'Core retains both exact accepted revisions after a repeated report');
  perform life_test.ok(public.life_rule_authority(fixture.owner,app_session,rules_key,first_change,first_revision)
    @> '{"phoneRevisionAccepted":true}' and public.life_rule_authority(fixture.owner,app_session,rules_key,second_change,second_revision)
    @> '{"phoneRevisionAccepted":true}', 'both revisions are recognized as consumed');

  current_revision := public.life_site_rules_snapshot(fixture.owner)->>'sessionRevision';
  first_change := first_change || jsonb_build_object('revision',current_revision);
  second_change := second_change || jsonb_build_object('revision',current_revision);
  perform life_test.ok(public.life_rule_record(fixture.owner,app_session,rules_key,first_change,first_proof) @> '{"applied":false}'
    and public.life_rule_record(fixture.owner,app_session,rules_key,second_change,second_proof) @> '{"applied":false}',
    'neither accepted statement can write again with a fresh editor token');
  duplicate_change := second_change || '{"action":"navigate"}';
  perform life_test.ok(public.life_rule_record(fixture.owner,app_session,rules_key,
    duplicate_change,pg_temp.scoped_rule_test_proof(fixture.owner,fixture.other_phone,rules_key,defaults_revision,
      duplicate_change,'blocked',first_revision)) @> '{"applied":false,"stale":true}',
    'the transaction refuses a consumed revision even for a new rule with a current prior');
  perform life_test.ok(public.life_rule_record(fixture.owner,app_session,null,first_change,first_proof) @> '{"applied":false,"unsigned":true}',
    'an unverified old proof cannot be applied as an unsigned tightening');
end
$$;
savepoint phone_revisions;
select life_test.claim('security-fixture');
select pg_temp.check_unordered_phone_revisions(false);
rollback to phone_revisions;
select life_test.claim('security-fixture');
select pg_temp.check_unordered_phone_revisions(true);
rollback to phone_revisions;
release savepoint phone_revisions;

reset role;
savepoint new_rule_session;
insert into public.life_browser_sessions(user_id,id,device_id,generation,mode,task,started_at,expires_at)
  select owner,'99000000-0000-4000-8000-000000000018',other_phone,0,'watch','Watch a second sample',
    clock_timestamp(),clock_timestamp()+interval '5 minutes' from rule_session_fixture;
set local role authenticated;
select life_test.claim('security-fixture');
select life_test.ok(public.life_site_rules_snapshot(owner) @> '{"sessionId":"99000000-0000-4000-8000-000000000018"}'
  and public.life_site_rules_snapshot(owner)->>'revision' <> :'active_revision',
  'a new session on the same phone changes the shared context') from rule_session_fixture;
set local role service_role;
select life_test.ok(public.life_rule_record(owner,auth_session,:'other_rules_key',change,proof) @> '{"applied":false,"stale":true}',
  'the previous loaded revision is stale for ' || scope) from shared_active_rule_edits;
reset role;
update public.life_browser_sessions set ended_at = clock_timestamp(),end_reason = 'owner'
  where id = '99000000-0000-4000-8000-000000000018' and user_id in (select owner from rule_session_fixture);
set local role authenticated;
select life_test.claim('security-fixture');
select life_test.ok(public.life_site_rules_snapshot(owner)->>'sessionId' = other_session::text
  and public.life_site_rules_snapshot(owner)->>'revision' <> :'active_revision',
  'returning to the older session uses a fresh revision') from rule_session_fixture;
set local role service_role;
select life_test.ok(public.life_rule_record(owner,auth_session,:'other_rules_key',change,proof) @> '{"applied":false,"stale":true}',
  'returning to the older session cannot revive a pending ' || scope || ' approval') from shared_active_rule_edits;
rollback to new_rule_session;

set local role service_role;
select life_test.ok(public.life_rule_record(f.owner,o.session_id,:'original_rules_key',jsonb_build_object(
  'scope','permanent','targetKind','site','target','https://catalogue.invalid','action','read','decision','allow','revision',:'active_revision'),
  jsonb_build_object('statement',concat_ws(chr(10),'org.lemma.browser.rules/policy-edit/v1',:'original_rules_key',f.owner,
    f.original_phone,lpad('1',64,'0'),repeat('d',64),'site','https://catalogue.invalid','read','permanent','blocked','allow',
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

insert into public.life_site_groups(user_id,id,label,sites)
  select owner,'99000000-0000-4000-8000-000000000015','Archive',array['https://archive.invalid'] from rule_session_fixture;
insert into public.life_site_rules(user_id,group_id,action_class,decision,made_on,signed_statement,device_signature,signed_by_key_id)
  select f.owner,'99000000-0000-4000-8000-000000000015','navigate','allow','phone','fixture signed group statement',
    decode('3006020101020102','hex'),k.id from rule_session_fixture f join public.life_device_keys k
    on (k.user_id,k.key_id) = (f.owner,:'original_rules_key');
select life_test.ok(lemma_life.rule_choice(owner,'site','https://archive.invalid','navigate',null) @>
  '{"decision":"allow","unsigned":false,"policyEdit":{"statement":"fixture signed group statement","signatureBase64":"MAYCAQECAQI="}}',
  'a member origin inherits the group decision and its stored phone evidence') from rule_session_fixture;
insert into lemma_life.policy_edits(user_id,target_kind,target,action_class,decision,unsigned,applied)
  select owner,'group','_99000000-0000-4000-8000-000000000003','download','blocked',true,true from rule_session_fixture;
set local role authenticated;
select life_test.claim('security-fixture');
select public.life_block_site_rule('99000000-0000-4000-8000-000000000003','99000000-0000-4000-8000-000000000014','navigate',other_session)
  from rule_session_fixture;
select life_test.denies($sql$update public.life_site_groups set sites='{}'
  where id='99000000-0000-4000-8000-000000000003'$sql$);
reset role;
select life_test.ok(lemma_life.rule_choice(owner,'site','https://catalogue.invalid','navigate',null)->>'decision' = 'allow'
  and lemma_life.rule_choice(owner,'site','https://catalogue.invalid','navigate',other_session)->>'decision' = 'blocked',
  'a base session-only block stays in the matching session') from rule_session_fixture;

insert into public.life_sites(user_id,origin,label)
  select owner,'https://new-site.invalid','New site' from rule_session_fixture;
set local role authenticated;
select life_test.claim('security-fixture');
select public.life_site_rules_snapshot(owner)->>'revision' as unset_revision from rule_session_fixture \gset
select life_test.ok((select choice->'decision' = 'null'::jsonb
  from jsonb_array_elements(public.life_site_rules_snapshot(f.owner)->'targets') target
  cross join lateral jsonb_array_elements(target->'permanent') choice
  where target->>'target' = 'https://new-site.invalid' and choice->>'action' = 'read'),
  'the snapshot distinguishes an unset rule from a saved Block') from rule_session_fixture f;
select life_test.ok(public.life_site_rule_tighten(owner,jsonb_build_object(
  'targetKind','site','target','https://new-site.invalid','action','read','scope','permanent',
  'revision',:'unset_revision','sessionId',null::uuid,'decision','ask-every-time')) @> '{"applied":false,"unsigned":true}',
  'an unset default cannot be loosened unsigned') from rule_session_fixture;
select life_test.ok(public.life_site_rule_tighten(owner,jsonb_build_object(
  'targetKind','site','target','https://new-site.invalid','action','read','scope','permanent',
  'revision',:'unset_revision','sessionId',null::uuid,'decision','blocked')) @> '{"applied":true,"unsigned":true}',
  'web can save an explicit unsigned Block for a new site') from rule_session_fixture;
reset role;
select life_test.ok(lemma_life.rule_choice(owner,'site','https://new-site.invalid','read',null) @>
  '{"decision":"blocked","unsigned":true}', 'the explicit Block persists') from rule_session_fixture;

create function pg_temp.projected_read_rule(p_owner uuid,p_kind text,p_target text,p_scope text)
returns jsonb language sql stable as $$
  select rule from jsonb_array_elements(public.life_site_rules_snapshot(p_owner)->'targets') as t(target)
  cross join lateral jsonb_array_elements(t.target->p_scope) as r(rule)
  where t.target->>'kind' = p_kind and t.target->>'target' = p_target and r.rule->>'action' = 'read'
$$;
insert into public.life_site_groups(user_id,id,label,sites)
  select f.owner,g.id,g.label,g.sites from rule_session_fixture f cross join (values
    ('99000000-0000-4000-8000-000000000016'::uuid,'Session fixture',array['https://strict-member.invalid','https://overlap.invalid']),
    ('99000000-0000-4000-8000-000000000017'::uuid,'Overlap fixture',array['https://overlap.invalid'])
  ) g(id,label,sites);
insert into public.life_site_rules(user_id,group_id,action_class,decision,made_on,signed_statement,device_signature,signed_by_key_id)
  select f.owner,'99000000-0000-4000-8000-000000000016','read','allow','phone','fixture signed Allow',
    decode('3006020101020102','hex'),k.id from rule_session_fixture f join public.life_device_keys k
    on (k.user_id,k.key_id) = (f.owner,:'original_rules_key');

set local role authenticated;
select life_test.claim('security-fixture');
select life_test.ok(public.life_site_rule_tighten(owner,jsonb_build_object(
  'targetKind','site','target','https://overlap.invalid','action','read','scope','session','sessionId',other_session,
  'revision',public.life_site_rules_snapshot(owner)->>'sessionRevision','decision','ask-every-time')) @> '{"applied":true,"unsigned":true}',
  'an overlapping member can initially tighten its session decision') from rule_session_fixture;
select life_test.ok(public.life_site_rule_tighten(owner,jsonb_build_object(
  'targetKind','group','target','_99000000-0000-4000-8000-000000000017','action','read','scope','permanent','sessionId',null::uuid,
  'revision',public.life_site_rules_snapshot(owner)->>'revision','decision','blocked')) @> '{"applied":true,"unsigned":true}',
  'the second group can add a saved Block') from rule_session_fixture;
select life_test.ok(pg_temp.projected_read_rule(owner,'site','https://overlap.invalid','permanent')->>'decision' = 'blocked'
  and pg_temp.projected_read_rule(owner,'site','https://overlap.invalid','session')->>'decision' = 'blocked',
  'the strictest overlapping group also constrains a member with a session site rule') from rule_session_fixture;

select life_test.ok(public.life_site_rule_tighten(owner,jsonb_build_object(
  'targetKind','group','target','_99000000-0000-4000-8000-000000000016','action','read','scope','session','sessionId',other_session,
  'revision',public.life_site_rules_snapshot(owner)->>'sessionRevision','decision','blocked')) @> '{"applied":true,"unsigned":true}',
  'the group can block the current session while keeping its saved Allow') from rule_session_fixture;
select life_test.ok(pg_temp.projected_read_rule(owner,'site','https://strict-member.invalid','permanent')->>'decision' = 'allow'
  and pg_temp.projected_read_rule(owner,'site','https://strict-member.invalid','session')->>'decision' = 'blocked',
  'the untouched member inherits saved Allow and current-session Block') from rule_session_fixture;
select life_test.ok(public.life_site_rule_tighten(owner,jsonb_build_object(
  'targetKind','site','target','https://strict-member.invalid','action','read','scope','permanent','sessionId',null::uuid,
  'revision',public.life_site_rules_snapshot(owner)->>'revision','decision','ask-every-time')) @> '{"applied":true,"unsigned":true}',
  'the website can tighten the member site saved decision to Ask') from rule_session_fixture;
select life_test.ok(pg_temp.projected_read_rule(owner,'site','https://strict-member.invalid','permanent') @>
  '{"decision":"ask-every-time","unsigned":true}'
  and pg_temp.projected_read_rule(owner,'site','https://strict-member.invalid','session')->>'decision' = 'blocked',
  'a saved site Ask preserves the stricter current-session group Block') from rule_session_fixture;
select public.life_site_rules_snapshot(owner)->>'sessionRevision' as strict_session_revision from rule_session_fixture \gset

reset role;
select pg_temp.wait_for_fresh_rule_proof(owner,:'other_rules_key') from rule_session_fixture;
set local role service_role;
select life_test.ok(public.life_rule_authority(f.owner,o.session_id,:'other_rules_key',jsonb_build_object(
  'scope','session','sessionId',f.other_session,'targetKind','group','target','_99000000-0000-4000-8000-000000000016','action','read'))
  @> jsonb_build_object('phoneId',f.other_phone,'editRevision',:'strict_session_revision','priorDecision','blocked'),
  'live authority still binds a same-scope group edit to its enrolled phone and current prior')
  from rule_session_fixture f join life_test.owners o on o.id = f.owner;
select life_test.ok(public.life_rule_record(f.owner,o.session_id,:'other_rules_key',jsonb_build_object(
  'scope','session','sessionId',f.other_session,'targetKind','group','target','_99000000-0000-4000-8000-000000000016',
  'action','read','decision','ask-every-time','revision',:'strict_session_revision'),
  jsonb_build_object('statement',concat_ws(chr(10),'org.lemma.browser.rules/policy-edit/v1',:'other_rules_key',f.owner,
    f.other_phone,lpad('10',64,'0'),repeat('e',64),'group','_99000000-0000-4000-8000-000000000016','read',
    'session','blocked','ask-every-time',floor(extract(epoch from clock_timestamp())),
    ceil(extract(epoch from clock_timestamp()+interval '1 minute')),''),'signature','fixture verified same-scope proof'))
  @> '{"applied":true,"unsigned":false}', 'a verified phone edit can replace the stricter decision in its own scope')
  from rule_session_fixture f join life_test.owners o on o.id = f.owner;

set local role authenticated;
select life_test.claim('security-fixture');
select life_test.ok(pg_temp.projected_read_rule(owner,'group','_99000000-0000-4000-8000-000000000016','session') @>
  '{"decision":"ask-every-time","unsigned":false,"policyEdit":{"signatureBase64":"fixture verified same-scope proof"}}'
  and pg_temp.projected_read_rule(owner,'site','https://strict-member.invalid','session') @>
    '{"decision":"ask-every-time","unsigned":true}'
  and pg_temp.projected_read_rule(owner,'site','https://overlap.invalid','session')->>'decision' = 'blocked',
  'proof stays on its group row, equal site decisions keep their own provenance, and overlapping Blocks persist')
  from rule_session_fixture;

select life_test.ok(public.life_site_rule_tighten(owner,jsonb_build_object(
  'targetKind','group','target','_99000000-0000-4000-8000-000000000016','action','read','scope','permanent','sessionId',null::uuid,
  'revision',public.life_site_rules_snapshot(owner)->>'revision','decision','ask-every-time')) @> '{"applied":true,"unsigned":true}',
  'the owner sets a saved group Ask that can mask a saved site Allow') from rule_session_fixture;

savepoint exact_scoped_prior;
reset role;
do $$
declare
  fixture rule_session_fixture;
  scenario record;
  app_session uuid;
  rules_key text;
  defaults_revision text;
  proposal jsonb;
  signed_proof jsonb;
  phone_revision integer := 31;
begin
  perform life_test.claim('security-fixture');
  select * into strict fixture from rule_session_fixture;
  select session_id into strict app_session from life_test.owners where id = fixture.owner;
  select key_id,installed_defaults_revision into strict rules_key,defaults_revision from public.life_device_keys
    where (user_id,app_device_id,purpose) = (fixture.owner,fixture.other_phone,'rules') and revoked_at is null;
  perform pg_temp.wait_for_fresh_rule_proof(fixture.owner,rules_key);
  for scenario in select * from (values
    ('https://new-site.invalid','session','blocked','ask-every-time'),
    ('https://strict-member.invalid','permanent','ask-every-time','session-only')
  ) examples(target,scope,effective,scoped) loop
    proposal := jsonb_build_object('targetKind','site','target',scenario.target,'action','read','scope',scenario.scope,
      'sessionId',case when scenario.scope = 'session' then fixture.other_session end,
      'revision',public.life_site_rules_snapshot(fixture.owner)->>'revision','decision',scenario.scoped);
    signed_proof := pg_temp.scoped_rule_test_proof(fixture.owner,fixture.other_phone,rules_key,defaults_revision,
      proposal,scenario.effective,lpad(to_hex(phone_revision),64,'0'));
    perform life_test.ok(public.life_rule_record(fixture.owner,app_session,rules_key,proposal,signed_proof)
      @> '{"applied":true,"unsigned":false}','a previous phone edit establishes the exact scoped decision');
    phone_revision := phone_revision + 1;
    perform life_test.ok(pg_temp.projected_read_rule(fixture.owner,'site',scenario.target,scenario.scope)
      @> jsonb_build_object('decision',scenario.effective,'scopedDecision',scenario.scoped),
      'the owner snapshot preserves both the effective restriction and the editable scope');

    proposal := proposal || jsonb_build_object('revision',public.life_site_rules_snapshot(fixture.owner)->>'revision','decision','allow');
    perform life_test.ok(public.life_rule_authority(fixture.owner,app_session,rules_key,proposal)->>'priorDecision' = scenario.scoped,
      'signature authority reads the exact scoped prior');
    perform life_test.ok(public.life_site_rule_tighten(fixture.owner,proposal) @> '{"applied":false,"unsigned":true}',
      'the same desired change remains forbidden as an unsigned edit');
    signed_proof := pg_temp.scoped_rule_test_proof(fixture.owner,fixture.other_phone,rules_key,defaults_revision,
      proposal,scenario.effective,lpad(to_hex(phone_revision),64,'0'));
    perform life_test.ok(public.life_rule_record(fixture.owner,app_session,rules_key,proposal,signed_proof)
      @> '{"applied":false,"unsigned":true}','a signature claiming the stricter effective prior fails the transaction recheck');
    signed_proof := pg_temp.scoped_rule_test_proof(fixture.owner,fixture.other_phone,rules_key,defaults_revision,
      proposal,scenario.scoped,lpad(to_hex(phone_revision),64,'0'));
    perform life_test.ok(public.life_rule_record(fixture.owner,app_session,rules_key,proposal,signed_proof)
      @> '{"applied":true,"unsigned":false}','the authorized exact-scope loosening applies');
    phone_revision := phone_revision + 1;
    perform life_test.ok(pg_temp.projected_read_rule(fixture.owner,'site',scenario.target,scenario.scope)
      @> jsonb_build_object('decision',scenario.effective,'scopedDecision','allow'),
      'the stricter saved or inherited decision still governs the action');
  end loop;
end
$$;
rollback to savepoint exact_scoped_prior;
release savepoint exact_scoped_prior;

select public.life_site_rules_snapshot(owner)->>'revision' as masked_site_revision from rule_session_fixture \gset
reset role;
create temporary table masked_site_receipt as
  select f.owner,o.session_id as auth_session,f.other_session,
    jsonb_build_object('targetKind','site','target','https://strict-member.invalid','action','read','scope','permanent',
      'sessionId',null::uuid,'revision',:'masked_site_revision','decision','allow') as change,
    jsonb_build_object('statement',concat_ws(chr(10),'org.lemma.browser.rules/policy-edit/v1',:'other_rules_key',f.owner,
      f.other_phone,lpad('40',64,'0'),repeat('e',64),'site','https://strict-member.invalid','read',
      'permanent','ask-every-time','allow',floor(extract(epoch from clock_timestamp())),
      ceil(extract(epoch from clock_timestamp()+interval '1 minute')),''),'signature','fixture verified masked proof') as proof
  from rule_session_fixture f join life_test.owners o on o.id = f.owner;
grant select on masked_site_receipt to authenticated,service_role;
set local role service_role;
select life_test.ok(public.life_rule_record(owner,auth_session,:'other_rules_key',change,proof) @> '{"applied":true,"unsigned":false}',
  'Core commits the verified site Allow') from masked_site_receipt;
set local role authenticated;
select life_test.claim('security-fixture');
select life_test.ok(pg_temp.projected_read_rule(owner,'site','https://strict-member.invalid','permanent') @>
    '{"decision":"ask-every-time","unsigned":true}'
  and public.life_site_rules_snapshot(owner)->>'revision' <> :'masked_site_revision'
  and public.life_site_rule_accepted(owner,change,proof),
  'the receipt confirms the committed site Allow while the stricter group Ask remains effective') from masked_site_receipt;
select life_test.ok(not public.life_site_rule_accepted(owner,change || jsonb_build_object('scope','session','sessionId',other_session),proof)
  and not public.life_site_rule_accepted(owner,change || jsonb_build_object('revision',public.life_site_rules_snapshot(owner)->>'revision'),proof)
  and not public.life_site_rule_accepted(owner,change,proof || '{"signature":"different"}'::jsonb),
  'changing scope, prior revision or signature cannot confirm a different edit') from masked_site_receipt;
select life_test.denies($sql$select public.life_site_rule_accepted(gen_random_uuid(),change,proof)
  from masked_site_receipt$sql$);
select life_test.claim('security-fixture',true);
select life_test.denies($sql$select public.life_site_rule_accepted(owner,change,proof)
  from masked_site_receipt$sql$);

reset role;
select life_test.claim('security-fixture');
create temporary table group_membership_proof as
  select f.owner,o.session_id as auth_session,change,
    pg_temp.scoped_rule_test_proof(f.owner,f.other_phone,:'other_rules_key',repeat('e',64),change,'blocked',lpad('41',64,'0')) as proof
  from rule_session_fixture f join life_test.owners o on o.id = f.owner
  cross join lateral (select jsonb_build_object('targetKind','group','target','_99000000-0000-4000-8000-000000000017',
    'action','read','scope','permanent','decision','allow','revision',public.life_site_rules_snapshot(f.owner)->>'revision') as change) c;
grant select on group_membership_proof to service_role;
savepoint unchanged_group;
set local role service_role;
select life_test.ok(public.life_rule_record(owner,auth_session,:'other_rules_key',change,proof)
  @> '{"applied":true,"unsigned":false}','the pending signed approval is valid for the original group') from group_membership_proof;
rollback to unchanged_group;
release savepoint unchanged_group;

set local role authenticated;
update public.life_site_groups set sites = sites || array['https://new-member.invalid']
  where id = '99000000-0000-4000-8000-000000000017';
select public.life_site_rules_snapshot(owner)->>'revision' as expanded_group_revision from rule_session_fixture \gset
set local role service_role;
select life_test.ok((public.life_rule_authority(owner,auth_session,:'other_rules_key',change)->>'proofNotBefore')::bigint
    > split_part(proof->>'statement',chr(10),13)::bigint
  and public.life_rule_record(owner,auth_session,:'other_rules_key',change || jsonb_build_object('revision',:'expanded_group_revision'),proof)
    @> '{"applied":false,"unsigned":true}',
  'a prior signed group approval remains invalid after adding a site even with a current editor token') from group_membership_proof;
reset role;
select life_test.ok(lemma_life.rule_choice(owner,'site','https://new-member.invalid','read',null)->>'decision' = 'blocked',
  'the newly added site retains the group Block') from rule_session_fixture;
rollback;
\echo OS-L19 phone revisions, policy-change replay protection, owner scope, and unsigned rules passed
