import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile, readdir } from 'node:fs/promises'
import { authJwt } from './fixtures/auth-jwt.mjs'
import { openN191Postgres } from './fixtures/n191-pg-fixture.mjs'
import { oauthProviderSchemaSql } from '../../fixtures/oauth-consent/provider-schema.mjs'

const root = new URL('../../../', import.meta.url)
const read = file => readFile(new URL(file, root), 'utf8')
const plan = JSON.parse(await read('contracts/v3/workflow-plan.fixtures.json')).valid[0]
const [issue] = JSON.parse(await read('contracts/v3/workflow-advance.fixtures.json')).valid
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
  await db.exec(db.native ? 'create extension pgcrypto with schema extensions' :
    "create function extensions.gen_random_bytes(n int) returns bytea language sql as $$select decode(repeat('00',n),'hex')$$")
  await db.exec(authJwt)
  await db.exec(oauthProviderSchemaSql)
  const files = (await readdir(new URL('supabase/migrations/', root))).filter(f => f.endsWith('.sql') && !f.includes('_storage')).sort()
  for (const file of files) await db.exec(await read('supabase/migrations/' + file))
  await db.exec(await read('supabase/tests/os_l71_hosts.sql'))
  console.log('OS-L71 migrations and ACL checks passed', files.length)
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
const flags = { driveTasks: true, workflows: true, workflowHosts: true }
const connection = { provider: 'codex', mode: 'pull', installation_ref: 'fixture-install',
  workspace_ref: 'fixture-workspace', host_task_ref: 'fixture-scheduled-task' }
