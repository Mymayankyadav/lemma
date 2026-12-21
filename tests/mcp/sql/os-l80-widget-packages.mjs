import assert from 'node:assert/strict'
import { fixture } from './fixtures/widget-package.mjs'
import { createHash, randomUUID } from 'node:crypto'
import { readFile, readdir } from 'node:fs/promises'
import { authJwt } from './fixtures/auth-jwt.mjs'
import { openN191Postgres } from './fixtures/n191-pg-fixture.mjs'
import { oauthProviderSchemaSql } from '../../fixtures/oauth-consent/provider-schema.mjs'

const root = new URL('../../../', import.meta.url)
const read = file => readFile(new URL(file, root), 'utf8')
const native = process.env.NOTIF_TEST_DATABASE_URL
const db = native ? await openN191Postgres(native) : new (await import(process.env.PGLITE_MODULE || '@electric-sql/pglite')).PGlite({
  extensions: await import('@electric-sql/pglite/contrib/pgcrypto'),
})
const q = async (sql, args = [], conn = db) => (await conn.query(sql, args)).rows[0]
const value = async (sql, args, conn) => (await q(sql, args, conn)).result
const call = (name, args, conn = db) => value('select public.' + name + '(' +
  args.map((_, i) => '$' + (i + 1)).join(',') + ') as result', args, conn)
const owner = randomUUID(), other = randomUUID(), client = randomUUID()
const sessions = new Map([[owner, randomUUID()], [other, randomUUID()]])
let checks = 0
const equal = (actual, expected, why) => { assert.deepEqual(actual, expected, why); checks++ }
async function denied(promise, code = '42501') {
  await assert.rejects(promise, { code })
  checks++
}

async function setup() {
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
  await db.exec('create extension pgcrypto with schema extensions')
  await db.exec(authJwt)
  await db.exec(oauthProviderSchemaSql)
  const files = (await readdir(new URL('supabase/migrations/', root))).filter(f => f.endsWith('.sql') && !f.includes('_storage')).sort()
  for (const file of files) await db.exec(await read('supabase/migrations/' + file))
  await db.exec(await read('supabase/tests/os_l80_widget_packages.sql'))
  console.log('OS-L80 migrations and ACL checks passed', files.length)
  for (const [user, session] of sessions) {
    await q('insert into auth.users(id) values ($1)', [user])
    await q('insert into auth.sessions(id,user_id) values ($1,$2)', [session, user])
  }
  await q('insert into auth.oauth_clients(id) values ($1)', [client])
  await q("insert into public.life_clients(user_id,oauth_client_id,label,status) values ($1,$2,'Fixture','active')", [owner, client])
}

async function signedIn(user, extra = {}) {
  await db.exec('reset role')
  const claims = { sub: user, session_id: sessions.get(user), role: 'authenticated', aud: 'authenticated',
    iss: 'https://yemqnhnztlbyxmjxidis.supabase.co/auth/v1', is_anonymous: false, ...extra }
  await q("select set_config('request.jwt.claims',$1,false)", [JSON.stringify(claims)])
  await db.exec('set role authenticated')
}
const service = () => db.exec('set role service_role')
const oauth = randomUUID()
const auth = [owner,client,oauth,Math.floor(Date.now()/1000)+600]
const hash = pkg => createHash('sha256').update(JSON.stringify(pkg)).digest('hex')
const expires = Date.now()+86400000
async function propose(pkg, digest=hash(pkg), passed=pkg.fixtures.length) {
  const key = randomUUID()
  const admission = await call('widget_admit',[...auth,key,true])
  if (admission!=='allowed') return admission
  return call('widget_propose',[...auth,key,JSON.stringify(pkg),digest,passed])
}
const versions = () => call('widget_versions',['morning'])
const current = (p, slot='morning-goal') => call('widget_current',[p.id,'goal',slot,hash(p)])
const decide = (p,action,prior=null,until=expires,slot='morning-goal',digest=hash(p)) =>
  call('widget_decide',[p.id,digest,'goal',slot,action,prior ? hash(prior):null,until])

