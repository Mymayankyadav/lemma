// Replay real app migrations and the same transaction used by the PostgreSQL fixture.
import {readFile, readdir} from 'node:fs/promises'
import {oauthProviderSchemaSql} from '../../fixtures/oauth-consent/provider-schema.mjs'
import {authJwt} from './fixtures/auth-jwt.mjs'

const {PGlite} = await import(process.env.PGLITE_MODULE || '@electric-sql/pglite')
const db = new PGlite()
const migrations = new URL('../../../supabase/migrations/', import.meta.url)
try {
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth; create schema extensions;
    create table auth.users(id uuid primary key);
    create table auth.sessions(id uuid primary key,user_id uuid,oauth_client_id uuid,not_after timestamptz);
    create function auth.uid() returns uuid language sql stable as $uid$
      select (nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'sub')::uuid
    $uid$;
    create function extensions.gen_random_bytes(n int) returns bytea language sql as $$select decode(repeat('00',n),'hex')$$;
    grant usage on schema auth to authenticated,service_role;
    alter default privileges in schema public grant all on tables to anon,authenticated,service_role;
    ${authJwt}
    ${oauthProviderSchemaSql}
  `)
  const files = (await readdir(migrations)).filter(name => name.endsWith('.sql') && !name.includes('_storage')).sort()
  for (const file of files) {
    try { await db.exec(await readFile(new URL(file, migrations), 'utf8')) }
    catch (error) { throw new Error(file + ' failed: ' + error.message, {cause: error}) }
  }
  await db.exec(await readFile(new URL('../../../supabase/tests/os_l76_goals.sql', import.meta.url), 'utf8'))
  console.log('PASS OS-L76 immutable revisions, backfill confirmation, owner RLS and deletion')
} finally {
  await db.close()
}
