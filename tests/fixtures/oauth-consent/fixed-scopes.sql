create function pg_temp.assert_true(condition boolean, description text) returns void language plpgsql as $$
begin
  if condition is distinct from true then raise exception 'OS-L15: %', description; end if;
end
$$;

create function pg_temp.reject(command text, expected_state text) returns void language plpgsql as $$
begin
  begin
    execute command;
  exception when others then
    if sqlstate = expected_state then return; end if;
    raise exception 'OS-L15: expected %, got %: %', expected_state, sqlstate, sqlerrm;
  end;
  raise exception 'OS-L15: expected an error from %', command;
end
$$;

insert into auth.users values ('10000000-0000-0000-0000-000000000001'), ('10000000-0000-0000-0000-000000000002');
insert into auth.sessions(id, user_id) values ('20000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-000000000001');
insert into auth.oauth_clients(id, client_name) values
  ('30000000-0000-0000-0000-000000000001', 'Fixture app'), ('30000000-0000-0000-0000-000000000002', 'Separate fixture app');
insert into auth.oauth_authorizations(authorization_id, user_id, client_id, status, authorization_code, code_challenge_method, created_at, expires_at)
select fixture.name, fixture.user_id::uuid, fixture.client_id::uuid, fixture.status, fixture.code, fixture.method,
  clock_timestamp() - interval '1 minute', clock_timestamp() + fixture.expiry
from (values
  ('approved-fixture', '10000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001', 'pending', null, 's256', interval '5 minutes'),
  ('unprepared-fixture', '10000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001', 'approved', 'orphan-code', 's256', interval '5 minutes'),
  ('denied-fixture', '10000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001', 'denied', null, 's256', interval '5 minutes'),
  ('pending-fixture', '10000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001', 'pending', null, 's256', interval '5 minutes'),
  ('foreign-fixture', '10000000-0000-0000-0000-000000000002', '30000000-0000-0000-0000-000000000001', 'approved', 'foreign-code', 's256', interval '5 minutes'),
  ('expired-fixture', '10000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001', 'approved', 'expired-code', 's256', interval '-1 second'),
  ('plain-fixture', '10000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001', 'approved', 'plain-code', 'plain', interval '5 minutes'),
  ('zero-scope-fixture', '10000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000002', 'pending', null, 's256', interval '5 minutes'),
  ('older-selection', '10000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001', 'pending', null, 's256', interval '5 minutes'),
  ('narrower-selection', '10000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001', 'pending', null, 's256', interval '5 minutes'),
  ('before-clear-fixture', '10000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001', 'pending', null, 's256', interval '5 minutes'),
  ('before-stop-fixture', '10000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001', 'pending', null, 's256', interval '5 minutes')
) as fixture(name, user_id, client_id, status, code, method, expiry);
insert into auth.oauth_consents(user_id, client_id) values
  ('10000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001'),
  ('10000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000002');

begin;
set local role anon;
select pg_temp.reject($q$select public.life_record_oauth_consent('approved-fixture', '30000000-0000-0000-0000-000000000001', array['life.browser'])$q$, '42501');

set local role authenticated;
select pg_temp.reject($q$select * from lemma_life.oauth_consent_receipts$q$, '42501');
set local request.jwt.claims = '{"iss":"https://yemqnhnztlbyxmjxidis.supabase.co/auth/v1","aud":"authenticated","role":"authenticated","is_anonymous":false,"sub":"10000000-0000-0000-0000-000000000001","session_id":"20000000-0000-0000-0000-000000000001","client_id":"30000000-0000-0000-0000-000000000001"}';
select pg_temp.reject($q$select public.life_record_oauth_consent('approved-fixture', '30000000-0000-0000-0000-000000000001', array['life.browser'])$q$, '42501');
select set_config('request.jwt.claims', (current_setting('request.jwt.claims')::jsonb - 'client_id')::text, true);

do $$
declare
  choices text[];
  authorization_key text;
begin
  foreach choices slice 1 in array array[
    array['life.browser', 'life.admin'], array['life.browser', 'life.browser'], array['life.browser', null],
    array['life.browser', 'email'], array['life.browser', 'money.read'], array['life.browser', ' LIFE.WATCH']
  ] loop
    perform pg_temp.reject(format('select public.life_record_oauth_consent(%L, %L, %L::text[])',
      'approved-fixture', '30000000-0000-0000-0000-000000000001', choices), '22023');
  end loop;
  foreach authorization_key in array array['denied-fixture', 'pending-fixture', 'foreign-fixture', 'expired-fixture', 'plain-fixture', 'unprepared-fixture', 'fabricated-fixture'] loop
    perform pg_temp.reject(format('select public.life_record_oauth_consent(%L, %L, array[%L])',
      authorization_key, '30000000-0000-0000-0000-000000000001', 'life.browser'), '42501');
  end loop;