const testLink = (provider = 'codex', mode = 'pull') => call('workflow_host_test', [
  task,provider,connection.installation_ref,connection.workspace_ref,connection.host_task_ref,mode,
])
const status = () => call('workflow_host_status', [])
const confirm = (id, receipt) => call('workflow_host_confirm', [id, receipt])
const revoke = id => call('workflow_host_revoke', [id])
const start = (binding, slot, planId = plan.plan_id, due = 'now') => call('workflow_start', [
  task, planId, 1, slot, due, member, binding, new Date(Date.now() + 600000).toISOString(), 'snapshot-1', true,
])
const auth = [owner,client,oauth,Math.floor(Date.now()/1000)+600]
async function request(tool, fields, caller = auth) {
  const context = [...caller,randomUUID(),tool]
  const admit = await call('workflow_host_admit', [...context,true])
  if (admit !== 'allowed') return admit
  return call('workflow_host_call', [...context,JSON.stringify(fields)])
}
const claim = fields => request('workflow.claim', fields)
const report = (fields, job, more = {}) => request('workflow.report', {...fields,
  request_id: job.request_id, lease_id: job.lease_id, epoch: job.epoch, revision: job.revision,
  outcome:'ok',result_ref:job.kind==='probe' ? job.input_ref : 'result-ref-1',...more,
})
async function exercise() {
  await q('insert into auth.sessions(id,user_id,oauth_client_id) values($1,$2,$3)', [oauth,owner,client])
  await q('insert into public.life_policy(user_id,enabled) values($1,true) on conflict(user_id) do update set enabled=true', [owner])
  await q('insert into public.settings(user_id,connector_secret,flags) values ($1,$2,$3)', [
    owner, 'a'.repeat(48),JSON.stringify({...flags, workflowHosts:false}),
  ])
  await signedIn(owner)
  const [context] = await call('workflow_task_contexts', [])
  equal(context.task_ref,task)
  equal(context.participant_ref,member)
  await denied(testLink())
  await db.exec('reset role')
  await q('update public.settings set flags=$1 where user_id=$2', [JSON.stringify(flags),owner])
  await signedIn(owner)
  await denied(testLink('codex','wake'))
  const binding = await testLink()
  const fields = {...connection,binding_id:binding}
  equal((await status())[0].state,'testing')
  await signedIn(other)
  equal(await call('workflow_task_contexts', []),[])
  equal(await status(),[])
  equal(await revoke(binding),false)
  await denied(testLink())
  await signedIn(owner)
  const ready = structuredClone(plan)
  ready.plan_id = 'fixture-host'
  ready.root.nodes[1] = {kind:'consult',node_id:'ask',effect:'consult',alias:'agent',inputs:[],outputs:[],timeout_ms:30000,on_timeout:'pause'}
  for (const p of [plan,ready]) {
    equal(await call('workflow_publish',[task,JSON.stringify(p)]),1)
    equal(await call('workflow_set_enabled',[task,p.plan_id,1,true]),true)
  }
  await start(binding,'phone')
  const run = await start(binding,'host',ready.plan_id)
  await start(binding,'future',ready.plan_id,new Date(Date.now()+120000).toISOString())
  await service()
  equal(await request('workflow.claim',fields,[owner,client,oauth,1]),'denied','expired OAuth')
  equal(await request('workflow.claim',fields,[owner,client,randomUUID(),auth[3]]),'denied','wrong OAuth session')
  equal(await claim({...fields,provider:'claude_code'}),null)
  equal(await claim({...fields,workspace_ref:'wrong-space'}),null)
  equal(await claim({...fields,mode:'manual'}),null)
  const probe = await claim(fields)
  equal(probe.kind,'probe')
  equal((await claim(fields)).status,'unverified')
  equal(await report(fields,probe,{result_ref:'wrong-echo'}),null)
  const receipt = await report(fields,probe)
  equal(receipt.status,'reported')
  equal(await report(fields,probe),receipt)
  equal((await claim(fields)).status,'unverified')
  await signedIn(owner)
  equal((await status())[0].state,'confirm')
  equal(await confirm(binding,randomUUID()),false)
  equal(await confirm(binding,receipt.receipt_id),true)
  equal(await confirm(binding,receipt.receipt_id),false,'one-use test')
  equal((await status())[0].state,'verified')
  await service()
  const first = await claim(fields)
  equal(first.kind,'start')
  equal(await call('workflow_claim',[owner,task,client,run,binding,0]),null,'start already leased')
  equal(first.input_ref,'snapshot-1')
  equal((await claim(fields)).status,'phone_pending','no second dispatch or premature future start')
  equal(await report(fields,first,{epoch:1}),null)
  equal(await report(fields,first,{lease_id:randomUUID()}),null)
  equal(await report(fields,first,{revision:2}),null)
  equal((await report(fields,first,{outcome:'quota',result_ref:undefined})).status,'backoff')
  equal((await claim(fields)).status,'backoff')
  await signedIn(owner)
  equal(Boolean((await status())[0].retry_at),true)
  await db.exec('reset role')
  await q("update lemma_life.workflow_hosts set retry_at=clock_timestamp()-interval '1 second'")
  await service()
  const again = await claim(fields)
  equal(again.request_id,first.request_id)
  equal(again.lease_id!==first.lease_id,true)
  equal(await report(fields,first),null,'old lease')
  const done = await report(fields,again)
  equal(done.status,'reported')
  equal(await report(fields,again),done,'durable receipt')
  equal(await report(fields,again,{result_ref:'different'}),null)
  const released = await call('workflow_claim',[owner,task,client,run,binding,0])
  equal(Boolean(released.lease_id && released.lease_id!==again.lease_id),true,'distinct runner lease after report')
  await signedIn(owner)
  equal((await call('workflow_host_results',[task,run]))[0].result_ref,'result-ref-1')
  equal((await status())[0].phone_pending,1)
  const decision = await start(binding,'consult')
  await service()
  const runner = await call('workflow_claim',[owner,task,client,decision,binding,0])
  const command = {...issue,run_id:decision,lease_id:runner.lease_id,binding_id:binding,
    checkpoint:{...issue.checkpoint,node_id:'advise'},
    requests:[{...issue.requests[0],node_id:'advise',operation:'consult'}]}
  await call('workflow_advance',[owner,task,client,JSON.stringify(command)])
  const consult = await claim(fields)
  equal(consult.kind,'consult')
  await signedIn(owner)
  equal(await call('workflow_stop',[task,decision]),1)
  await service()
  equal(await report(fields,consult),null,'cancelled')
  await signedIn(owner)
  const expired = await testLink('claude_code','manual')
  const manual = {...fields,binding_id:expired,provider:'claude_code',mode:'manual'}
  await service()
  const late = await claim(manual)
  equal(late.kind,'probe')
  await db.exec('reset role')
  await q("update lemma_life.workflow_host_requests set expires_at=clock_timestamp()-interval '1 second' where binding_id=$1",[expired])
  await service()
  equal(await report(manual,late),null)
  await signedIn(owner)
  equal((await status()).find(row=>row.binding_id===expired).state,'expired')
  await db.exec('reset role')
  await q('update public.life_policy set enabled=false where user_id=$1',[owner])
  await signedIn(owner)
  equal(await revoke(binding),true)
  const row = (await status()).find(row=>row.binding_id===binding)
  equal(row.state,'revoked')
  equal(row.phone_pending,1)
  await db.exec('reset role')
  await q('update public.life_policy set enabled=true where user_id=$1',[owner])
  await service()
  equal(await claim(fields),null)
  equal(await report(fields,again),null)
  await db.exec('reset role')
  await q('insert into public.account_deletion_requests(user_id) values ($1)',[owner])
  await service()
  equal(await claim(manual),'denied')
  await call('lemma_purge_account_rows',[owner])
  await db.exec('reset role')
  await q('delete from auth.users where id=$1',[owner])
  for (const table of ['hosts','host_requests','host_audit']) {
    equal(await value('select count(*)::int as result from lemma_life.workflow_'+table),0)
  }
}
try {
  await setup()
  await exercise()
  console.log('PASS OS-L71',checks,db.native?'PostgreSQL':'PGlite','assertions')
} finally {
  await db.close()
}
