import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {setTimeout as wait} from 'node:timers/promises';

const {default: pg} = await import(process.env.PG_MODULE || 'pg');
const socket = process.env.N195_PG_SOCKET;
let connection;
if (socket) {
  if (!socket.startsWith('/') || socket.includes('..')) throw Error('Use an isolated PostgreSQL socket directory');
  connection = {host: socket, port: Number(process.env.N195_PG_PORT || 5432), user: 'postgres'};
} else {
  const url = new URL(process.env.NOTIF_TEST_DATABASE_URL || 'postgres://invalid');
  if (!['postgres:', 'postgresql:'].includes(url.protocol) ||
      !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
      url.username !== 'postgres' || url.password !== 'test-only' || url.pathname !== '/lemma_test' ||
      url.search || url.hash) throw Error('Use the isolated localhost lemma_test PostgreSQL service');
  connection = {host: url.hostname.replace(/^\[|\]$/g, ''), port: Number(url.port || 5432),
    user: 'postgres', password: 'test-only'};
}
const database = 'lemma_n309_' + randomUUID().replaceAll('-', '');
async function connect(name) {
  const db = new pg.Client({...connection, database: name});
  await db.connect();
  await db.query("set statement_timeout = '12s'");
  return db;
}
const value = async (db, sql, args) => (await db.query(sql, args)).rows[0]?.value;
const code = expected => error => error.code === expected;
const tables = ['life_policy', 'life_clients', 'life_access_requests', 'life_grants', 'life_grant_uses'];
const owner = randomUUID(), other = randomUUID(), fresh = randomUUID();
const session = randomUUID(), otherSession = randomUUID(), freshSession = randomUUID();
const oauthSession = randomUUID(), expiredSession = randomUUID();
const app = randomUUID(), secondApp = randomUUID(), otherApp = randomUUID();
const client = randomUUID(), secondClient = randomUUID(), otherClient = randomUUID();

const issuer = 'https://yemqnhnztlbyxmjxidis.supabase.co/auth/v1';
const claims = (sub, sessionId, extra) => ({
  iss: issuer, aud: 'authenticated', role: 'authenticated', sub, session_id: sessionId,
  is_anonymous: false, ...extra,
});
async function role(db, name, token) {
  await db.query('reset role');
  await db.query("select set_config('request.jwt.claims', $1, false)", [
    typeof token === 'string' ? token : JSON.stringify(token ?? {}),
  ]);
  await db.query('set role ' + name);
}