end
$$;
select pg_temp.reject($q$select public.life_record_oauth_consent('approved-fixture', '30000000-0000-0000-0000-000000000002', array['life.browser'])$q$, '42501');
select pg_temp.reject($q$select public.life_record_oauth_consent('approved-fixture', '30000000-0000-0000-0000-000000000001', null)$q$, '22023');
select pg_temp.reject($q$select public.life_record_oauth_consent('approved-fixture', '30000000-0000-0000-0000-000000000001', array[['life.browser'], ['life.watch']])$q$, '22023');
select pg_temp.reject($q$insert into public.life_clients(user_id, oauth_client_id, label) values ('10000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001', 'bypass')$q$, '42501');
select pg_temp.assert_true((select count(*) from public.life_clients) = 0 and (select count(*) from public.life_policy) = 0, 'rejected requests are side-effect free');
select pg_temp.assert_true(public.life_oauth_consent_recovery('unprepared-fixture')->>'clientId' = '30000000-0000-0000-0000-000000000001', 'recovery finds the approved client');
select pg_temp.assert_true(public.life_oauth_consent_recovery('foreign-fixture') is null and public.life_oauth_consent_recovery('pending-fixture') is null, 'recovery is limited to the owner and approved requests');

select public.life_prepare_oauth_consent('approved-fixture', '30000000-0000-0000-0000-000000000001',
  array['life.watch', 'life.lookup', 'life.propose', 'life.items.read', 'life.context.read', 'life.browser']);
select public.life_prepare_oauth_consent('approved-fixture', '30000000-0000-0000-0000-000000000001',
  array['life.browser', 'life.context.read', 'life.items.read', 'life.lookup', 'life.propose', 'life.watch']);
select pg_temp.reject($q$select public.life_prepare_oauth_consent('approved-fixture', '30000000-0000-0000-0000-000000000001', array['life.browser'])$q$, '22023');
select public.life_prepare_oauth_consent('zero-scope-fixture', '30000000-0000-0000-0000-000000000002', array[]::text[]);
select public.life_prepare_oauth_consent('older-selection', '30000000-0000-0000-0000-000000000001', array['life.lookup']);
select public.life_prepare_oauth_consent('narrower-selection', '30000000-0000-0000-0000-000000000001', array['life.browser']);
select public.life_prepare_oauth_consent('before-clear-fixture', '30000000-0000-0000-0000-000000000001', array['life.browser']);
select pg_temp.assert_true((select count(*) from public.life_grants) = 0 and (select count(*) from public.life_policy) = 0, 'preparation creates no policy or grants');
select pg_temp.reject($q$select public.life_record_oauth_consent('approved-fixture', '30000000-0000-0000-0000-000000000001', array['life.browser'])$q$, '42501');

reset role;
update auth.oauth_authorizations set status = 'approved', authorization_code = authorization_id
where authorization_id in ('approved-fixture', 'zero-scope-fixture', 'older-selection', 'narrower-selection', 'before-clear-fixture');
set local role authenticated;
select public.life_record_oauth_consent('approved-fixture', '30000000-0000-0000-0000-000000000001',
  array['life.watch', 'life.lookup', 'life.propose', 'life.items.read', 'life.context.read', 'life.browser']);
select public.life_record_oauth_consent('approved-fixture', '30000000-0000-0000-0000-000000000001',
  array['life.browser', 'life.context.read', 'life.items.read', 'life.lookup', 'life.propose', 'life.watch']);
select pg_temp.reject($q$select public.life_record_oauth_consent('approved-fixture', '30000000-0000-0000-0000-000000000001', array['life.browser'])$q$, '22023');
select pg_temp.assert_true((select array_agg(scope order by scope) from public.life_grants) =
  array['life.browser', 'life.context.read', 'life.items.read', 'life.lookup', 'life.propose', 'life.watch'], 'exact fixed set and no retry duplicates');
select pg_temp.assert_true((select array_agg(extract(epoch from expires_at - issued_at)::integer order by scope) from public.life_grants) =
  array[900, 86400, 86400, 900, 3600, 900], 'standing grants honor the OS-L6 expiry bounds');
select pg_temp.assert_true((select count(*) from public.life_access_requests where decision = 'approved') = 6, 'each grant has an owner decision');
select pg_temp.assert_true((select label from public.life_clients where oauth_client_id = '30000000-0000-0000-0000-000000000001') =
  'Fixture app', 'registration uses the server-side client identity');

select public.life_record_oauth_consent('zero-scope-fixture', '30000000-0000-0000-0000-000000000002', array[]::text[]);
select public.life_record_oauth_consent('zero-scope-fixture', '30000000-0000-0000-0000-000000000002', array[]::text[]);
select pg_temp.reject($q$select public.life_record_oauth_consent('zero-scope-fixture', '30000000-0000-0000-0000-000000000002', array['life.browser'])$q$, '22023');
select pg_temp.assert_true((select count(*) from public.life_clients) = 2 and (select count(*) from public.life_grants) = 6, 'zero scopes register without grants');

