-- Run with psql -X -U postgres -d lemma_os_l6_test -f supabase/tests/life_01_access.sql
-- on an isolated local PostgreSQL 17 cluster. Use a new fixture database for each
-- run and drop it afterward. The only Auth data here is synthetic.
\set ON_ERROR_STOP on

do $$
begin
  if current_database() !~ '^lemma_os_l6_test(_[0-9a-f]{32})?$' or current_user <> 'postgres'
     or inet_client_addr() is not null or current_setting('server_version_num')::int / 10000 <> 17
     or exists (select from pg_namespace where nspname in ('auth', 'lemma_life', 'life_test', 'life_test_connections'))
     or exists (select from pg_tables where schemaname = 'public') then
    raise exception 'Use a fresh OS-L6 fixture database on an isolated PostgreSQL 17 Unix socket';
  end if;
end
$$;

set statement_timeout = '20s';
begin;
do $$
declare
  role_name text;
begin
  foreach role_name in array array['anon', 'authenticated', 'service_role'] loop
    if not exists (select from pg_roles where rolname = role_name) then
      if role_name = 'service_role' then
        create role service_role nologin bypassrls;
      else
        execute format('create role %I nologin', role_name);
      end if;
    end if;
  end loop;
end
$$;

create schema auth;
create table auth.users(id uuid primary key);
create table auth.sessions(id uuid primary key, user_id uuid references auth.users(id),
  oauth_client_id uuid, not_after timestamptz);
create table auth.oauth_clients(id uuid primary key, deleted_at timestamptz);
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;

\ir ../migrations/20261203083839_life_01_access.sql

create schema life_test;
create schema life_test_connections;
create extension dblink with schema life_test_connections;
grant usage on schema life_test to anon, authenticated, service_role;

create table life_test.ids(name text primary key, id uuid not null default gen_random_uuid());
grant select on life_test.ids to anon, authenticated, service_role;
grant insert on life_test.ids to authenticated;

create function life_test.assert_true(condition boolean, description text)
returns void language plpgsql as $$
begin
  if condition is distinct from true then
    raise exception 'OS-L6: %', description;
  end if;
end
$$;

create function life_test.expect_error(command text, expected_state text)
returns void language plpgsql as $$
begin
  begin
    execute command;
  exception when others then
    if sqlstate = expected_state then
      return;
    end if;
    raise exception 'OS-L6: expected % for %, got %: %', expected_state, command, sqlstate, sqlerrm;
  end;
  raise exception 'OS-L6: expected % for %, got success', expected_state, command;
end
$$;

create function life_test.id(p_name text)
returns uuid language sql stable as $$
  select id from life_test.ids where name = p_name
$$;

create function life_test.claims(p_subject text, p_session text)
returns jsonb language sql stable as $$
  select jsonb_build_object('iss', 'https://yemqnhnztlbyxmjxidis.supabase.co/auth/v1',
    'aud', 'authenticated', 'role', 'authenticated', 'is_anonymous', false,
    'sub', life_test.id(p_subject), 'session_id', life_test.id(p_session))
$$;

create function life_test.add_request(
  p_name text, p_owner text default 'owner', p_client text default 'client',
  p_scope text default 'life.browser', p_seconds int default 900, p_generation bigint default 0,
  p_created_at timestamptz default statement_timestamp(),
  p_deadline_at timestamptz default statement_timestamp() + interval '1 day'
)
returns void language plpgsql as $$
declare
  request_id uuid;
begin
  insert into life_test.ids(name) values (p_name) returning id into request_id;
  insert into public.life_access_requests
    (user_id, id, client_id, scope, requested_seconds, generation, created_at, deadline_at)
  values (life_test.id(p_owner), request_id, life_test.id(p_client), p_scope, p_seconds,
    p_generation, p_created_at, p_deadline_at);
end
$$;

create function life_test.decide(p_request text, p_approve boolean default true)
returns uuid language sql as $$
  select lemma_life.decide_access(life_test.id(p_request), p_approve)
$$;

