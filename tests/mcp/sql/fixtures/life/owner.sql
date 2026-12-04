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

\ir ../../../../../supabase/migrations/20261120044716_n191_evidence_receipts.sql
\ir ../../../../../supabase/migrations/20261203083839_life_01_access.sql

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