reset role;
-- An expired standing grant could become current again if the clock rolls back.
update public.life_grants set issued_at = clock_timestamp() - interval '1 day', expires_at = clock_timestamp() - interval '1 hour'
where scope = 'life.context.read';
insert into public.life_access_requests (user_id, id, client_id, scope, requested_seconds, generation, deadline_at)
select user_id, '40000000-0000-0000-0000-000000000001', id, 'life.watch', 60, 0, clock_timestamp() + interval '1 minute'
from public.life_clients where oauth_client_id = '30000000-0000-0000-0000-000000000001';
set local role authenticated;
select lemma_life.decide_access('40000000-0000-0000-0000-000000000001', true);
select public.life_record_oauth_consent('narrower-selection', '30000000-0000-0000-0000-000000000001', array['life.browser']);
select pg_temp.assert_true((select array_agg(scope order by scope) from public.life_grants where revoked_at is null) =
  array['life.browser', 'life.watch'], 'narrower consent replaces standing grants and preserves a separate approved request');
select pg_temp.assert_true((select revoked_at is not null from public.life_grants where scope = 'life.context.read'),
  'replacement revokes expired grants against clock rollback');
select pg_temp.reject($q$select public.life_record_oauth_consent('older-selection', '30000000-0000-0000-0000-000000000001', array['life.lookup'])$q$, '42501');

reset role;
update auth.oauth_consents set revoked_at = clock_timestamp() where client_id = '30000000-0000-0000-0000-000000000001';
update public.life_grants set issued_at = clock_timestamp() - interval '2 hours', expires_at = clock_timestamp() - interval '1 hour 55 minutes'
where scope = 'life.browser' and revoked_at is null;
set local role authenticated;
select pg_temp.reject($q$select public.life_record_oauth_consent('before-clear-fixture', '30000000-0000-0000-0000-000000000001', array['life.browser'])$q$, '42501');
select pg_temp.reject($q$select public.life_clear_oauth_consent('foreign-fixture', '30000000-0000-0000-0000-000000000001', 0, null)$q$, '42501');
reset role;
update auth.oauth_consents set revoked_at = null where client_id = '30000000-0000-0000-0000-000000000001';
set local role authenticated;
select set_config('lemma_test.clear_snapshot', public.life_oauth_consent_recovery('before-clear-fixture')::text, true);
create function pg_temp.try_clear_snapshot() returns boolean language sql as $$
  select public.life_clear_oauth_consent('before-clear-fixture', '30000000-0000-0000-0000-000000000001',
    (current_setting('lemma_test.clear_snapshot')::jsonb ->> 'revision')::bigint,
    (current_setting('lemma_test.clear_snapshot')::jsonb ->> 'grantedAt')::timestamptz)
$$;
select pg_temp.assert_true(pg_temp.try_clear_snapshot(), 'the observed owner approval can be cleared once');
select pg_temp.assert_true((select array_agg(scope) from public.life_grants where revoked_at is null) =
  array['life.watch'], 'clearing an approval revokes its standing permissions');
reset role;
update auth.oauth_consents set granted_at = clock_timestamp() where client_id = '30000000-0000-0000-0000-000000000001';
set local role authenticated;
select pg_temp.assert_true(not pg_temp.try_clear_snapshot() and public.life_oauth_consent_recovery('before-clear-fixture') is null,
  'an old Clear attempt cannot remove a newer approval or reopen the old recovery');
select pg_temp.reject($q$select public.life_record_oauth_consent('before-clear-fixture', '30000000-0000-0000-0000-000000000001', array['life.browser'])$q$, '42501');

select public.life_prepare_oauth_consent('before-stop-fixture', '30000000-0000-0000-0000-000000000001', array['life.browser']);
reset role;
update auth.oauth_authorizations set status = 'approved', authorization_code = authorization_id where authorization_id = 'before-stop-fixture';
set local role authenticated;
select public.life_stop_all();
select pg_temp.reject($q$select public.life_record_oauth_consent('before-stop-fixture', '30000000-0000-0000-0000-000000000001', array['life.browser'])$q$, '42501');
select pg_temp.assert_true((select count(*) from public.life_grants where revoked_at is null) = 0, 'Stop remains authoritative');
reset role;
update public.life_policy set enabled = true;
-- Simulate Auth and Stop clocks ordering the old request's creation after Stop.
-- The prepared generation must still prevent the old approval from taking effect.
update auth.oauth_authorizations set created_at = clock_timestamp() where authorization_id = 'before-stop-fixture';
set local role authenticated;
select pg_temp.reject($q$select public.life_record_oauth_consent('before-stop-fixture', '30000000-0000-0000-0000-000000000001', array['life.browser'])$q$, '42501');
select pg_temp.assert_true((select count(*) from public.life_grants where revoked_at is null) = 0, 'an old OAuth request cannot cross Stop');
rollback;

select 'OS-L15 fixed scopes, first-party authority, bounded grants, retries, scope replacement, recovery and Stop passed';