create function life_test.allows(
  p_owner text default 'owner', p_client text default 'client', p_grant text default 'grant',
  p_scope text default 'life.browser', p_oauth_client text default 'app', p_session text default 'oauth'
)
returns boolean language sql as $$
  select lemma_life.grant_allows(life_test.id(p_owner), life_test.id(p_client), life_test.id(p_grant),
    p_scope, life_test.id(p_oauth_client), life_test.id(p_session))
$$;

create function life_test.owner_state(p_owner uuid)
returns jsonb language sql stable as $$
  select jsonb_build_object(
    'policy', (select to_jsonb(p) from public.life_policy p where p.user_id = p_owner),
    'clients', (select jsonb_agg(c order by c.id) from public.life_clients c where c.user_id = p_owner),
    'requests', (select jsonb_agg(r order by r.id) from public.life_access_requests r where r.user_id = p_owner),
    'grants', (select jsonb_agg(g order by g.id) from public.life_grants g where g.user_id = p_owner),
    'audit', (select jsonb_agg(u order by u.request_key) from public.life_grant_uses u where u.user_id = p_owner)
  )
$$;

create function life_test.record_use(p_owner text, p_key text, p_client text, p_grant text, p_decision text)
returns void language sql as $$
  insert into public.life_grant_uses(user_id, request_key, client_id, grant_id, scope, decision)
  values (life_test.id(p_owner), life_test.id(p_key), life_test.id(p_client), life_test.id(p_grant),
    'life.browser', p_decision)
$$;

create table life_test.receipts(name text primary key, receipt jsonb not null);
grant insert on life_test.receipts to authenticated;

-- Check the migrated relations before seeding the synthetic owners.
do $$
declare
  table_name text;
  row_count bigint;
begin
  for table_name in select unnest(array[
    'life_policy', 'life_clients', 'life_access_requests', 'life_grants', 'life_grant_uses'
  ]) loop
    perform life_test.assert_true(
      (select rowsecurity from pg_tables where schemaname = 'public' and tablename = table_name),
      table_name || ' must enable RLS');
    execute format('select count(*) from public.%I', table_name) into row_count;
    perform life_test.assert_true(row_count = 0, table_name || ' must start empty');
  end loop;
end
$$;

insert into life_test.ids(name) select unnest(array[
  'owner', 'other', 'fresh', 'app', 'second_app', 'other_app', 'unknown_app',
  'client', 'second_client', 'other_client', 'fresh_client',
  'session', 'other_session', 'fresh_session', 'oauth', 'second_oauth',
  'other_oauth', 'fresh_oauth', 'expired_oauth', 'expired_session', 'unknown_session',
  'audit_key', 'denied_key', 'invalid_key'
]);
insert into auth.users select id from life_test.ids where name in ('owner', 'other', 'fresh');
insert into auth.oauth_clients(id) select id from life_test.ids where name in ('app', 'second_app', 'other_app');
insert into auth.sessions
select life_test.id(session_name), life_test.id(owner_name), life_test.id(app_name), expires
from (values
  ('session', 'owner', null, null::timestamptz),
  ('other_session', 'other', null, null),
  ('fresh_session', 'fresh', null, null),
  ('oauth', 'owner', 'app', null),
  ('second_oauth', 'owner', 'second_app', null),
  ('other_oauth', 'other', 'other_app', null),
  ('fresh_oauth', 'fresh', 'app', null),
  ('expired_oauth', 'owner', 'app', clock_timestamp()),
  ('expired_session', 'owner', null, clock_timestamp())
) as sessions(session_name, owner_name, app_name, expires);

insert into public.life_policy(user_id) values (life_test.id('owner')), (life_test.id('other'));
insert into public.life_clients(user_id, id, oauth_client_id, label)
values
  (life_test.id('owner'), life_test.id('client'), life_test.id('app'), 'Synthetic'),
  (life_test.id('owner'), life_test.id('second_client'), life_test.id('second_app'), 'Synthetic'),
  (life_test.id('other'), life_test.id('other_client'), life_test.id('other_app'), 'Synthetic'),
  (life_test.id('fresh'), life_test.id('fresh_client'), life_test.id('app'), 'Synthetic');

do $$
declare
  bound record;
  invalid_scope text;
  invalid_seconds int;
