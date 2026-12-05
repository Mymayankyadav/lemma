create schema auth;
create table auth.users (id uuid primary key);
create table auth.sessions (id uuid primary key, user_id uuid references auth.users(id), oauth_client_id uuid, not_after timestamptz);
do $$
begin
  if not exists(select from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists(select from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
  if not exists(select from pg_roles where rolname = 'service_role') then create role service_role nologin bypassrls; end if;
end
$$;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
