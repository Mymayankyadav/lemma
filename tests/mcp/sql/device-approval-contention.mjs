import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

async function exercisePreparedDelete() {
 const { PGlite } = await import(process.env.PGLITE_MODULE || '@electric-sql/pglite');
 const db = new PGlite({
  startParams: [...PGlite.defaultStartParams, '-c', 'max_prepared_transactions=1'],
 });
 const query = async (sql, params = []) => (await db.query(sql, params)).rows;
 const owner = '11111111-1111-1111-1111-111111111111';
 const deviceKey = 'phone-key-0001';
 const publicKey = hex => 'p256v1:' + Buffer.from(hex, 'hex').toString('base64url');
 const firstKey = publicKey('036b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296');
 const secondKey = publicKey('027cf27b188d034f7e8a52380304b51ac3c08969e277f21b35a60b48fc47669978');
 try {
  await db.exec(`
   create role anon;
   create role authenticated;
   create role service_role;
   create schema auth;
   create table auth.users(id uuid primary key);
   create function auth.uid() returns uuid language sql
    as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
   grant usage on schema auth to authenticated;
  `);
  const migrations = new URL('../../../supabase/migrations/', import.meta.url);
  for (const file of [
   '20261106200000_lemma_command_registries.sql',
   '20261207062300_account_delete_guard.sql',
   '20261213130000_n160_device_commands.sql',
   '20261218030100_os_l40_app_device_approval_keys.sql',
  ]) {
   await db.exec(await readFile(new URL(file, migrations), 'utf8'));
  }
  await query('insert into auth.users(id) values($1)', [owner]);
  await query("select set_config('test.uid', $1, false)", [owner]);
  await db.exec('set role authenticated');
  const [{ device }] = await query("select public.register_app_device($1, 'Phone', 'android') device", [deviceKey]);
  const enroll = async (key, revision) => (await query(
   'select public.register_app_device_approval($1, $2, $3, $4) receipt',
   [device.id, deviceKey, key, revision],
  ))[0].receipt;
  const first = await enroll(firstKey, 1);

  // A prepared transaction holds the row lock across PGlite queries.
  await db.exec('reset role');
  await db.exec('begin');
  const deleted = await query(
   'delete from public.app_device_approval_keys where id = $1 returning id',
   [first.enrollment_id],
  );
  assert.deepEqual(deleted, [{ id: first.enrollment_id }]);
  await db.exec("prepare transaction 'os_l40_purge'");
  try {
   await db.exec('set role authenticated');
   process.send('rotating');
   await assert.rejects(enroll(secondKey, 2), { code: '40001', message: 'retry approval enrollment' });
  } finally {
   process.send('rotation finished');
   await db.exec('reset role');
   await db.exec("rollback prepared 'os_l40_purge'");
  }

  const history = () => query(`
   select id, retired_at is null as active from public.app_device_approval_keys
   where device_id = $1 order by revision
  `, [device.id]);
  await db.exec('set role authenticated');
  assert.deepEqual(await history(), [{ id: first.enrollment_id, active: true }]);
  const second = await enroll(secondKey, 2);
  assert.equal(second.revision, 2);
  assert.deepEqual(await history(), [
   { id: first.enrollment_id, active: false },
   { id: second.enrollment_id, active: true },
  ]);
  console.log('OS-L40 contended rotation returns a retryable error and succeeds after the purge lock clears');
 } finally {
  await db.close();
 }
}

if (process.argv.includes('--prepared-delete-fixture')) {
 await exercisePreparedDelete();
} else {
 // The pinned WASM backend cannot interrupt a blocked lock wait with lock_timeout.
 const fixture = fork(fileURLToPath(import.meta.url), ['--prepared-delete-fixture']);
 let watchdog;
 fixture.on('message', message => {
  clearTimeout(watchdog);
  if (message === 'rotating') watchdog = setTimeout(() => fixture.kill('SIGKILL'), 10_000);
 });
 const [status, signal] = await once(fixture, 'exit');
 clearTimeout(watchdog);
 assert.equal(signal, null, 'OS-L40 rotation blocked on the prepared delete');
 assert.equal(status, 0, 'OS-L40 contention fixture failed');
}
