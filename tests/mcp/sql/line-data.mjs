// Replays every migration of the app in a database in memory (about three seconds), then runs each supabase/tests/line_*.sql.
// A test file begins with `begin;` and ends with `rollback;`, so that the next one finds nothing of it.
import {readFile, readdir} from 'node:fs/promises'
import {oauthProviderSchemaSql} from '../../fixtures/oauth-consent/provider-schema.mjs'
import {authJwt} from './fixtures/auth-jwt.mjs'

const {PGlite} = await import(process.env.PGLITE_MODULE || '@electric-sql/pglite')
const db = new PGlite({extensions: await import('@electric-sql/pglite/contrib/pgcrypto')})
const read = async (folder, wanted) => {
  const base = new URL(`../../../supabase/${folder}/`, import.meta.url)
  const names = (await readdir(base)).filter(name => name.endsWith('.sql') && wanted(name)).sort()
  return Promise.all(names.map(async name => ({name, sql: await readFile(new URL(name, base), 'utf8')})))
}
const run = async ({name, sql}) => {
  try { await db.exec(sql) } catch (error) { throw new Error(`${name} failed: ${error.message}${error.where ? `\n${error.where}` : ''}`, {cause: error}) }
}
try {
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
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
  for (const file of await read('migrations', name => !name.includes('_storage'))) await run(file)
  const tests = await read('tests', name => name.startsWith('line_'))
  if (!tests.length) throw new Error('There is no supabase/tests/line_*.sql')
  for (const file of tests) {
    if (!/^\s*(--[^\n]*\n\s*)*begin;/i.test(file.sql) || !/rollback;\s*$/i.test(file.sql)) throw new Error(`${file.name} has to begin with begin; and end with rollback;`)
    await run(file)
    console.log(`PASS ${file.name}`)
  }
} finally {
  await db.close()
}
