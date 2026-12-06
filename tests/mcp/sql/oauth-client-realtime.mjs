import assert from 'node:assert/strict';
import { createECDH, randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { authJwt } from './fixtures/auth-jwt.mjs';
import { oauthProviderSchemaSql } from '../../fixtures/oauth-consent/provider-schema.mjs';

const { PGlite } = await import(process.env.PGLITE_MODULE || '@electric-sql/pglite');
const db = new PGlite();
const query = async (sql, params = []) => (await db.query(sql, params)).rows;
const owner = randomUUID();
const other = randomUUID();
const browser = {
  role: 'authenticated', aud: 'authenticated', sub: owner, session_id: randomUUID(), is_anonymous: false,
  iss: 'https://yemqnhnztlbyxmjxidis.supabase.co/auth/v1',
};
const oauth = { ...browser, client_id: randomUUID() };

async function asSubscriber(claims, run, topic = '') {
  await db.exec('begin');
  try {
    await db.exec(`set local role ${claims.role}`);
    await query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify(claims)]);
    await query("select set_config('realtime.topic', $1, true)", [topic]);
    return await run();
  } finally {
    await db.exec('rollback');
  }
}

try {
  await db.exec(`
    create role anon;
    create role authenticated;
    create role authenticator;
    create role service_role bypassrls;
    create role realtime_migrator;
    create role supabase_realtime_admin;
    create schema auth;
    create schema extensions;
    create schema realtime authorization supabase_realtime_admin;
    create table realtime.subscription (
      id bigint generated always as identity primary key,
      subscription_id uuid not null,
      entity regclass not null,
      claims jsonb not null,
      action_filter text not null,
      unique (subscription_id, entity, action_filter)
    );
    alter table realtime.subscription owner to supabase_realtime_admin;
    grant usage on schema realtime to realtime_migrator;
    grant select, delete, trigger on realtime.subscription to realtime_migrator;
    create table auth.users(id uuid primary key);
    ${authJwt}
    create function auth.uid() returns uuid language sql stable as $$ select (auth.jwt() ->> 'sub')::uuid $$;
    create function extensions.gen_random_bytes(n int) returns bytea language sql
      as $$ select decode(repeat('00', n), 'hex') $$;
    grant usage on schema auth to anon, authenticated, service_role;
    create publication supabase_realtime;
  `);
  // Supabase's OAuth server tables, which the OS-L15 consent migration reads (incident #2004).
  await db.exec(oauthProviderSchemaSql);
  await db.exec(await readFile(new URL('../../fixtures/realtime/messages.sql',import.meta.url),'utf8'));
  await db.exec('alter table realtime.messages owner to supabase_realtime_admin');

  // Life's private wake join also checks the first-party Auth session.
  await db.exec(`
    create table if not exists auth.sessions (
      id uuid primary key, user_id uuid not null references auth.users(id), oauth_client_id uuid, not_after timestamptz,
      created_at timestamptz not null default clock_timestamp()
    );
  `);
  const dir = new URL('../../../supabase/migrations/', import.meta.url);
  const migrations = (await readdir(dir)).filter(name => name.endsWith('.sql') && !name.includes('_storage')).sort();
  for (const migration of migrations) {
    const subscriptionGuard = migration.endsWith('_oauth_client_realtime_subscription.sql');
    if (subscriptionGuard) {
      // Match the hosted migration role: it can attach a trigger but does not own the Realtime schema or table.
      await db.exec('grant usage, create on schema lemma_oauth to realtime_migrator; set role realtime_migrator');
    }
    try {
      await db.exec(await readFile(new URL(migration, dir), 'utf8'));
    } catch (error) {
      throw new Error(`Applying ${migration}: ${error.message}`, { cause: error });
    } finally {
      if (subscriptionGuard) await db.exec('reset role');
    }
  }

  await query('insert into auth.users(id) values ($1), ($2)', [owner, other]);
  const otherSession = randomUUID();
  const oauthSession = randomUUID();
  await query('insert into auth.sessions(id,user_id) values ($1,$2),($3,$4)', [browser.session_id, owner, otherSession, other]);
  await query('insert into auth.sessions(id,user_id,oauth_client_id) values ($1,$2,$3)', [oauthSession, owner, oauth.client_id]);
  await query(`
    with devices as (
      insert into public.app_devices(user_id, device_key, label, platform)
      values ($1, 'owner-device', 'Owner device', 'android'), ($2, 'other-device', 'Other device', 'android')
      returning user_id, id
    )
    insert into public.device_commands(user_id, device_id, kind, payload, expires_at)
    select user_id, id, 'open', '{"screen":"review"}', now() + interval '5 minutes' from devices
  `, [owner, other]);
  await query('insert into public.life_policy(user_id,enabled) values ($1,true), ($2,true)', [owner, other]);
  const phoneKey = createECDH('prime256v1').generateKeys('hex','compressed');
  await query(`
    insert into public.life_device_keys(user_id,app_device_id,label,purpose,public_key,key_id)
    select user_id,id,label,'device',decode($3,'hex'),lemma_life.compressed_p256_key_id(decode($3,'hex'))
    from public.app_devices where user_id in ($1,$2)
  `, [owner, other, phoneKey]);
  const lifeCommands = await query(`
    insert into public.life_device_commands(user_id,device_id,generation,correlation_id,protocol_version,kind,args,expires_at)
    select user_id,id,0,'realtime-check',1,'attach','{"attach_ref":"fixture-attach"}',now()+interval '2 minutes'
    from public.app_devices where user_id in ($1,$2)
    returning user_id,id,device_id,device_key_id,version
  `, [owner, other]);

  const published = await query(`
    select format('%I.%I', schemaname, tablename) as relation
    from pg_catalog.pg_publication_tables where pubname = 'supabase_realtime'
    order by schemaname, tablename
  `);
  assert(published.some(({ relation }) => relation === 'public.device_commands'), 'The original device queue remains published');
  assert(!published.some(({ relation }) => relation === 'public.life_device_commands'), 'Life command cleanup is outside Postgres Changes');
  for (const { relation } of published) {
    const read = () => query(`select * from ${relation}`);
    const browserRows = await asSubscriber(browser, read);
    assert(browserRows.length > 0, `Expected a visible browser row in ${relation}; seed one for each published table`);
    for (const claims of [oauth, { ...browser, client_id: null }]) {
      assert.deepEqual(await asSubscriber(claims, read), [], `OAuth-client SELECT must be refused for ${relation}`);
    }
    const serviceRows = await asSubscriber({ ...oauth, role: 'service_role' }, read);
    assert(serviceRows.length >= browserRows.length, `Service access must continue to work for ${relation}`);
    if (relation === 'public.device_commands') {
      assert.deepEqual(browserRows.map(row => row.user_id), [owner], 'Browser owner isolation must be preserved');
      assert.deepEqual(serviceRows.map(row => row.user_id).sort(), [owner, other].sort(), 'Service role sees both commands');
    }
  }

  const readWake = () => query("select topic,event,payload,private from realtime.messages where extension = 'broadcast' order by topic");
  const topicFor = row => `life-command:${row.user_id}:${row.device_key_id}`;
  const notices = new Map((await readWake()).map(wake => [wake.topic,wake]));
  assert.equal(notices.size,2,'Both queued Life commands send a wake');
  for (const row of lifeCommands) {
    assert.deepEqual(notices.get(topicFor(row)), {
      topic:topicFor(row),event:'command_pending',payload:{id:row.id,version:Number(row.version)},private:true,
    });
  }
  const ownerCommand = lifeCommands.find(row => row.user_id === owner);
  const otherCommand = lifeCommands.find(row => row.user_id === other);
  const ownerTopic = topicFor(ownerCommand);
  const otherTopic = topicFor(otherCommand);
  const otherBrowser = {...browser,sub:other,session_id:otherSession};
  assert.deepEqual(await asSubscriber(browser,readWake,ownerTopic),[notices.get(ownerTopic)]);
  assert.deepEqual(await asSubscriber(otherBrowser,readWake,otherTopic),[notices.get(otherTopic)]);
  assert.deepEqual(await asSubscriber(browser,readWake,otherTopic),[]);

  // Broad policies for unrelated channels must not authorize Life probes or writes.
  await db.exec(`
    create policy fixture_broad_receive on realtime.messages for select to anon,authenticated using (true);
    create policy fixture_broad_send on realtime.messages for insert to anon,authenticated with check (true);
    insert into realtime.messages(topic,extension,event) values ('unrelated','broadcast','scope-test');
  `);
  const readLife = () => query("select topic from realtime.messages where topic like 'life-command:%' and extension = 'broadcast'");
  const oauthWithoutClaim = {...browser,session_id:oauthSession};
  for (const blocked of [otherBrowser,oauth,oauthWithoutClaim,{...browser,client_id:null},
    {...browser,session_id:otherSession},{...browser,is_anonymous:true},{role:'anon'}]) {
    assert.deepEqual(await asSubscriber(blocked,readLife,ownerTopic),[],'The broad policy cannot authorize a Life wake');
  }
  assert.deepEqual(await asSubscriber(browser,readLife,'unrelated'),[],'An unrelated join cannot read Life wake rows');
  assert.deepEqual(await asSubscriber(browser,() => query("select topic from realtime.messages where topic = 'unrelated'"),'unrelated'),
    [{topic:'unrelated'}],'The Life guard leaves unrelated Broadcast topics available');
  await assert.rejects(asSubscriber(browser,() => query(`insert into realtime.messages(topic,extension,event)
    values ($1,'broadcast','command_pending')`,[ownerTopic]),ownerTopic), {code:'42501'});

  await asSubscriber(browser,async () => {
    await query('select public.life_revoke_device_keys($1)',[ownerCommand.device_id]);
    assert.deepEqual(await readLife(),[],'A revoked key topic cannot authorize a new join');
  },ownerTopic);
  await query(`update public.life_device_commands set issued_at = now()-interval '2 minutes',expires_at = now()-interval '1 minute'
    where (user_id,id) = ($1,$2)`,[other,otherCommand.id]);
  await query('select lemma_life.purge_device_commands()');
  assert.deepEqual(await query('select id from public.life_device_commands where (user_id,id) = ($1,$2)',[other,otherCommand.id]),[]);
  assert.deepEqual((await readWake()).filter(wake => notices.has(wake.topic)), [...notices.values()], 'Expiry cleanup emits no wake');
  // Realtime registers verified claims with an upsert. Its decoder only fans out to persisted subscriptions.
  await db.exec('set role supabase_realtime_admin');
  const subscribe = (id, claims, action = '*') => query(`
    insert into realtime.subscription (subscription_id, entity, claims, action_filter)
    values ($1, 'public.device_commands'::regclass, $2::jsonb, $3)
    on conflict (subscription_id, entity, action_filter) do update set claims = excluded.claims
  `, [id, JSON.stringify(claims), action]);
  const subscriptions = async () => new Map((await query('select subscription_id, claims from realtime.subscription'))
    .map(row => [row.subscription_id, row.claims]));
  const browserId = randomUUID();
  const serviceId = randomUUID();
  const refreshId = randomUUID();
  const service = { role: 'service_role' };
  await subscribe(browserId, browser);
  await subscribe(serviceId, service);
  await subscribe(refreshId, browser);
  assert.deepEqual(await subscriptions(), new Map([[browserId, browser], [serviceId, service], [refreshId, browser]]));

  for (const action of ['*', 'INSERT', 'UPDATE', 'DELETE']) {
    await subscribe(randomUUID(), oauth, action);
    await subscribe(randomUUID(), { ...browser, client_id: null }, action);
  }
  await subscribe(refreshId, oauth);
  const refreshedBrowser = { ...browser, exp: 2_000_000_000 };
  await subscribe(browserId, refreshedBrowser);
  assert.deepEqual(await subscriptions(), new Map([[browserId, refreshedBrowser], [serviceId, service]]),
    'Only browser and service subscriptions may reach the Realtime decoder, including after token refresh');

  console.log(`PASS OS-L15c Realtime SELECT policy on all ${published.length} published table(s) and subscription checks for every event`);
  console.log('PASS OS-L18 private Life command wake, recipient policy and deletion boundary');
} finally {
  await db.close();
}
