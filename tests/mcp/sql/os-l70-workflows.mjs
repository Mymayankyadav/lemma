import { exercisePhone } from './fixtures/os-l70-native.mjs'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile, readdir } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'
import { authJwt } from './fixtures/auth-jwt.mjs'
import { openN191Postgres } from './fixtures/n191-pg-fixture.mjs'
import { oauthProviderSchemaSql } from '../../fixtures/oauth-consent/provider-schema.mjs'

const root = new URL('../../../', import.meta.url)
const read = file => readFile(new URL(file, root), 'utf8')
const plan = JSON.parse(await read('contracts/v3/workflow-plan.fixtures.json')).valid[0]
const [issue, finish] = JSON.parse(await read('contracts/v3/workflow-advance.fixtures.json')).valid
const native = process.env.NOTIF_TEST_DATABASE_URL
const db = native ? await openN191Postgres(native) : new (await import(process.env.PGLITE_MODULE || '@electric-sql/pglite')).PGlite()
const q = async (sql, args = [], conn = db) => (await conn.query(sql, args)).rows[0]
const value = async (sql, args, conn) => (await q(sql, args, conn)).result
const call = (name, args, conn = db) => value('select public.' + name + '(' +
  args.map((_, i) => '$' + (i + 1)).join(',') + ') as result', args, conn)
const owner = randomUUID(), other = randomUUID(), client = randomUUID()
const sessions = new Map([[owner, randomUUID()], [other, randomUUID()]])
const binding = 'binding-1'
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
  for (const file of files) {
    const sql = await read('supabase/migrations/' + file)
    if (file === '20261224000703_os_l70_owner_controls.sql') await upgradeOwnerControls(sql)
    await db.exec(sql)
  }
  await db.exec(await read('supabase/tests/os_l70_workflows.sql'))
  console.log('OS-L70 migrations and ACL checks passed', files.length)
  await seedTask()
}