const admin = await connect('postgres');
let setup, a, b, gateway;
try {
  await admin.query('create database ' + database);
  setup = await connect(database);
  assert.equal(Math.floor(Number(await value(setup,
    "select current_setting('server_version_num') as value")) / 10000), 17);
  for (const name of ['anon', 'authenticated', 'service_role']) {
    if (!(await value(setup, 'select exists(select from pg_roles where rolname=$1) as value', [name]))) {
      await setup.query('create role ' + name);
    }
  }
  // These are realistic Auth claim/session shapes supplied by this fixture. No JWT
  // is minted and the managed Auth service is never contacted.
  await setup.query(`
    create schema auth;
    create table auth.users(id uuid primary key);
    create table auth.sessions(id uuid primary key, user_id uuid references auth.users(id),
      oauth_client_id uuid, not_after timestamptz);
    create table auth.oauth_clients(id uuid primary key, deleted_at timestamptz);
    alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
    alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;
  `);
  await setup.query(await readFile(new URL(
    '../../../supabase/migrations/20261203083839_n309_life_access.sql', import.meta.url), 'utf8'));
  assert.deepEqual((await setup.query(
    'select tablename,rowsecurity from pg_tables where schemaname=$1 order by tablename', ['public'],
  )).rows, [...tables].sort().map(tablename => ({tablename, rowsecurity: true})));
  for (const table of tables) {
    assert.equal(await value(setup, 'select count(*)::int as value from public.' + table), 0);
  }

  await setup.query('insert into auth.users values ($1),($2),($3)', [owner, other, fresh]);
  await setup.query('insert into auth.oauth_clients(id) values ($1),($2),($3)', [app, secondApp, otherApp]);
  await setup.query(`
    insert into auth.sessions values
      ($1,$2,null,null),($3,$4,null,null),($5,$6,null,null),($7,$2,$8,null),($9,$2,null,clock_timestamp())
  `, [session, owner, otherSession, other, freshSession, fresh, oauthSession, app, expiredSession]);
  await setup.query('insert into public.life_policy(user_id) values ($1),($2),($3)', [owner, other, fresh]);
  assert.deepEqual((await setup.query('select distinct enabled,generation,stopped_at from public.life_policy')).rows,
    [{enabled: false, generation: '0', stopped_at: null}]);
  assert.equal(await value(setup, 'select count(*)::int as value from public.life_grants'), 0);
  const addClient = (subject, id, appId) => setup.query(
    "insert into public.life_clients values ($1,$2,$3,'Synthetic','active')", [subject, id, appId]);
  await addClient(owner, client, app);
  await addClient(owner, secondClient, secondApp);
  await addClient(other, otherClient, otherApp);
  await assert.rejects(addClient(owner, randomUUID(), app), code('23505'));
  await assert.rejects(addClient(owner, randomUUID(), randomUUID()), code('23503'));
  const request = (subject, clientId, scope = 'life.browser', seconds = 900, gen = 0) => value(setup, `
    insert into public.life_access_requests(user_id,client_id,scope,requested_seconds,generation,deadline_at)
    values ($1,$2,$3,$4,$5,clock_timestamp() + interval '1 day') returning id as value
  `, [subject, clientId, scope, seconds, gen]);
  await assert.rejects(request(other, client), code('23503'));
  for (const scope of ['', '*', 'life.*', 'life.browser.extra']) {
    await assert.rejects(request(owner, client, scope), code('23514'));
  }
  for (const seconds of [0, -1, 901]) {
    await assert.rejects(request(owner, client, 'life.browser', seconds), code('23514'));
  }
  const approved = await request(owner, client);
  const toDeny = await request(owner, client);
  const toCancel = await request(owner, client);
  const stale = await request(owner, client, 'life.browser', 900, 1);
  const otherRequest = await request(other, otherClient);
  await assert.rejects(request(fresh, otherClient), code('23503'));

  a = await connect(database); b = await connect(database); gateway = await connect(database);
  await role(a, 'authenticated', claims(owner, session));
  await role(b, 'authenticated', claims(other, otherSession));
  await role(gateway, 'service_role');
  const stop = db => value(db, 'select public.life_stop_all() as value');
  const decide = (db, id, approve = true) =>
    value(db, 'select lemma_life.decide_access($1,$2) as value', [id, approve]);
  const allows = (db, subject, clientId, grantId, scope = 'life.browser') =>
    value(db, 'select lemma_life.grant_allows($1,$2,$3,$4) as value', [subject, clientId, grantId, scope]);
  await assert.rejects(decide(a, approved), code('42501'));
  assert.equal(await allows(gateway, fresh, client, randomUUID()), false);

  // A privileged synthetic setup is the only way these fixtures enable a policy.
  await setup.query('update public.life_policy set enabled=true where user_id in ($1,$2)', [owner, other]);
  await assert.rejects(decide(a, otherRequest), code('42501'));
  await assert.rejects(decide(a, stale), code('42501'));
  const grant = await decide(a, approved);
  const otherGrant = await decide(b, otherRequest);
  assert.match(grant, /^[0-9a-f-]{36}$/);
  assert.equal(await decide(a, toDeny, false), null);
  await assert.rejects(decide(a, toDeny), code('42501'));
  await assert.rejects(decide(a, approved), code('42501'));
  assert.equal(await allows(gateway, owner, client, grant), true);
  assert.equal(await allows(gateway, owner, secondClient, grant), false);
  assert.equal(await allows(gateway, other, client, grant), false);
  assert.equal(await allows(gateway, owner, client, grant, 'life.lookup'), false);
  assert.equal(await allows(gateway, owner, client, grant, '*'), false);
  await assert.rejects(allows(a, owner, client, grant), code('42501'));
  await assert.rejects(decide(gateway, approved), code('42501'));
  await assert.rejects(stop(gateway), code('42501'));

  const window = await setup.query(`
    select extract(epoch from expires_at - issued_at)::int as duration,
      tstzrange(issued_at,expires_at,'[)') @> issued_at as at_issue,
      tstzrange(issued_at,expires_at,'[)') @> expires_at as at_expiry
    from public.life_grants where user_id=$1 and id=$2
  `, [owner, grant]);
  assert.deepEqual(window.rows, [{duration: 900, at_issue: true, at_expiry: false}]);
  await assert.rejects(setup.query(
    "update public.life_grants set expires_at=issued_at + interval '901 seconds' where id=$1", [grant],
  ), code('23514'));
  const expiryRequest = await request(owner, client);
  const expired = await decide(a, expiryRequest);
  await setup.query(`
    update public.life_grants set issued_at=clock_timestamp()-interval '1 minute', expires_at=clock_timestamp()
    where id=$1
  `, [expired]);
  assert.equal(await allows(gateway, owner, client, expired), false);
  const oldRequest = await request(owner, client);
  const oldGrant = await decide(a, oldRequest);
  await setup.query('update public.life_policy set generation=1 where user_id=$1', [owner]);
  assert.equal(await allows(gateway, owner, client, oldGrant), false);
  await setup.query('update public.life_policy set generation=0 where user_id=$1', [owner]);
  await setup.query('update public.life_grants set revoked_at=clock_timestamp() where id=$1', [oldGrant]);
  assert.equal(await allows(gateway, owner, client, oldGrant), false);
  await setup.query('update auth.oauth_clients set deleted_at=clock_timestamp() where id=$1', [app]);
  assert.equal(await allows(gateway, owner, client, grant), false);
  await setup.query('update auth.oauth_clients set deleted_at=null where id=$1', [app]);

  const key = randomUUID();
  const audit = (subject, receiptKey, clientId, grantId, decision = 'served') => gateway.query(`
    insert into public.life_grant_uses(user_id,request_key,client_id,grant_id,scope,decision)
    values ($1,$2,$3,$4,'life.browser',$5)
  `, [subject, receiptKey, clientId, grantId, decision]);
  await audit(owner, key, client, grant);
  await assert.rejects(audit(owner, key, client, grant), code('23505'));
  await audit(other, key, otherClient, otherGrant);
  await assert.rejects(audit(owner, randomUUID(), secondClient, grant), code('23503'));
  await assert.rejects(audit(owner, randomUUID(), client, null), code('23514'));
  await audit(owner, randomUUID(), client, null, 'denied');
  await assert.rejects(gateway.query('delete from public.life_grant_uses'), code('42501'));
  await assert.rejects(gateway.query("update public.life_grant_uses set decision='denied'"), code('42501'));
  await assert.rejects(gateway.query('truncate public.life_grant_uses'), code('42501'));
  await assert.rejects(gateway.query('select * from public.life_grants'), code('42501'));

  for (const table of tables) {
    for (const [db, subject] of [[a, owner], [b, other]]) {
      const {rows} = await db.query('select user_id from public.' + table);
      assert(rows.length > 0 && rows.every(row => row.user_id === subject));
    }
    for (const sql of ['insert into TABLE default values', 'update TABLE set user_id=user_id',
      'delete from TABLE', 'truncate TABLE']) {
      await assert.rejects(a.query(sql.replace('TABLE', 'public.' + table)), code('42501'));
    }
  }
  await role(a, 'anon');
  for (const table of tables) await assert.rejects(a.query('select * from public.' + table), code('42501'));
  await assert.rejects(stop(a), code('42501'));

  for (const token of [
    {}, 'malformed', claims(owner, oauthSession, {client_id: app}), claims(owner, oauthSession),
    claims(owner, session, {client_id: null}), claims(owner, session, {is_anonymous: true}),
    claims(owner, session, {iss: 'https://untrusted.invalid/auth/v1'}),
    claims(owner, session, {aud: ['authenticated']}), claims(owner, undefined),
    claims(owner, randomUUID()), claims(owner, expiredSession), claims(owner, otherSession),
    claims('invalid-subject', session), claims(owner, 'invalid-session'),
  ]) {
    await role(a, 'authenticated', token);
    for (const table of tables) {
      assert.equal((await a.query('select * from public.' + table)).rowCount, 0);
    }
    await assert.rejects(stop(a), code('42501'));
  }
  await role(a, 'authenticated', claims(owner, session, {user_metadata: {client_id: app}}));
  assert.equal(await value(a, 'select count(*)::int as value from public.life_policy'), 1);

  const state = async subject => (await setup.query(`
    select
      (select to_jsonb(p) from public.life_policy p where p.user_id=$1) as policy,
      (select jsonb_agg(to_jsonb(g) order by g.id) from public.life_grants g where g.user_id=$1) as grants,
      (select jsonb_agg(to_jsonb(r) order by r.id) from public.life_access_requests r where r.user_id=$1) as requests,
      (select jsonb_agg(to_jsonb(u) order by u.request_key) from public.life_grant_uses u where u.user_id=$1) as audit
  `, [subject])).rows[0];
  const otherBefore = await state(other);
  const before = await state(owner);
  await a.query('begin');
  assert.equal((await stop(a)).generation, 1);
  await assert.rejects(a.query('select 1/0'), code('22012'));
  await a.query('rollback');
  assert.deepEqual(await state(owner), before);

  async function waitForLock(db) {
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline) {
      if (await value(setup, "select wait_event_type='Lock' as value from pg_stat_activity where pid=$1", [db.processID])) return;
      await wait(15);
    }
    assert.fail('Expected the competing connection to wait on the owner policy');
  }

  // Serving holds the shared policy lock until the transaction completes.
  await gateway.query('begin');
  assert.equal(await allows(gateway, owner, client, grant), true);
  const blockedStop = stop(a);
  const observedStop = blockedStop.then(result => ({result}), error => ({error}));
  await waitForLock(a);
  await gateway.query('commit');
  const stopped = await observedStop;
  assert.ifError(stopped.error);
  assert.equal(stopped.result.generation, 1);
  assert.deepEqual(await stop(a), stopped.result);
  assert.equal(await allows(gateway, owner, client, grant), false);
  assert.equal(await allows(gateway, other, otherClient, otherGrant), true);
  const after = await state(owner);
  assert.equal(after.policy.enabled, false);
  assert.equal(after.grants.find(row => row.id === grant).revoked_at, stopped.result.stopped_at);
  assert.equal(after.requests.find(row => row.id === toCancel).decision, 'cancelled');
  assert.deepEqual(after.audit, before.audit);
  assert.deepEqual(await state(other), otherBefore);

  // In a separate synthetic policy generation, Stop wins an issuance race.
  await setup.query('update public.life_policy set enabled=true where user_id=$1', [owner]);
  const competing = await request(owner, client, 'life.browser', 900, 1);
  const concurrentRead = await request(owner, client, 'life.browser', 900, 1);
  const concurrentGrant = await decide(a, concurrentRead);
  await role(b, 'authenticated', claims(owner, session));
  await a.query('begin');
  const won = await stop(a);
  const blockedIssue = decide(b, competing);
  const observedIssue = blockedIssue.then(result => ({result}), error => ({error}));
  const blockedRead = allows(gateway, owner, client, concurrentGrant);
  const observedRead = blockedRead.then(result => ({result}), error => ({error}));
  await waitForLock(b);
  await waitForLock(gateway);
  await a.query('commit');
  assert.equal(won.generation, 2);
  assert.equal((await observedIssue).error?.code, '42501');
  assert.deepEqual(await observedRead, {result: false});
  assert.equal((await state(owner)).requests.find(row => row.id === competing).decision, 'cancelled');

  await role(a, 'authenticated', claims(fresh, freshSession));
  const freshReceipt = await stop(a);
  assert.equal(freshReceipt.generation, 1);
  assert.deepEqual(await stop(a), freshReceipt);
  await setup.query('delete from auth.sessions where user_id=$1', [owner]);
  await setup.query('delete from auth.users where id=$1', [owner]);
  assert.deepEqual(await state(owner), {policy: null, grants: null, requests: null, audit: null});
  assert.deepEqual(await state(other), otherBefore);
  console.log('PASS N309 Life access: role and owner isolation, exact grants, audit, Stop replay and rollback, and real concurrent serving/issuance');
} finally {
  for (const db of [a, b, gateway, setup]) await db?.end().catch(() => undefined);
  await admin.query('drop database if exists ' + database + ' with (force)');
  await admin.end();
}
