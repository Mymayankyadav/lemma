import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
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
  await db.exec(await read('supabase/tests/os_l100_usage.sql'))
  console.log('OS-L100 migrations and ACL checks passed', files.length)
  for (const [user, session] of sessions) {
    await q('insert into auth.users(id) values ($1)', [user])
    await q('insert into auth.sessions(id,user_id) values ($1,$2)', [session, user])
  }
}

async function signedIn(user, extra = {}) {
  await db.exec('reset role')
  const claims = { sub: user, session_id: sessions.get(user), role: 'authenticated', aud: 'authenticated',
    iss: 'https://yemqnhnztlbyxmjxidis.supabase.co/auth/v1', is_anonymous: false, ...extra }
  await q("select set_config('request.jwt.claims',$1,false)", [JSON.stringify(claims)])
  await db.exec('set role authenticated')
}
const item=randomUUID(),bank=randomUUID(),entry=randomUUID(),receipt=randomUUID()
const cmd=async (resource,operation,id,patch,expectedVersion=0)=>call('money_command',[{
  resource,operation,schemaVersion:1,operationId:randomUUID(),target:{id},expectedVersion,patch}])
const load=(goals=true)=>call('money_stock_activity',[item,goals])
const record=(version,request,id=randomUUID())=>call('money_stock_record',[item,version,id,request])
const events=()=>value('select count(*)::int result from public.supply_usage_events')
const remaining=async()=>{
  await db.exec('reset role')
  const n=await value("select (lemma_money.supplies($1)->0->>'estimatedQuantity')::numeric::int result",[owner])
  await signedIn(owner)
  return n
}
try {
  await setup()
  const day=await value('select lemma_money.owner_day($1)::text result',[owner])
  const monday=await value("select date_trunc('week',lemma_money.owner_day($1)::timestamp)::date::text result",[owner])
  const previous=new Date(Date.parse(monday)-86400000).toISOString().slice(0,10)
  await signedIn(owner)
  equal((await cmd('money_accounts','create',bank,{label:'Cash',kind:'bank',openingOn:'2000-01-01',balanceMinor:100000})).status,'applied')
  equal((await cmd('money_entries','create_manual',entry,{accountId:bank,valueOn:day,amountMinor:-1000,merchantText:'Shop'})).status,'applied')
  equal((await cmd('supply_items','create',item,{label:'Fruit',area:'Kitchen',unit:'items',quantity:'0',reorderAt:'1',observedOn:day})).status,'applied')
  await db.exec('reset role')
  await q(`insert into public.money_receipts(id,user_id,file_hash,issued_on,merchant_text,total_minor,proofs,status)
    values($1,$2,repeat('a',64),$3,'Shop',1000,'[]','parsed')`,[receipt,owner,day])
  await q(`insert into public.money_receipt_lines(user_id,receipt_id,item_no,name_text,quantity,unit,line_minor,supply_item_id)
    values($1,$2,1,'Fruit',5,'items',1000,$3)`,[owner,receipt,item])
  await signedIn(owner)
  const purchase=()=>cmd('money_receipts','commit',receipt,{entryId:entry,observeSupplies:true},1)
  equal((await purchase()).status,'applied')
  equal((await purchase()).status==='applied',false)
  equal((await load()).rows.filter(r=>r.entryId===entry).length,1)
  equal(await remaining(),5)
  const rule={id:randomUUID(),version:1,effectiveOn:monday,zone:'Asia/Kolkata',rolloverHour:0,
    cycle:{kind:'week',startsOn:1},eligibleDays:[0,1,2,3,4,5,6],coverage:'complete',streak:'off',paused:false,
    bindings:[{measure:'manual.checkins',mode:'total',alias:'servings',digest:'b'.repeat(64)}],
    condition:{op:'count',alias:'servings',compare:'lte',unit:'count',target:2}}
  const link={kind:'link',rule,packQuantity:5,servingsPerPack:5}
  equal(await record(2,{...link,servingsPerPack:0}),false)
  equal(await record(2,link),true)
  equal((await load()).goal.rule,rule)
  equal((await load()).rows.some(row=>row.kind==='personal'),false)
  const id=randomUUID(),personal={kind:'personal',goalId:rule.id}
  equal(await record(3,{...personal,goalId:randomUUID()}),false)
  equal(await record(3,personal,id),true)
  equal(await record(3,personal,id),true)
  equal(await record(3,{kind:'waste',quantity:1},id),false)
  equal(await record(3,personal),false)
  equal(await record(4,{kind:'household',quantity:1}),true)
  equal(await record(5,{kind:'waste',quantity:1}),true)
  equal(await remaining(),2)
  equal((await load(false)).goal,null)
  equal((await load(false)).rows.some(r=>r.goalId||r.kind==='personal'),false)
  const confirmed=(await load()).rows.filter(r=>r.kind==='personal')
  equal(confirmed.length,1)
  const servingId=confirmed[0].id
  equal(await record(6,{kind:'correct',servingId,on:'2999-01-01'}),false)
  equal(await record(6,{kind:'correct',servingId,on:previous}),true)
  equal((await load()).rows.find(r=>r.id===servingId).on,previous)
  equal(await remaining(),2)
  equal(await record(7,{kind:'undo',servingId}),true)
  equal((await load()).rows.find(r=>r.id===servingId).voided,true)
  equal(await remaining(),3)
  equal(await record(8,{kind:'undo',servingId}),false)
  equal(await record(8,{kind:'lost',quantity:1}),true)
  equal(await remaining(),2)
  equal(await record(9,{kind:'snooze'}),true)
  equal((await load()).snooze>day,true)
  equal(await value('select count(*)::int result from public.money_entries where id=$1 and status=\'posted\'',[entry]),1)
  equal(await record(10,{kind:'household',quantity:3}),false)
  const nextMonday=new Date(Date.parse(monday)+7*86400000).toISOString().slice(0,10)
  const nextRule={...rule,version:2,effectiveOn:nextMonday,condition:{...rule.condition,compare:'gte',target:3}}
  equal(await record(10,{kind:'change',rule:nextRule}),true)
  equal((await load()).goal.rule,rule)
  equal(await record(11,personal),true)
  equal(await record(12,personal),true)
  equal(await remaining(),0)
  const [first,second]=(await load()).rows.filter(r=>r.kind==='personal' && !r.voided)
  equal(await record(13,{kind:'undo',servingId:first.id}),false)
  equal(await record(13,{kind:'undo',servingId:second.id}),true)
  equal(await remaining(),1)
  equal(await record(14,{kind:'undo',servingId:first.id}),true)
  equal(await remaining(),2)
  equal((await load()).affected,[previous])
  equal(await events(),13)
  const exported=await call('lemma_export_page',['supply_usage_events',null,100])
  equal(exported.rows.length,13)
  equal(exported.rows.every(r=>r.user_id===owner),true)
  await denied(q('delete from public.supply_usage_events'))
  await signedIn(other)
  equal(await events(),0)
  equal(await load(),null)
  equal(await record(15,personal),false)
  equal((await call('lemma_export_page',['supply_usage_events',null,100])).rows.length,0)
  await signedIn(owner,{client_id:client})
  equal(await events(),0)
  equal(await load(),null)
  equal(await record(15,personal),false)
  await db.exec('reset role')
  await q("update auth.sessions set not_after=now()-interval '1 second' where user_id=$1",[owner])
  await signedIn(owner)
  equal(await events(),0)
  equal(await load(),null)
  equal(await record(15,personal),false)
  await db.exec('reset role')
  await q('delete from auth.users where id=$1',[owner])
  equal(await events(),0)
  console.log('OS-L100 stock activity passed',checks,'assertions')
} finally { await db.close() }
