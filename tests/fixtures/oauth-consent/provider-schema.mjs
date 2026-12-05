import {readFileSync} from 'node:fs';

// Provider-owned tables supplied by GoTrue in the real stack. SQL replay
// fixtures load this subset after creating their local auth.users table.
export const oauthProviderSchemaSql = `
create table auth.oauth_clients (id uuid primary key, client_name text, deleted_at timestamptz);
${readFileSync(new URL('./provider-schema.sql',import.meta.url),'utf8')}
`
