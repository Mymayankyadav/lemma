import {readFile, readdir} from 'node:fs/promises';
import {authJwt} from './fixtures/auth-jwt.mjs';
import {oauthProviderSchemaSql} from '../../fixtures/oauth-consent/provider-schema.mjs';

const {PGlite} = await import(process.env.PGLITE_MODULE || '@electric-sql/pglite');
const db = new PGlite();
let step = 'bootstrap';
try {
  await db.exec(
    "create role anon; create role authenticated; create role service_role bypassrls;\n" +
    "create schema auth; create schema extensions;\n" +
    "create table auth.users(id uuid primary key);\n" +
    "create table auth.sessions(id uuid primary key,user_id uuid,oauth_client_id uuid,not_after timestamptz);\n" +
    "create function extensions.gen_random_bytes(n int) returns bytea language sql as $$select decode(repeat('00',n),'hex')$$;\n" +
    "grant usage on schema auth to authenticated,service_role;",
  );
  await db.exec(authJwt);
  await db.exec("create function auth.uid() returns uuid language sql stable as $$select (auth.jwt()->>'sub')::uuid$$");
  await db.exec(oauthProviderSchemaSql);
  const directory = new URL('../../../supabase/migrations/', import.meta.url);
  for (const file of (await readdir(directory)).filter(name => name.endsWith('.sql') && !name.includes('_storage')).sort()) {
    step = file;
    if (file.endsWith('_life_snooze.sql')) {
      await db.exec('alter default privileges in schema public grant all on tables to anon, authenticated, service_role');
    }
    await db.exec(await readFile(new URL(file, directory), 'utf8'));
  }
  step = 'Life snooze fixtures';
  await db.exec(await readFile(new URL('../../../supabase/tests/life_snooze.sql', import.meta.url), 'utf8'));
  console.log('PASS Life triage, Calendar draft persistence, Memory and Collection actions, owner isolation, and Undo');
} catch (error) {
  console.error(step + ': ' + error.message);
  process.exitCode = 1;
} finally {
  await db.close();
}
