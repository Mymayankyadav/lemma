// Shared owner, task and session fixture based on the OS-L71 SQL harness.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile, readdir } from 'node:fs/promises'
import { authJwt } from './auth-jwt.mjs'
import { openN191Postgres } from './n191-pg-fixture.mjs'
import { oauthProviderSchemaSql } from '../../../fixtures/oauth-consent/provider-schema.mjs'

const root = new URL('../../../../', import.meta.url)
const read = file => readFile(new URL(file, root), 'utf8')
const native = process.env.NOTIF_TEST_DATABASE_URL
const db = native ? await openN191Postgres(native) : new (await import(process.env.PGLITE_MODULE || '@electric-sql/pglite')).PGlite()
const q = async (sql, args = [], conn = db) => (await conn.query(sql, args)).rows[0]
const value = async (sql, args, conn) => (await q(sql, args, conn)).result
const call = (name, args, conn = db) => value('select public.' + name + '(' +
  args.map((_, i) => '$' + (i + 1)).join(',') + ') as result', args, conn)
const owner = randomUUID(), other = randomUUID(), client = randomUUID()
const sessions = new Map([[owner, randomUUID()], [other, randomUUID()]])
let task, member
let checks = 0
const equal = (actual, expected, why) => { assert.deepEqual(actual, expected, why); checks++ }
async function denied(promise, code = '42501') {
  await assert.rejects(promise, { code })
  checks++
}

async function setup(test, flags) {
  for (const role of ['anon', 'authenticated', 'service_role']) {
    if (!await value('select exists(select 1 from pg_roles where rolname=$1) as result', [role])) {
      await db.exec('create role ' + role + (role === 'service_role' ? ' bypassrls' : ''))
    }
  }
  await db.exec(`
    create schema auth;
    create schema extensions;
    create table auth.users(id uuid primary key);
    create table auth.sessions(id uuid primary key,user_id uuid,oauth_client_id uuid,not_after timestamptz);
    create function auth.uid() returns uuid language sql as $$
      select (nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'sub')::uuid
    $$;
    grant usage on schema auth to authenticated, service_role;
    alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
  `)
  await db.exec(db.native ? 'create extension pgcrypto with schema extensions' :
    "create function extensions.gen_random_bytes(n int) returns bytea language sql as $$select decode(repeat('00',n),'hex')$$")
  await db.exec(authJwt)
  await db.exec(oauthProviderSchemaSql)
  const files = (await readdir(new URL('supabase/migrations/', root))).filter(f => f.endsWith('.sql') && !f.includes('_storage')).sort()
  for (const file of files) {
    if (file.includes('_os_l96_') && !await value("select to_regclass('storage.objects') is not null as result")) {
      await db.exec(`create schema if not exists storage;
        create table storage.objects(bucket_id text, name text, metadata jsonb, primary key(bucket_id,name));
        alter table storage.objects enable row level security;
        grant usage on schema storage to authenticated;
        grant insert on storage.objects to authenticated;`)
    }
    await db.exec(await read('supabase/migrations/' + file))
  }
  await db.exec(await read('supabase/tests/' + test))
  for (const [user, session] of sessions) {
    await q('insert into auth.users(id) values ($1)', [user])
    await q('insert into auth.sessions(id,user_id) values ($1,$2)', [session, user])
  }
  await q('insert into auth.oauth_clients(id) values ($1)', [client])
  await q("insert into public.life_clients(user_id,oauth_client_id,label,status) values ($1,$2,'Fixture','active')", [owner, client])
  task = await value("select public.drive_task_create($1,'Fixture','Plan',null,clock_timestamp()+interval '1 day') as result", [owner])
  const invite = await call('drive_task_invite', [owner, task, null, 'main', '{}', 'source', null])
  member = await call('drive_task_join', [owner, task, client, invite, 'Main', '{}'])
  await call('drive_task_confirm_participant', [owner, task, member, true])
  await q('insert into public.life_policy(user_id,enabled) values($1,true) on conflict(user_id) do update set enabled=true', [owner])
  await q('insert into public.settings(user_id,connector_secret,flags) values ($1,$2,$3)',
    [owner, 'a'.repeat(48),JSON.stringify(flags)])
}

async function signedIn(user, extra = {}) {
  await db.exec('reset role')
  const claims = { sub: user, session_id: sessions.get(user), role: 'authenticated', aud: 'authenticated',
    iss: 'https://yemqnhnztlbyxmjxidis.supabase.co/auth/v1', is_anonymous: false, ...extra }
  await q("select set_config('request.jwt.claims',$1,false)", [JSON.stringify(claims)])
  await db.exec('set role authenticated')
}

const admin = () => db.exec('reset role')
async function eraseOwner() {
  await admin()
  await q('insert into public.account_deletion_requests(user_id) values ($1)',[owner])
  await db.exec('set role service_role')
  await call('lemma_purge_account_rows',[owner])
  await admin()
  await q('delete from auth.users where id=$1',[owner])
}
export {assert, randomUUID, db, q, value, call, owner, other, client, task, member,
  setup, checks, equal, denied, signedIn, admin, eraseOwner}
