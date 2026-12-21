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
  await db.exec(await read('supabase/tests/os_l90_placement.sql'))
  console.log('OS-L90 migrations and ACL checks passed', files.length)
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
const search='search.result', slot='study.week'
function proposal(revision=1) {
  const pkg=fixture(revision)
  pkg.manifest.placements.push({placement:search,slot},{placement:'money.widget',slot})
  return pkg
}
const status=()=>call('widget_placement_status',['morning'])
const current=(pkg,where=search,target=slot)=>call('widget_placement_current',[pkg.id,where,target,hash(pkg)])
const choose=(pkg,action,prior=null,until=expires,where=search,target=slot)=>
  call('widget_placement_decide',[pkg.id,hash(pkg),where,target,action,prior?hash(prior):null,until])
try {
  await setup()
  await q('insert into auth.sessions(id,user_id,oauth_client_id) values($1,$2,$3)',[oauth,owner,client])
  await q('insert into public.life_policy(user_id,enabled) values($1,true) on conflict(user_id) do update set enabled=true',[owner])
  await q('insert into public.settings(user_id,connector_secret,flags) values($1,$2,$3)',[owner,'a'.repeat(48),'{"customViews":true}'])
  const first=proposal(),update=proposal(2),wider=proposal(3)
  wider.manifest.history_days=12
  await service()
  for (const pkg of [first,update,wider]) equal(await propose(pkg),true)
  await denied(choose(first,'accept'))
  await signedIn(other)
  equal(await status(),[])
  equal(await choose(first,'accept'),false)
  equal(await current(first),null)
  await signedIn(owner)
  equal(await current(first),null)
  const otherHost=()=>call('widget_current',[first.id,'goal','morning-goal',hash(first)])
  equal(await call('widget_decide',[first.id,hash(first),'goal','morning-goal','accept',null,expires]),true)
  equal((await otherHost()).digest,hash(first))
  equal(await current(first),null,'goal approval must not cross to search')
  equal(await choose(first,'accept',null,expires,'money'),false)
  equal(await choose(first,'accept',null,expires,search,'other'),false)
  equal(await choose(first,'accept',null,Date.now()-1),false)
  equal(await choose(first,'accept',null,expires,'money.widget'),true)
  equal((await current(first,'money.widget')).digest,hash(first))
  equal(await current(first),null,'Money approval must not cross to Search')
  equal(await choose(first,'accept'),true)
  equal((await current(first)).digest,hash(first))
  equal(await current(first,'run'),null)
  equal(await current(first,'money'),null)
  equal(await current(update),null)
  equal(await choose(first,'accept'),false)
  equal(await choose(wider,'accept',first),false)
  equal(await choose(update,'accept',first),true)
  equal(await current(first),null)
  equal((await current(update)).revision,2)
  equal(await choose(first,'rollback',update),true)
  equal((await current(first)).revision,1)
  equal(await choose(update,'revoke'),true)
  equal((await current(first)).digest,hash(first))
  equal((await status()).length,3)
  const exported=await call('lemma_export_page',['widget_placement_grants',null,100])
  equal(exported.rows.length,3)
  equal(exported.rows.every(r=>r.user_id===owner && !('signature' in r) && !('session_id' in r)),true)
  await denied(q('select * from public.widget_placement_grants'))
  await signedIn(other)
  equal(await status(),[])
  equal(await current(first),null)
  equal(await choose(first,'revoke'),false)
  await signedIn(owner,{client_id:client})
  equal(await current(first),null)
  await db.exec('reset role')
  await q("update auth.sessions set not_after=now()-interval '1 second' where id=$1",[sessions.get(owner)])
  await signedIn(owner)
  equal(await current(first),null)
  await db.exec('reset role')
  await q('update auth.sessions set not_after=null where id=$1',[sessions.get(owner)])
  await signedIn(owner)
  equal(await choose(first,'revoke'),true)
  equal((await current(first,'money.widget')).digest,hash(first),'Search revoke leaves Money independently approved')
  equal(await current(first),null)
  equal((await otherHost()).digest,hash(first))
  equal(await choose(first,'accept'),false)
  await db.exec('reset role')
  await service()
  await call('lemma_begin_account_delete',[owner])
  await call('lemma_purge_account_rows',[owner])
  await db.exec('reset role')
  await q('delete from auth.users where id=$1',[owner])
  equal(await value('select count(*)::int result from public.widget_placement_grants'),0)
  console.log('OS-L90 placement passed',checks,'assertions')
} finally { await db.close() }