async function exercise() {
  await q('insert into auth.sessions(id,user_id,oauth_client_id) values($1,$2,$3)',[oauth,owner,client])
  await q('insert into public.life_policy(user_id,enabled) values($1,true) on conflict(user_id) do update set enabled=true',[owner])
  await q('insert into public.settings(user_id,connector_secret,flags) values($1,$2,$3)',[owner,'a'.repeat(48),'{"customViews":true}'])
  const v1=fixture(), v2=fixture(2), v3=fixture(3), narrow=fixture(4), extra=fixture(5)
  v2.layout=JSON.stringify({version:1,root:{kind:'plot',field:'count'}})
  v3.manifest.history_days=8
  narrow.manifest.history_days=3
  extra.manifest.placements.push({placement:'goal',slot:'other-goal'})
  await service()
  equal(await propose(v1,hash(v2)),false,'changed digest')
  equal(await propose(v1,hash(v1),1),false,'failed fixture')
  equal(await propose(v1),true)
  equal(await propose(v1),true,'same proposal')
  equal(await propose({...v1,layout:v2.layout}),false,'immutable revision')
  await denied(decide(v1,'accept'))
  await signedIn(other)
  equal(await versions(),[])
  equal(await decide(v1,'accept'),false,'foreign package')
  equal(await current(v1),null)
  await signedIn(owner)
  await denied(propose(v1))
  equal((await versions()).length,1)
  equal(await current(v1),null,'no self publication')
  equal(await decide(v1,'accept',null,expires,'other'),false)
  equal(await decide(v1,'accept',null,expires,'morning-goal',hash(v2)),false)
  equal(await decide(v1,'accept',null,Date.now()-100),false)
  equal(await decide(v1,'accept'),true)
  equal((await current(v1)).digest,hash(v1))
  equal(await current(v1,'other-goal'),null)
  equal(await decide(v1,'accept'),false,'no replay')
  await service()
  for (const p of [v2,v3,narrow,extra]) equal(await propose(p),true)
  await signedIn(owner)
  equal(await decide(v2,'accept'),false,'stale prior')
  equal(await decide(v2,'accept',v1,expires+1),false,'longer expiry')
  equal(await decide(v3,'accept',v1),false,'wider history')
  equal(await decide(extra,'accept',null,expires,'other-goal'),false,'wider placement')
  equal((await current(v1)).digest,hash(v1),'last good intact')
  equal(await decide(v3,'deny'),true)
  equal(await decide(v2,'accept',v1),true)
  equal(await current(v1),null)
  equal((await current(v2)).digest,hash(v2))
  equal(await decide(v1,'rollback',v2),true)
  equal((await current(v1)).revision,1)
  equal(await decide(narrow,'accept',v1),true)
  equal(await decide(v1,'rollback',narrow),false,'current scope narrower')
  equal(await decide(v1,'revoke'),true)
  equal(await decide(v1,'rollback',narrow),false,'revoked')
  equal((await current(narrow)).revision,4)
  await db.exec('reset role')
  equal(await value("select count(*)::int as result from public.widget_changes where action='rollback'"),1)
  const original=await value('select signature as result from public.widget_grants where digest=$1',[hash(narrow)])
  await q("update public.widget_grants set signature=repeat('0',64) where digest=$1",[hash(narrow)])
  await signedIn(owner)
  equal(await current(narrow),null,'invalid signature')
  await db.exec('reset role')
  await q('update public.widget_grants set signature=$1 where digest=$2',[original,hash(narrow)])
  await q("update public.settings set flags='{}' where user_id=$1",[owner])
  await signedIn(owner)
  equal((await current(narrow)).enabled,false,'table only')
  equal(await decide(narrow,'revoke'),true)
  equal(await current(narrow),null)
  await service()
  equal(await propose(fixture(6)),'denied')
  await db.exec('reset role')
  await q('insert into public.account_deletion_requests(user_id) values ($1)',[owner])
  await service()
  await call('lemma_purge_account_rows',[owner])
  await db.exec('reset role')
  await q('delete from auth.users where id=$1',[owner])
  for (const table of ['public.widget_packages','public.widget_grants','public.widget_changes',
    'public.widget_admissions','lemma_life.widget_keys']) {
    equal(await value('select count(*)::int as result from '+table),0,table)
  }
}
try {
  await setup()
  await exercise()
  console.log('PASS OS-L80',checks,db.native?'PostgreSQL':'PGlite','assertions')
} finally {
  await db.close()
}
