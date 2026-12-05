import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { authJwt } from './fixtures/auth-jwt.mjs';

const { PGlite } = await import(process.env.PGLITE_MODULE || '@electric-sql/pglite');
const db = new PGlite();
const query = async (sql, params = []) => (await db.query(sql, params)).rows;
const owner = randomUUID();
const other = randomUUID();
const browser = { role: 'authenticated', sub: owner };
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
    create role service_role bypassrls;
    create schema auth;
    create schema extensions;
    create table auth.users(id uuid primary key);
    ${authJwt}
    create function auth.uid() returns uuid language sql stable as $$ select (auth.jwt() ->> 'sub')::uuid $$;
    create function extensions.gen_random_bytes(n int) returns bytea language sql
      as $$ select decode(repeat('00', n), 'hex') $$;
    grant usage on schema auth to anon, authenticated, service_role;
    create publication supabase_realtime;
  `);

  const dir = new URL('../../../supabase/migrations/', import.meta.url);
  const migrations = (await readdir(dir)).filter(name => name.endsWith('.sql') && !name.includes('_storage')).sort();
  for (const migration of migrations) {
    try {
      await db.exec(await readFile(new URL(migration, dir), 'utf8'));
    } catch (error) {
      throw new Error(`Applying ${migration}: ${error.message}`, { cause: error });
    }
  }

  await query('insert into auth.users(id) values ($1), ($2)', [owner, other]);
  await query(`
    with devices as (
      insert into public.app_devices(user_id, device_key, label, platform)
      values ($1, 'owner-device', 'Owner device', 'web'), ($2, 'other-device', 'Other device', 'web')
      returning user_id, id
    )
    insert into public.device_commands(user_id, device_id, kind, payload, expires_at)
    select user_id, id, 'open', '{"screen":"review"}', now() + interval '5 minutes' from devices
  `, [owner, other]);

  const published = await query(`
    select format('%I.%I', schemaname, tablename) as relation
    from pg_catalog.pg_publication_tables where pubname = 'supabase_realtime'
    order by schemaname, tablename
  `);
  assert(published.some(({ relation }) => relation === 'public.device_commands'), 'Device commands must be published');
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
  console.log(`PASS OS-L15c Realtime SELECT policy on all ${published.length} published table(s)`);
} finally {
  await db.close();
}
