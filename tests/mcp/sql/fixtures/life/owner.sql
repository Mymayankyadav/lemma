-- Synthetic PostgreSQL fixtures for the OS-F1 migrations.
\set ON_ERROR_STOP on
do $$
declare
  role_name text;
begin
  if inet_client_addr() is not null or current_user <> 'postgres'
     or current_database() !~ '^lemma_os_f1_test(_[0-9a-f]{32})?$'
     or exists (select 1 from pg_namespace where nspname = 'auth') then
    raise exception 'Use a fresh OS-F1 test database on a disposable local PostgreSQL socket';
  end if;
  foreach role_name in array array['anon','authenticated','service_role'] loop
    if not exists (select 1 from pg_roles where rolname = role_name) then
      execute format('create role %I nologin %s',role_name,
        case when role_name = 'service_role' then 'bypassrls' else 'nobypassrls' end);
    end if;
  end loop;
end $$;
create schema auth;
create schema lemma_receipt_dispatch;
create table auth.users(id uuid primary key);
create function auth.uid() returns uuid language sql stable as $$
  select (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')::uuid
$$;
create table auth.sessions(id uuid primary key, user_id uuid references auth.users(id),
  oauth_client_id uuid, not_after timestamptz);
create table auth.oauth_clients(id uuid primary key, deleted_at timestamptz);
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;

create table public.command_receipts (
  user_id uuid not null references auth.users(id),
  operation_id uuid not null,
  resource text not null,
  result jsonb not null,
  trusted_writer_version smallint,
  primary key (user_id,operation_id)
);
revoke insert, update, delete, truncate, trigger on public.command_receipts from anon, authenticated;

\ir ../../../../../supabase/migrations/20261106200000_lemma_command_registries.sql
\ir ../../../../../supabase/migrations/20261120044716_n191_evidence_receipts.sql
\ir ../../../../../supabase/migrations/20261203083839_life_01_access.sql
\ir ../../../../../supabase/migrations/20261213130000_n160_device_commands.sql

create schema life_test;
grant usage on schema life_test to anon, authenticated, service_role;
create table life_test.owners(id uuid not null default gen_random_uuid(), session_id uuid not null default gen_random_uuid(), name text primary key);
grant select on life_test.owners to anon, authenticated, service_role;
insert into life_test.owners(name) values ('owner'),('other');
insert into auth.users select id from life_test.owners;
insert into auth.sessions(id,user_id) select session_id,id from life_test.owners;
create function life_test.id(p_name text) returns uuid language sql stable as $$
  select id from life_test.owners where name = p_name
$$;
create function life_test.claim(p_name text, oauth boolean default false)
returns void language sql as $$
  select set_config('request.jwt.claims',(jsonb_build_object(
    'iss','https://yemqnhnztlbyxmjxidis.supabase.co/auth/v1','aud','authenticated','role','authenticated',
    'is_anonymous',false,'sub',id,'session_id',session_id
  ) || case when oauth then jsonb_build_object('client_id',gen_random_uuid()) else '{}'::jsonb end)::text,true)
  from life_test.owners where name = p_name
$$;
create function life_test.ok(condition boolean, description text) returns void language plpgsql as $$
begin
  if condition is distinct from true then raise exception 'OS-F1: %',description; end if;
end
$$;
create function life_test.denies(command text, expected text default '42501') returns void language plpgsql as $$
begin
  begin
    execute command;
  exception when others then
    if sqlstate = expected then return; end if;
    raise exception 'OS-F1 expected %, got % (%) for %',expected,sqlstate,sqlerrm,command;
  end;
  raise exception 'OS-F1 expected %, got success for %',expected,command;
end
$$;

-- A5's published v2 device vector, the P-256 generator, the reflected A5 point, and an off-curve X = 1.
\set a5_public_key 'p256v1:AnIBi6AXVT9a23Ns84EzEcPBjrNtCEx4OYV7VAacb00M'
\set rules_public_key 'p256v1:A2sX0fLhLEJH-Lzm5WOkQPJ3A32BLeszoPShOUXYmMKW'
\set replacement_public_key 'p256v1:A3IBi6AXVT9a23Ns84EzEcPBjrNtCEx4OYV7VAacb00M'
\set off_curve_public_key 'p256v1:AgAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAB'

create function life_test.search_grant(p_owner uuid) returns jsonb language plpgsql as $$
declare
  oauth_id uuid := gen_random_uuid();
  session_id uuid := gen_random_uuid();
  client_id uuid := gen_random_uuid();
  request_id uuid := gen_random_uuid();
  grant_id uuid := gen_random_uuid();
begin
  insert into auth.oauth_clients(id) values (oauth_id);
  insert into auth.sessions(id,user_id,oauth_client_id) values (session_id,p_owner,oauth_id);
  insert into public.life_policy(user_id,enabled) values (p_owner,true) on conflict (user_id) do nothing;
  insert into public.life_clients(user_id,id,oauth_client_id,label,status) values (p_owner,client_id,oauth_id,'Chat','active');
  insert into public.life_access_requests(user_id,id,client_id,scope,requested_seconds,generation,deadline_at,decision,decided_at)
    values (p_owner,request_id,client_id,'life.items.read',3600,0,statement_timestamp()+interval '1 day','approved',clock_timestamp());
  insert into public.life_grants(user_id,id,client_id,request_id,scope,generation,issued_at,expires_at)
    values (p_owner,grant_id,client_id,request_id,'life.items.read',0,statement_timestamp(),statement_timestamp()+interval '1 hour');
  return jsonb_build_object('client',client_id,'grant',grant_id,'oauth',oauth_id,'session',session_id);
end
$$;