async function seedTask() {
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
const start = (slot, due = 'now', scheduled = false) => call('workflow_start', [
  task, plan.plan_id, 1, slot, due, member, binding, new Date(Date.now() + 1800000).toISOString(), 'snapshot-1', scheduled,
])
const claim = (run, conn = db, bind = binding, epoch = 0, user = owner, principal = client) =>
  call('workflow_claim', [user, task, principal, run, bind, epoch], conn)
const advance = (batch, conn = db) => call('workflow_advance', [owner, task, client, JSON.stringify(batch)], conn)
const command = (lease, fields = {}) => ({
  ...issue, run_id: lease.run_id, lease_id: lease.lease_id, expected_version: lease.version,
  event_id: randomUUID(), ...fields,
})
const count = table => value('select count(*)::integer as result from lemma_life.workflow_' + table)

// Upgrade a populated 701 database, then roll back the fixture and DDL together
// so the normal clean-install, ACL and concurrency checks still run unchanged.
async function upgradeOwnerControls(sql) {
  await db.exec('begin')
  try {
    await seedTask()
    await q('insert into public.settings(user_id,connector_secret,flags) values($1,$2,$3)',
      [owner, 'a'.repeat(48), '{"workflows":true,"driveTasks":true}'])
    await signedIn(owner)
    await call('workflow_publish', [task, JSON.stringify(plan)])
    const queued = await start('old-queue'), claimed = await start('old-claim')
    const cancelled = await start('old-stop'), received = await start('old-receipt')
    await service()
    for (const run of [queued, claimed, cancelled, received]) {
      const batch = await advance(command(await claim(run), {
        checkpoint: {...issue.checkpoint, node_id: 'save'},
        requests: [{...issue.requests[0], node_id: 'save', operation: 'write'}],
      }))
      if (run === claimed) await claim(run)
      if (run === received) await advance(command(await claim(run), {
        checkpoint: finish.checkpoint, requests: [],
        receipts: [{delivery_id: batch.deliveries[0], result_ref: 'old-receipt'}],
      }))
    }
    await signedIn(owner)
    await call('workflow_stop', [task, cancelled])
    await db.exec('reset role')
    await db.exec(sql)
    equal(await value('select count(*)::int as result from lemma_life.workflow_wakes where was_claimed is null'),
      4, 'the upgrade must leave existing rows untouched')
    await signedIn(owner)
    const view = async run => (await call('workflow_run_views', [task, run]))[0]
    const effect = async run => (await view(run)).effects[0]
    equal((await effect(queued)).state, 'queued')
    equal((await effect(claimed)).state, 'uncertain')
    equal((await effect(cancelled)).state, 'uncertain', 'legacy cancellation cannot rule out delivery')
    equal((await effect(received)).result_ref, 'old-receipt')
    for (const run of [claimed, queued]) {
      equal(await call('workflow_set_paused', [task, run, 0, 1, true]), true)
      equal((await view(run)).can_resume, run === queued)
      equal(await call('workflow_set_paused', [task, run, 0, 2, false]), run === queued)
      await call('workflow_stop', [task, run])
      equal((await effect(run)).state, run === queued ? 'cancelled' : 'uncertain',
        'first update retains knowledge of the pre-upgrade handoff')
    }
  } finally {
    await db.exec('rollback')
  }
}

async function ownerControls(completed,expired) {
  const inspect = run => call('workflow_run_views',[task,run])
  const receipt = (run,from=0) => call('workflow_control_receipt',[task,run,from])
  const pause = (run,version,paused=true,epoch=0) => call('workflow_set_paused',[task,run,epoch,version,paused])
  await db.exec('reset role')
  await q('insert into public.settings(user_id,connector_secret,flags) values($1,$2,$3)',[
    owner,'a'.repeat(48),'{"workflows":true,"driveTasks":true}',
  ])
  await signedIn(owner)
  const controlled = await start('owner-controls')
  const unsafe = await start('uncertain-write')
  const waitingForPhone = await start('native-pause')
  const live = await start('grant-expiry')
  const approval = await start('decision')
  const [finished] = await inspect(completed)
  equal(finished.state,'done')
  equal(finished.effects.filter(e=>e.result_ref).map(e=>e.result_ref),['fixture-result'])
  equal(JSON.stringify(finished).includes('snapshot-1'),false)
  equal(JSON.stringify(finished).includes('journal-1'),false)
  equal(finished.events.map(e=>e.version),[1,2,3])
  equal((await inspect(expired))[0].stale,true)
  equal(await pause(expired,0),false)
  equal(await pause(completed,3),false)
  await service()
  await denied(inspect(controlled))
  const before=await claim(controlled)
  await signedIn(other)
  equal(await inspect(controlled),[])
  equal(await receipt(controlled),null)
  await denied(pause(controlled,0))
  await signedIn(owner,{client_id:client})
  equal(await inspect(controlled),[])
  equal(await receipt(controlled),null)
  await denied(pause(controlled,0))
  await signedIn(owner)
  equal(await pause(controlled,0,true,1),false,'stale epoch')
  equal(await pause(controlled,1),false,'stale version')
  equal(await pause(controlled,0),true)
  equal(await pause(controlled,0),false)
  const [view] = await inspect(controlled)
  equal([view.state,view.owner_paused,view.can_resume,view.version],['paused',true,true,1])
  equal(await receipt(controlled),null,'not resumed')
  await service()
  await denied(advance(command(before)))
  equal(await claim(controlled),null,'owner pause fences work')
  await db.exec('reset role')
  await q("update public.settings set flags='{}' where user_id=$1",[owner])
  await signedIn(owner)
  equal((await inspect(controlled))[0].can_resume,false)
  equal(await pause(controlled,1,false),false)
  await db.exec('reset role')
  await q('update public.settings set flags=$1 where user_id=$2',['{"workflows":true,"driveTasks":true}',owner])
  await signedIn(owner)
  equal(await pause(controlled,1,false),true)
  equal(await pause(controlled,1,false),false)
  equal(await receipt(controlled),{run_id:controlled,generation:0,epoch:0,from_version:0,version:2,
    checkpoint:before.checkpoint,controls:[{version:1,kind:'owner_pause',epoch:0},{version:2,kind:'owner_resume',epoch:0}]})
  equal(await receipt(controlled,2),null)
  await db.exec('reset role')
  await q("update lemma_life.workflow_events set command=jsonb_set(command,'{generation}','15') where run_id=$1 and version=1",[controlled])
  await signedIn(owner)
  equal(await receipt(controlled),null,'generation gap')
  await db.exec('reset role')
  await q("update lemma_life.workflow_events set command=jsonb_set(command,'{generation}','0') where run_id=$1 and version=1",[controlled])
  await service()
  const fresh=await claim(controlled)
  equal(fresh.lease_id!==before.lease_id,true)
  equal(fresh.version,2)
  equal(fresh.checkpoint,before.checkpoint)
  await denied(advance(command(before)))
  await advance(command(fresh))
  await signedIn(owner)
  equal(await pause(controlled,3),true)
  equal(await pause(controlled,4,false),true)
  equal(await receipt(controlled),null,'worker transition cannot be skipped')
  equal((await receipt(controlled,3)).version,5)
  equal(await call('workflow_stop',[task,controlled]),1)
  equal(await receipt(controlled,3),null)
  equal(await pause(controlled,6,false,1),false)
  await service()
  const handoff=await claim(unsafe)
  await advance(command(handoff,{checkpoint:{...issue.checkpoint,node_id:'save'},
    requests:[{...issue.requests[0],node_id:'save',operation:'write'}]}))
  await claim(unsafe)
  const native=await claim(waitingForPhone)
  await advance(command(native,{checkpoint:{...issue.checkpoint,state:'paused'},requests:[]}))
  const decision=await claim(approval)
  await advance(command(decision,{checkpoint:{...issue.checkpoint,node_id:'review'},
    requests:[{...issue.requests[0],node_id:'review',operation:'approval',input_ref:'missing-request'}]}))
  await signedIn(owner)
  equal((await inspect(approval))[0].decision,null,'unmatched approval is never actionable')
  const [paused] = await inspect(waitingForPhone)
  equal([paused.state,paused.owner_paused,paused.can_resume],['paused',false,false])
  equal(await pause(waitingForPhone,1,false),false,'no native pause override')
  equal(await pause(unsafe,1),true)
  equal((await inspect(unsafe))[0].can_resume,false)
  equal(await pause(unsafe,2,false),false,'unresolved write')
  equal(await call('workflow_stop',[task,unsafe]),1)
  equal((await inspect(unsafe))[0].effects,[{operation:'write',node_id:'save',state:'uncertain',result_ref:null}])
  equal(await pause(live,0),true)
  await db.exec('reset role')
  await q("update lemma_life.workflow_runs set grant_expires=clock_timestamp()-interval '1 second' where run_id=$1",[live])
  await signedIn(owner)
  equal(await pause(live,1,false),false,'grant expired during pause')
  equal((await inspect(live))[0].can_resume,false)
  equal((await inspect(null)).some(r=>r.run_id===controlled && r.state==='stopped'),true)
}

async function exercise() {
  await signedIn(owner)
  equal(await call('workflow_publish', [task, JSON.stringify(plan)]), 1, 'publish')
  equal(await call('workflow_publish', [task, JSON.stringify(plan)]), 1, 'publish replay')
  await denied(call('workflow_publish', [task, JSON.stringify({ ...plan, on_failure: 'pause' })]), '23505')
  const run = await start('scheduled:1')
  equal(await start('scheduled:1'), run, 'one occurrence')
  equal(await count('runs'), 1)
  const saved = () => call('workflow_saved', [task, plan.plan_id, 1])
  const toggle = enabled => call('workflow_set_enabled', [task, plan.plan_id, 1, enabled])
  equal(await saved(), [{ plan, enabled: false }], 'publish does not enable')
  await denied(start('calendar', 'now', true))
  equal(await toggle(true), true)
  equal(await saved(), [{ plan, enabled: true }])
  const scheduled = await start('calendar', 'now', true)
  equal(await toggle(false), false)
  const later = await start('later', new Date(Date.now() + 600000).toISOString())
  const stopped = await start('stop')
  const expired = await start('expired')
  const revoked = await start('revoked')
  const waiting = await start('superseded')
  const nativeRun = db.native && await start('native')
  await denied(claim(run))
  await denied(db.exec("update lemma_life.workflow_runs set version=4"))
  await signedIn(other)
  equal(await count('runs'), 0, 'foreign owner')
  await denied(call('workflow_stop', [task, run]))
  await signedIn(owner, { client_id: client })
  equal(await count('plans'), 0, 'OAuth cannot read owner projections')
  await service()
  equal(await claim(scheduled), null, 'paused occurrence')
  equal(await claim(later), null, 'future occurrence')
  await denied(claim(run, db, binding, 0, other))
  await denied(claim(run, db, binding, 0, owner, randomUUID()))
  await denied(claim(run, db, 'wrong-binding'))
  await denied(claim(run, db, binding, 1))
  const lease = await claim(run)
  equal(lease.version, 0)
  equal(await claim(run), null, 'a second claimant gets no lease')
  const cmd = command(lease)
  for (const patch of [{ binding_id: 'wrong-binding' }, { epoch: 1 }, { expected_version: 1 },
    { lease_id: randomUUID() }, { revision: 2 }]) await denied(advance({ ...cmd, ...patch }))
  await denied(advance({ ...cmd, requests: [{ ...issue.requests[0], operation: 'write' }] }))
  // A later item fails after the first insert. Neither the queue nor cursor may survive.
  await denied(advance({ ...cmd, requests: [...cmd.requests, ...cmd.requests] }), '23505')
  await signedIn(owner)
  for (const table of ['events', 'assignments', 'wakes']) equal(await count(table), 0, 'rollback ' + table)
  await service()
  const result = await advance(cmd)
  equal(await advance(cmd), result, 'lost response replay')
  await denied(advance({ ...cmd, requests: [] }), '23505')
  await signedIn(owner)
  await toggle(true)
  await service()
  const active = await claim(scheduled)
  equal(active.version, 0, 'enabled schedule can start')
  await signedIn(owner)
  await toggle(false)
  await service()
  equal((await advance(command(active))).version, 1, 'pausing a schedule leaves its active run independent')
  const next = await claim(run)
  equal(next.version, 1)
  equal(next.pending[0].delivery_id, result.deliveries[0])
  const retried = await advance(command(next, { requests: [{ ...issue.requests[0], attempt: 1 }] }))
  const retryLease = await claim(run)
  equal(retryLease.pending[0].assignment_id, next.pending[0].assignment_id, 'same logical effect')
  equal(retryLease.pending[0].delivery_id !== next.pending[0].delivery_id, true, 'fresh attempt')
  const done = command(retryLease, { checkpoint: finish.checkpoint, requests: [],
    receipts: [{ delivery_id: retried.deliveries[0], result_ref: 'fixture-result' }] })
  await denied(advance({ ...done, receipts: [{ ...done.receipts[0], delivery_id: result.deliveries[0] }] }))
  await denied(advance({ ...done, receipts: [] }))
  const durable = await advance(done)
  equal(await advance(done), durable, 'idempotent completion')
  equal(await claim(run), null, 'terminal run')
  const stopLease = await claim(stopped)
  await advance(command(stopLease))
  const inFlight = await claim(stopped)
  await signedIn(owner)
  equal(await count('effect_receipts'), 1)
  equal(await call('workflow_stop', [task, stopped]), 1)
  equal(await call('workflow_stop', [task, stopped]), 1, 'idempotent stop')
  equal(await value("select count(*)::int as result from lemma_life.workflow_wakes where state='cancelled'"), 1)
  await service()
  await denied(advance(command(inFlight)))
  await denied(claim(stopped, db, binding, 1))
  const old = await claim(waiting)
  await db.exec('reset role')
  await q("update lemma_life.workflow_runs set lease_until=clock_timestamp()-interval '1 second' where run_id=$1", [waiting])
  await q("update lemma_life.workflow_runs set grant_expires=clock_timestamp()-interval '1 second' where run_id=$1", [expired])
  await service()
  await denied(claim(expired))
  await denied(advance(command(old)))
  const newer = await claim(waiting)
  equal(newer.lease_id !== old.lease_id, true, 'expired lease replaced')
  await denied(advance(command(old)))
  if (db.native) await contend(nativeRun)
  await ownerControls(run,expired)
  await exercisePhone({db,q,call,value,owner,other,client,sessions,task,member,plan,signedIn,service,equal,denied,command})
  await db.exec('reset role')
  await q("update lemma_life.drive_task_participants set epoch=epoch+1 where ref=$1", [member])
  await service()
  await denied(claim(revoked))
  await db.exec('reset role')
  await q('insert into public.account_deletion_requests(user_id) values ($1)', [owner])
  await service()
  await denied(claim(waiting))
  await call('lemma_purge_account_rows', [owner])
  await db.exec('reset role')
  for (const table of ['plans','schedules','occurrences','runs','events','assignments','wakes','effect_receipts','phone_inputs','candidates']) {
    equal(await count(table), 0, 'purged ' + table)
  }
}

// Only the CI fixture exposes independent sockets. Force actual lock overlap
// and a backend crash while the outbox and cursor are still uncommitted.
async function contend(run) {
  const first = Promise.withResolvers(), release = Promise.withResolvers(), pid = Promise.withResolvers()
  const writer = fn => db.transaction(async conn => {
    await conn.query('set local role service_role')
    return fn(conn)
  })
  const one = writer(async conn => {
    const result = await claim(run, conn)
    first.resolve()
    await release.promise
    return result
  })
  await Promise.race([first.promise, one])
  const two = writer(async conn => {
    pid.resolve(await value('select pg_backend_pid() as result', [], conn))
    return claim(run, conn)
  })
  try {
    const blocked = await Promise.race([pid.promise, two])
    let waiting = false
    for (let i = 0; i < 250 && !waiting; i++) {
      waiting = await value('select cardinality(pg_blocking_pids($1))>0 as result', [blocked])
      if (!waiting) await delay(20)
    }
    equal(waiting, true, 'real blocking on first claim')
  } finally {
    release.resolve()
  }
  const [won, lost] = await Promise.all([one, two])
  equal(lost, null, 'no second lease')
  const batch = command(won)
  const prepared = Promise.withResolvers()
  const dying = writer(async conn => {
    conn.on('error', () => {}) // The terminated socket also emits a disconnect.
    await advance(batch, conn)
    prepared.resolve(await value('select pg_backend_pid() as result', [], conn))
    await conn.query('select pg_sleep(10)')
  })
  const backend = await Promise.race([prepared.promise, dying])
  const failed = assert.rejects(dying, /terminat|closed|connection/i)
  await db.exec('reset role')
  equal(await value('select pg_terminate_backend($1) as result', [backend]), true)
  await failed
  for (const table of ['events','assignments','wakes']) {
    equal(await value('select count(*)::int as result from lemma_life.workflow_' + table + ' where run_id=$1', [run]), 0)
  }
  equal(await value('select version as result from lemma_life.workflow_runs where run_id=$1', [run]), 0)
  await service()
  equal((await advance(batch)).version, 1, 'original command still commits exactly once')
}

try {
  await setup()
  await exercise()
  console.log('PASS OS-L70', checks, db.native ? 'PostgreSQL including two writers and interrupted transaction' : 'PGlite assertions')
} finally {
  await db.close()
}
