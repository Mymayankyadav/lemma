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

async function asSubscriber(claims, run) {
  await db.exec('begin');
  try {
    await db.exec(`set local role ${claims.role}`);
    await query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify(claims)]);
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

  // Life's published queue also checks the first-party Auth session.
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
  await query('insert into auth.sessions(id,user_id) values ($1,$2)', [browser.session_id, owner]);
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
  await query(`
    insert into public.life_device_commands(user_id,device_id,generation,correlation_id,protocol_version,kind,args,expires_at)
    select user_id,id,0,'realtime-check',1,'attach','{"attach_ref":"fixture-attach"}',now()+interval '2 minutes'
    from public.app_devices where user_id in ($1,$2)
  `, [owner, other]);

  const published = await query(`
    select format('%I.%I', schemaname, tablename) as relation
    from pg_catalog.pg_publication_tables where pubname = 'supabase_realtime'
    order by schemaname, tablename
  `);
  const commandTables = ['public.device_commands', 'public.life_device_commands'];
  for (const table of commandTables) {
    assert(published.some(({ relation }) => relation === table), `${table} must be published`);
  }
  for (const { relation } of published) {
    const read = () => query(`select * from ${relation}`);
    const browserRows = await asSubscriber(browser, read);
    assert(browserRows.length > 0, `Expected a visible browser row in ${relation}; seed one for each published table`);
    for (const claims of [oauth, { ...browser, client_id: null }]) {
      assert.deepEqual(await asSubscriber(claims, read), [], `OAuth-client SELECT must be refused for ${relation}`);
    }
    const serviceRows = await asSubscriber({ ...oauth, role: 'service_role' }, read);
    assert(serviceRows.length >= browserRows.length, `Service access must continue to work for ${relation}`);
    if (commandTables.includes(relation)) {
      assert.deepEqual(browserRows.map(row => row.user_id), [owner], 'Browser owner isolation must be preserved');
      assert.deepEqual(serviceRows.map(row => row.user_id).sort(), [owner, other].sort(), 'Service role sees both commands');
    }
  }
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
} finally {
  await db.close();
}
