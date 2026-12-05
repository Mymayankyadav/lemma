create schema auth;
create table auth.users (id uuid primary key);
create table auth.sessions (id uuid primary key, user_id uuid references auth.users(id), oauth_client_id uuid, not_after timestamptz);
create table auth.oauth_clients (id uuid primary key, client_name text, deleted_at timestamptz);
create table auth.oauth_consents (
  user_id uuid references auth.users(id), client_id uuid references auth.oauth_clients(id),
  granted_at timestamptz not null default clock_timestamp(), revoked_at timestamptz,
  primary key (user_id, client_id)
);
create table auth.oauth_authorizations (
  id uuid primary key default gen_random_uuid(), authorization_id text unique not null,
  user_id uuid references auth.users(id), client_id uuid references auth.oauth_clients(id),
  redirect_uri text not null default 'https://client.example.test/callback', scope text not null default 'email profile',
  status text not null, authorization_code text, code_challenge_method text,
  created_at timestamptz not null, expires_at timestamptz not null
);
do $$
begin
  if not exists(select from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists(select from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
  if not exists(select from pg_roles where rolname = 'service_role') then create role service_role nologin bypassrls; end if;
end
$$;
alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
