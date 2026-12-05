import {readFileSync} from 'node:fs';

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
${readFileSync(new URL('./provider-schema.sql',import.meta.url),'utf8')}
`
