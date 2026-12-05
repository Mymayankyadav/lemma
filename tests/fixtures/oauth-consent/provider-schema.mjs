// Supabase supplies the PostgREST connection role before app migrations.
export const postgrestRoleSql = `
do $role$
begin
  if not exists(select from pg_roles where rolname = 'authenticator') then
    create role authenticator noinherit;
  end if;
end
$role$;
`

// SQL replay fixtures load the GoTrue tables after creating auth.users.
export const oauthProviderSchemaSql = `${postgrestRoleSql}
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
`
