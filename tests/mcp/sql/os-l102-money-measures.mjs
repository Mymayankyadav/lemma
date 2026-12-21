// Replay real app migrations and the same transaction used by the PostgreSQL fixture.
import {readFile, readdir} from 'node:fs/promises'
import {oauthProviderSchemaSql} from '../../fixtures/oauth-consent/provider-schema.mjs'
import {authJwt} from './fixtures/auth-jwt.mjs'

import {openN191Postgres} from './fixtures/n191-pg-fixture.mjs'

const native = process.env.NOTIF_TEST_DATABASE_URL
const db = native ? await openN191Postgres(native) : new (await import(process.env.PGLITE_MODULE || '@electric-sql/pglite')).PGlite({
  extensions: await import('@electric-sql/pglite/contrib/pgcrypto'),
})
const migrations = new URL('../../../supabase/migrations/', import.meta.url)
try {
  for (const role of ['anon','authenticated','service_role']) {
    const existing = await db.query('select 1 from pg_roles where rolname=$1',[role])
    if (!existing.rows.length) await db.exec('create role '+role+(role==='service_role'?' bypassrls':''))
  }
  await db.exec(`
    create schema auth; create schema extensions;
    create table auth.users(id uuid primary key);
    create table auth.sessions(id uuid primary key,user_id uuid,oauth_client_id uuid,not_after timestamptz);
    create function auth.uid() returns uuid language sql stable as $uid$
      select (nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'sub')::uuid
    $uid$;
    create extension pgcrypto with schema extensions;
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
  await db.exec(await readFile(new URL('../../../supabase/tests/os_l102_money_measures.sql', import.meta.url), 'utf8'))
  console.log('PASS OS-L102 monetary grants, owner RLS, projections, masking and revocation')
} finally {
  await db.close()
}