begin
  perform life_test.assert_true(
    (select bool_and(not enabled and generation = 0 and stopped_at is null) from public.life_policy),
    'policy must default disabled');
  perform life_test.assert_true((select bool_and(status = 'disabled') from public.life_clients),
    'client must default disabled');
  perform life_test.expect_error(
    'insert into public.life_clients(user_id, oauth_client_id, label)
     values (life_test.id(''owner''), life_test.id(''app''), ''duplicate'')', '23505');
  perform life_test.expect_error(
    'insert into public.life_clients(user_id, oauth_client_id, label)
     values (life_test.id(''owner''), life_test.id(''unknown_app''), ''unknown'')', '23503');
  set constraints all immediate;
  perform life_test.expect_error('select life_test.add_request(''foreign'', ''other'', ''client'')', '23503');
  foreach invalid_scope in array array['', '*', 'life.*', 'life.browser.extra'] loop
    perform life_test.expect_error(
      format('select life_test.add_request(''bad_scope'', p_scope => %L)', invalid_scope), '23514');
  end loop;
  foreach invalid_seconds in array array[0, -1] loop
    perform life_test.expect_error(
      format('select life_test.add_request(''bad_seconds'', p_seconds => %s)', invalid_seconds), '23514');
  end loop;
  for bound in select * from (values
    ('life.context.read', 86400), ('life.items.read', 86400), ('life.propose', 3600),
    ('life.browser', 900), ('life.watch', 900), ('life.lookup', 900)
  ) as bounds(scope, seconds) loop
    perform life_test.add_request(bound.scope, p_scope => bound.scope, p_seconds => bound.seconds);
    perform life_test.expect_error(
      format('select life_test.add_request(''too_long'', p_scope => %L, p_seconds => %s)',
        bound.scope, bound.seconds + 1), '23514');
  end loop;

  perform life_test.add_request('approve');
  perform life_test.add_request('deny');
  perform life_test.add_request('cancel');
  perform life_test.add_request('stale', p_generation => 1);
  perform life_test.add_request('expired_grant_request');
  perform life_test.add_request('future_grant_request');
  perform life_test.add_request('revoked_grant_request');
  perform life_test.add_request('other_request', 'other', 'other_client');
  perform life_test.add_request('fresh_request', 'fresh', 'fresh_client');
  perform life_test.add_request('fresh_approved', 'fresh', 'fresh_client');
  perform life_test.add_request('skewed', p_created_at => clock_timestamp() + interval '1 hour',
    p_deadline_at => clock_timestamp() + interval '2 hours');
  perform life_test.add_request('overdue', p_created_at => clock_timestamp() - interval '2 hours',
    p_deadline_at => clock_timestamp() - interval '1 hour');

  perform set_config('request.jwt.claims', life_test.claims('owner', 'session')::text, true);
  set local role authenticated;
  perform life_test.expect_error('select life_test.decide(''approve'')', '42501');
  reset role;

  update public.life_policy set enabled = true;
  set local role authenticated;
  perform life_test.expect_error('select life_test.decide(''approve'')', '42501');
  reset role;
  update public.life_clients set status = 'active';

  set local role authenticated;
  perform life_test.expect_error('select life_test.decide(''other_request'')', '42501');
  perform life_test.expect_error('select life_test.decide(''stale'')', '42501');
  perform life_test.expect_error('select life_test.decide(''skewed'')', '42501');
  perform life_test.expect_error('select life_test.decide(''overdue'', false)', '42501');
  insert into life_test.ids values
    ('grant', life_test.decide('approve')), ('expired_grant', life_test.decide('expired_grant_request')),
    ('future_grant', life_test.decide('future_grant_request')),
    ('revoked_grant', life_test.decide('revoked_grant_request'));
  perform life_test.assert_true(life_test.decide('deny', false) is null, 'denial must issue no grant');
  perform life_test.expect_error('select life_test.decide(''deny'')', '42501');
  perform life_test.expect_error('select life_test.decide(''approve'')', '42501');

  perform set_config('request.jwt.claims', life_test.claims('other', 'other_session')::text, true);
  insert into life_test.ids values ('other_grant', life_test.decide('other_request'));
  reset role;

  perform life_test.expect_error(
    'update public.life_access_requests set decision = ''approved'', decided_at = clock_timestamp()
     where id = life_test.id(''skewed'')', '23514');
  perform life_test.expect_error(
    'update public.life_access_requests set decision = ''denied'', decided_at = clock_timestamp()
     where id = life_test.id(''overdue'')', '23514');
  perform life_test.assert_true((
    select expires_at - issued_at = interval '900 seconds'
      and tstzrange(issued_at, expires_at, '[)') @> issued_at
      and not (tstzrange(issued_at, expires_at, '[)') @> expires_at)
    from public.life_grants where id = life_test.id('grant')
  ), 'issued grant must have the requested half-open expiry window');
  perform life_test.expect_error(
    'update public.life_grants set expires_at = issued_at + interval ''901 seconds''
     where id = life_test.id(''grant'')', '23514');
  perform life_test.expect_error(
    'update public.life_grants set expires_at = issued_at where id = life_test.id(''grant'')', '23514');
  perform life_test.expect_error(
    'update public.life_grants set expires_at = ''infinity'' where id = life_test.id(''grant'')', '23514');
  update public.life_grants set issued_at = clock_timestamp() - interval '1 minute',
    expires_at = clock_timestamp() where id = life_test.id('expired_grant');
  -- Simulate wall-clock rollback after issuance.
  update public.life_grants set issued_at = issued_at + interval '1 hour', expires_at = expires_at + interval '1 hour'
    where id = life_test.id('future_grant');
  update public.life_grants set revoked_at = clock_timestamp() where id = life_test.id('revoked_grant');

  -- A synthetic grant without a corresponding enabled policy still must deny.
  with approved as (
    update public.life_access_requests set decision = 'approved', decided_at = clock_timestamp()
    where id = life_test.id('fresh_approved') returning *
  ), issued as (
    insert into public.life_grants(user_id, client_id, request_id, scope, generation, issued_at, expires_at)
    select user_id, client_id, id, scope, generation, decided_at, decided_at + interval '15 minutes'
    from approved returning id
  )
  insert into life_test.ids select 'fresh_grant', id from issued;
end
$$;

do $$
declare
  binding record;
begin
  set constraints all immediate;
  set local role service_role;
  perform life_test.assert_true(life_test.allows(), 'the matching authenticated OAuth context must serve');
  perform life_test.assert_true(not life_test.allows(p_owner => 'other'), 'gateway owner binding');
  perform life_test.assert_true(not life_test.allows(p_client => 'second_client'), 'gateway internal client binding');
  perform life_test.assert_true(not life_test.allows(p_scope => 'life.lookup'), 'gateway exact scope binding');
  perform life_test.assert_true(not life_test.allows(p_scope => '*'), 'gateway wildcard scope rejection');
  perform life_test.assert_true(not life_test.allows(p_grant => 'expired_grant'), 'gateway expiry rejection');
  perform life_test.assert_true(not life_test.allows(p_grant => 'future_grant'), 'gateway rejection before issuance time');
  perform life_test.assert_true(not life_test.allows(p_grant => 'revoked_grant'), 'gateway revocation rejection');
  perform life_test.assert_true(not life_test.allows('fresh', 'fresh_client', 'fresh_grant',
    p_session => 'fresh_oauth'), 'gateway missing policy rejection');
  for binding in select * from (values
    ('second_app','second_oauth'), ('second_app','oauth'), ('app','second_oauth'), ('app','session'),
    ('app','fresh_oauth'), ('app','expired_oauth'), ('app','unknown_session'), (null,'oauth'), ('app',null)
  ) as bindings(app_name, session_name) loop
    perform life_test.assert_true(not life_test.allows(p_oauth_client => binding.app_name,
      p_session => binding.session_name), format('gateway rejection for %s / %s', binding.app_name, binding.session_name));
  end loop;
  perform life_test.expect_error(
    'select lemma_life.grant_allows(life_test.id(''owner''), life_test.id(''client''), life_test.id(''grant''), ''life.browser'')',
    '42883');
  perform life_test.expect_error('select life_test.decide(''approve'')', '42501');
  perform life_test.expect_error('select public.life_stop_all()', '42501');

  perform life_test.record_use('owner', 'audit_key', 'client', 'grant', 'served');
  perform life_test.record_use('other', 'audit_key', 'other_client', 'other_grant', 'served');
  perform life_test.record_use('owner', 'denied_key', 'client', null, 'denied');
  perform life_test.expect_error('select life_test.record_use(''owner'', ''audit_key'', ''client'', ''grant'', ''served'')', '23505');
  perform life_test.expect_error('select life_test.record_use(''owner'', ''invalid_key'', ''second_client'', ''grant'', ''served'')', '23503');
  perform life_test.expect_error('select life_test.record_use(''owner'', ''invalid_key'', ''client'', null, ''served'')', '23514');
  perform life_test.expect_error('delete from public.life_grant_uses', '42501');
  perform life_test.expect_error('update public.life_grant_uses set decision = ''denied''', '42501');
  perform life_test.expect_error('truncate public.life_grant_uses', '42501');
  perform life_test.expect_error('select * from public.life_grants', '42501');
  reset role;

  update public.life_policy set generation = 1 where user_id = life_test.id('owner');
  set local role service_role;
  perform life_test.assert_true(not life_test.allows(), 'gateway generation mismatch rejection');
  reset role;
  update public.life_policy set generation = 0 where user_id = life_test.id('owner');
  update auth.oauth_clients set deleted_at = clock_timestamp() where id = life_test.id('app');
  set local role service_role;
  perform life_test.assert_true(not life_test.allows(), 'gateway deleted OAuth client rejection');
  reset role;
  update auth.oauth_clients set deleted_at = null where id = life_test.id('app');
end
$$;

do $$
declare
  life_tables constant text[] := array['life_policy', 'life_clients', 'life_access_requests', 'life_grants', 'life_grant_uses'];
  table_name text;
  role_name text;
  subject record;
  token text;
  owner_claims jsonb := life_test.claims('owner', 'session');
  statement_pattern text;
  row_count bigint;
  foreign_count bigint;
begin
  for subject in select * from (values ('owner','session'), ('other','other_session')) as subjects(owner_name, session_name) loop
    perform set_config('request.jwt.claims', life_test.claims(subject.owner_name, subject.session_name)::text, true);
    set local role authenticated;
    foreach table_name in array life_tables loop
      execute format('select count(*), count(*) filter (where user_id <> %L) from public.%I',
        life_test.id(subject.owner_name), table_name) into row_count, foreign_count;
      perform life_test.assert_true(row_count > 0 and foreign_count = 0,
        table_name || ' must only show the authenticated owner their own rows');
    end loop;
    perform life_test.expect_error('select life_test.allows()', '42501');
    reset role;
  end loop;

  foreach role_name in array array['anon', 'authenticated'] loop
    perform set_config('request.jwt.claims', owner_claims::text, true);
    execute format('set local role %I', role_name);
    foreach table_name in array life_tables loop
      foreach statement_pattern in array array['insert into public.%I default values',
        'update public.%I set user_id = user_id', 'delete from public.%I', 'truncate public.%I'] loop
        perform life_test.expect_error(format(statement_pattern, table_name), '42501');
      end loop;
      if role_name = 'anon' then
        perform life_test.expect_error(format('select * from public.%I', table_name), '42501');
      end if;
    end loop;
    if role_name = 'anon' then
      perform life_test.expect_error('select public.life_stop_all()', '42501');
    end if;
    reset role;
  end loop;

  set local role authenticated;
  foreach token in array array[
    '{}', 'malformed',
    (life_test.claims('owner','oauth') || jsonb_build_object('client_id', life_test.id('app')))::text,
    life_test.claims('owner','oauth')::text, (owner_claims || '{"client_id":null}')::text,
    (owner_claims || '{"is_anonymous":true}')::text, (owner_claims || '{"iss":"https://invalid.example/auth/v1"}')::text,
    (owner_claims || '{"aud":["authenticated"]}')::text, (owner_claims - 'session_id')::text,
    life_test.claims('owner','unknown_session')::text, life_test.claims('owner','expired_session')::text,
    life_test.claims('owner','other_session')::text, (owner_claims || '{"sub":"invalid-uuid"}')::text,
    (owner_claims || '{"session_id":"invalid-uuid"}')::text
  ] loop
    perform set_config('request.jwt.claims', token, true);
    foreach table_name in array life_tables loop
      execute format('select count(*) from public.%I', table_name) into row_count;
      perform life_test.assert_true(row_count = 0, table_name || ' must deny invalid first-party claims');
    end loop;
    perform life_test.expect_error('select public.life_stop_all()', '42501');
    perform life_test.expect_error('select life_test.decide(''cancel'')', '42501');
  end loop;
  perform set_config('request.jwt.claims',
    (owner_claims || '{"user_metadata":{"client_id":"untrusted"}}')::text, true);
  perform life_test.assert_true((select count(*) = 1 from public.life_policy),
    'editable metadata must not classify a verified first-party session as OAuth');
  reset role;
end
$$;

-- A downstream error must roll every Stop change back with its caller's transaction.
do $$
declare
  before_stop jsonb := life_test.owner_state(life_test.id('owner'));
begin
  begin
    perform set_config('request.jwt.claims', life_test.claims('owner', 'session')::text, true);
    set local role authenticated;
    perform life_test.assert_true((public.life_stop_all()->>'generation')::bigint = 1, 'rollback test must execute Stop');
    perform 1 / 0;
  exception when division_by_zero then
    null;
  end;
  perform life_test.assert_true(life_test.owner_state(life_test.id('owner')) = before_stop,
    'a rolled-back Stop must preserve policy, requests, grants and audit');
end
$$;

insert into life_test.receipts values
  ('owner_before_stop', life_test.owner_state(life_test.id('owner'))),
  ('other_before_stop', life_test.owner_state(life_test.id('other')));

-- Commit fixture setup so independent server sessions test actual lock contention.
commit;

\echo OS-L6 role, scope, expiry, OAuth and rollback checks passed

create function life_test.wait_for_lock(waiting_pid int)
returns void language plpgsql as $$
declare
  deadline timestamptz := clock_timestamp() + interval '5 seconds';
begin
  loop
    -- A second waiter can queue behind the first while we hold the row lock.
    if exists (
      with recursive blockers(pid) as (
        select waiting_pid
        union
        select unnest(pg_blocking_pids(pid)) from blockers
      )
      select from blockers where pid = pg_backend_pid()
    ) then
      return;
    end if;
    if clock_timestamp() >= deadline then
      raise exception 'OS-L6: expected backend % to wait on this transaction', waiting_pid;
    end if;
    perform pg_sleep(0.015);
  end loop;
end
$$;

select life_test_connections.dblink_connect('owner_actor',
  format('dbname=%s port=%s user=postgres options=-cstatement_timeout=20000', current_database(), current_setting('port')));
select life_test_connections.dblink_exec('owner_actor', 'set role authenticated');
select life_test_connections.dblink_exec('owner_actor',
  format('set request.jwt.claims to %L', life_test.claims('owner', 'session')));
select pid as owner_pid
from life_test_connections.dblink('owner_actor', 'select pg_backend_pid()') as actor(pid int) \gset

select life_test_connections.dblink_connect('gateway_actor',
  format('dbname=%s port=%s user=postgres options=-cstatement_timeout=20000', current_database(), current_setting('port')));
select life_test_connections.dblink_exec('gateway_actor', 'set role service_role');
select pid as gateway_pid
from life_test_connections.dblink('gateway_actor', 'select pg_backend_pid()') as actor(pid int) \gset

-- A grant being served holds the shared policy lock until the transaction ends.
begin;
set local role service_role;
select life_test.assert_true(life_test.allows(), 'the gateway must start serving before Stop');
reset role;
select life_test.assert_true(
  life_test_connections.dblink_send_query('owner_actor', 'select public.life_stop_all()') = 1,
  'start Stop while serving');
select life_test.wait_for_lock(:owner_pid);
commit;

insert into life_test.receipts
select 'serve_then_stop', receipt
from life_test_connections.dblink_get_result('owner_actor') as stop(receipt jsonb);
select count(*) from life_test_connections.dblink_get_result('owner_actor') as drained(unused text);

do $$
declare
  stopped jsonb := (select receipt from life_test.receipts where name = 'serve_then_stop');
  stop_time timestamptz := (stopped->>'stopped_at')::timestamptz;
  owner_before jsonb := (select receipt from life_test.receipts where name = 'owner_before_stop');
  other_before jsonb := (select receipt from life_test.receipts where name = 'other_before_stop');
begin
  perform life_test.assert_true(
    (select not p.enabled and p.generation = 1 and p.stopped_at = stop_time
     from public.life_policy p where p.user_id = life_test.id('owner')),
    'committed Stop must disable the owner and advance the policy generation');
  perform life_test.assert_true(
    (select g.revoked_at = stop_time from public.life_grants g where g.id = life_test.id('grant')),
    'committed Stop must revoke a live grant at the receipt instant');
  perform life_test.assert_true((
    select g.revoked_at = stop_time and g.revoked_at < g.issued_at
    from public.life_grants g where g.id = life_test.id('future_grant')
  ), 'committed Stop must revoke a clock-skewed grant at the actual Stop instant');
  perform life_test.assert_true(
    (select revoked_at is null from public.life_grants where id = life_test.id('expired_grant')),
    'committed Stop must preserve an already expired grant');
  perform life_test.assert_true(
    (select count(*) = 0 from public.life_access_requests
     where user_id = life_test.id('owner') and decision = 'pending'),
    'committed Stop must cancel every pending request');
  perform life_test.assert_true((
    select count(*) = 3 and bool_and(r.decision = 'cancelled' and r.decided_at = stop_time)
    from public.life_access_requests r
    where r.id in (life_test.id('cancel'), life_test.id('overdue'), life_test.id('skewed'))
  ), 'pending, overdue and clock-skewed requests must use the actual Stop instant');
  perform life_test.assert_true((
    select r.decided_at < r.created_at from public.life_access_requests r where r.id = life_test.id('skewed')
  ), 'a clock-skewed cancellation must not be moved into the future');
  perform life_test.assert_true(life_test.owner_state(life_test.id('owner'))->'audit' = owner_before->'audit',
    'Stop must preserve prior audit entries');
  perform life_test.assert_true(life_test.owner_state(life_test.id('other')) = other_before,
    'Stop must not change another owner');

  perform set_config('request.jwt.claims', life_test.claims('owner', 'session')::text, true);
  set local role authenticated;
  perform life_test.assert_true(public.life_stop_all() = stopped, 'Stop replay must return the same receipt');
  reset role;

  set local role service_role;
  perform life_test.assert_true(not life_test.allows(), 'post-Stop grant must deny');
  perform life_test.assert_true(life_test.allows('other', 'other_client', 'other_grant',
    p_oauth_client => 'other_app', p_session => 'other_oauth'), 'the other owner must still be able to serve');
end
$$;

-- Synthetic setup enables a new generation. A committed Stop beats waiting
-- requests to issue or validate a grant and leaves the cancelled work recorded.
update public.life_policy set enabled = true where user_id = life_test.id('owner');
select life_test.add_request('issuance_loses', p_generation => 1);
select life_test.add_request('read_loses', p_generation => 1);
begin;
select set_config('request.jwt.claims', life_test.claims('owner', 'session')::text, true);
set local role authenticated;
insert into life_test.ids values ('read_grant', life_test.decide('read_loses'));
commit;

begin;
select set_config('request.jwt.claims', life_test.claims('owner', 'session')::text, true);
set local role authenticated;
select life_test.assert_true((public.life_stop_all()->>'generation')::bigint = 2,
  'Stop must advance the new generation');
reset role;
select life_test.assert_true(life_test_connections.dblink_send_query('owner_actor',
  $$select life_test.expect_error('select life_test.decide(''issuance_loses'')', '42501')$$) = 1, 'start competing issuance');
select life_test.assert_true(life_test_connections.dblink_send_query('gateway_actor',
  $$select life_test.allows(p_grant => 'read_grant')$$) = 1, 'start competing grant validation');
select life_test.wait_for_lock(:owner_pid);
select life_test.wait_for_lock(:gateway_pid);
commit;

select count(*) from life_test_connections.dblink_get_result('owner_actor') as issuance(expected_rejection text);
select count(*) from life_test_connections.dblink_get_result('owner_actor') as drained(unused text);
select life_test.assert_true(not allowed, 'validation waiting behind Stop must deny')
from life_test_connections.dblink_get_result('gateway_actor') as gateway(allowed boolean);
select count(*) from life_test_connections.dblink_get_result('gateway_actor') as drained(unused text);
select life_test.assert_true((
  select decision = 'cancelled' from public.life_access_requests where id = life_test.id('issuance_loses')
), 'issuance waiting behind Stop must leave its request cancelled');

-- If issuance wins the lock, Stop must include the new grant after it commits.
update public.life_policy set enabled = true where user_id = life_test.id('owner');
select life_test.add_request('issuance_wins', p_generation => 2);
begin;
select set_config('request.jwt.claims', life_test.claims('owner', 'session')::text, true);
set local role authenticated;
insert into life_test.ids values ('issued_grant', life_test.decide('issuance_wins'));
reset role;
select life_test.assert_true(
  life_test_connections.dblink_send_query('owner_actor', 'select public.life_stop_all()') = 1,
  'start Stop while issuing');
select life_test.wait_for_lock(:owner_pid);
commit;

insert into life_test.receipts
select 'issue_then_stop', receipt
from life_test_connections.dblink_get_result('owner_actor') as stop(receipt jsonb);
select life_test.assert_true((
  select g.revoked_at = (r.receipt->>'stopped_at')::timestamptz and (r.receipt->>'generation')::bigint = 3
  from public.life_grants g cross join life_test.receipts r
  where g.id = life_test.id('issued_grant') and r.name = 'issue_then_stop'
), 'Stop waiting behind issuance must revoke the newly committed grant');
select life_test_connections.dblink_disconnect('owner_actor');
select life_test_connections.dblink_disconnect('gateway_actor');

do $$
declare
  receipt jsonb;
begin
  perform life_test.assert_true(
    not exists (select from public.life_policy where user_id = life_test.id('fresh')),
    'fresh owner must start without a policy');
  perform set_config('request.jwt.claims', life_test.claims('fresh', 'fresh_session')::text, true);
  set local role authenticated;
  perform life_test.expect_error('select life_test.decide(''fresh_request'')', '42501');
  receipt := public.life_stop_all();
  perform life_test.assert_true((receipt->>'generation')::bigint = 1 and public.life_stop_all() = receipt,
    'Stop must initialize a policy and replay for a fresh owner');
  reset role;
  perform life_test.assert_true(
    (select not enabled from public.life_policy where user_id = life_test.id('fresh'))
      and (select decision = 'cancelled' from public.life_access_requests where id = life_test.id('fresh_request'))
      and (select revoked_at = (receipt->>'stopped_at')::timestamptz
           from public.life_grants where id = life_test.id('fresh_grant')),
    'fresh-owner Stop must disable policy, cancel the request and revoke the grant');

  perform life_test.add_request('after_first_stop', 'fresh', 'fresh_client', p_generation => 1);
  set local role authenticated;
  receipt := public.life_stop_all();
  perform life_test.assert_true((receipt->>'generation')::bigint = 2 and public.life_stop_all() = receipt,
    'a later Stop must handle new pending work while the policy is disabled');
  reset role;
  perform life_test.assert_true((
    select decision = 'cancelled' and decided_at = (receipt->>'stopped_at')::timestamptz
    from public.life_access_requests where id = life_test.id('after_first_stop')
  ), 'a new Stop must cancel pending work after the first Stop');

  delete from auth.sessions where user_id = life_test.id('owner');
  delete from auth.users where id = life_test.id('owner');
  perform life_test.assert_true(life_test.owner_state(life_test.id('owner'))
    = '{"policy":null,"clients":null,"requests":null,"grants":null,"audit":null}'::jsonb,
    'account deletion must cascade through the five owner-scoped tables');
  perform life_test.assert_true(life_test.owner_state(life_test.id('other'))
    = (select r.receipt from life_test.receipts r where r.name = 'other_before_stop'),
    'account deletion must preserve another owner');
end
$$;

\echo OS-L6 passed on PostgreSQL 17, including Stop replay, lock ordering and account deletion
