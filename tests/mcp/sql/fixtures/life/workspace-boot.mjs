import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

export async function verifyLifeWorkspaceBoot(db, owner, other, authenticate) {
  await db.exec('reset role');
  await db.exec(await readFile(new URL('../../../../../supabase/migrations/20261218023600_life_workspace_boot.sql', import.meta.url), 'utf8'));
  const boot = async (key = 'life-boot-fixture') => (await db.query(
    "select public.life_workspace_boot($1,'Web browser','web',true,true) as data", [key])).rows[0].data;
  await authenticate();
  const setup = async zone => (await db.query('select to_jsonb(public.life_workspace_setup($1)) as data', [zone])).rows[0].data;
  const preferences = await setup('Asia/Kolkata');
  assert.equal(preferences.user_id, owner);
  assert.equal(preferences.time_zone, 'Asia/Kolkata');
  assert.deepEqual(await setup('Asia/Kolkata'), preferences, 'same-zone setup is idempotent');
  assert.equal((await db.query('select count(*)::int as n from public.styles where user_id=$1', [owner])).rows[0].n, 6);
  await setup('UTC');
  await assert.rejects(setup('Fixture/Unknown'), /Unknown time zone/);
  const first = await boot();
  assert.ok(first.home.life && first.home.money && first.home.todayWorkspace);
  assert.equal(first.settings.user_id, owner);
  assert.equal(first.settings.time_zone, first.home.todayWorkspace.zone);
  assert.deepEqual(first.commands, []);
  assert.equal(Number.isSafeInteger(first.checkpoint), true);
  const device = first.device.id;

  await db.exec('reset role');
  const secondDevice = 'aaaabbbb-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const otherDevice = 'bbbbcccc-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  await db.query(`insert into public.app_devices(id,user_id,device_key,label,platform)
    values ($1,$3,'life-boot-second','Second','web'),($2,$4,'life-boot-other','Other','web')`,
  [secondDevice, otherDevice, owner, other]);
  const command = async (user, target, status, expired = false) => (await db.query(
    `insert into public.device_commands(user_id,device_id,kind,payload,status,expires_at)
     values ($1,$2,'open','{"screen":"calendar"}',$3,now()+$4::interval) returning id`,
    [user, target, status, expired ? '-1 minute' : '10 minutes'])).rows[0].id;
  const pending = await command(owner, device, 'pending');
  const delivered = await command(owner, device, 'delivered');
  const expired = await command(owner, device, 'pending', true);
  await command(owner, secondDevice, 'pending');
  await command(other, otherDevice, 'pending');
  await authenticate();
  const recovered = await boot();
  assert.equal(recovered.device.id, device, 're-registering the same key is idempotent');
  assert.deepEqual(new Set(recovered.commands.map(row => row.id)), new Set([pending, delivered]));
  assert.equal((await db.query('select status from public.device_commands where id=$1', [expired])).rows[0].status, 'expired');
  assert.equal((await db.query('select count(*)::int as n from public.app_devices where device_key=$1', ['life-boot-fixture'])).rows[0].n, 1);

  await db.exec('reset role');
  const checkpoint = Number((await db.query('select coalesce(max(cursor),0) as cursor from public.owner_changes where user_id=$1', [owner])).rows[0].cursor);
  await db.query(`insert into public.owner_change_retention(user_id,pruned_through_cursor) values ($1,$2)
    on conflict (user_id) do update set pruned_through_cursor=excluded.pruned_through_cursor`, [owner, checkpoint]);
  await db.query('delete from public.owner_changes where user_id=$1', [owner]);
  const otherCursor = Number((await db.query(`insert into public.owner_changes(user_id,resource,record_id,version,op,tombstone)
    values ($1::uuid,'settings',$1::uuid::text,1,'update',false) returning cursor`, [other])).rows[0].cursor);
  await authenticate();
  const pruned = await boot();
  assert.equal(pruned.checkpoint, checkpoint, 'pruning does not rewind the owner checkpoint');
  assert.notEqual(pruned.checkpoint, otherCursor, 'another owner cannot advance the checkpoint');
  await db.exec('reset role');
  await db.query("update public.projects set title='Updated Logic',version=version+1 where user_id=$1 and slug='logic'", [owner]);
  await authenticate();
  const delta = (await db.query('select public.changes_since($1,50) as data', [pruned.checkpoint])).rows[0].data;
  assert.ok(delta.changes.some(change => change.resource === 'projects'));
  assert.ok(delta.nextCursor > pruned.checkpoint, 'later committed changes remain visible');

  await authenticate(true);
  await assert.rejects(setup('Asia/Kolkata'), /First-party Life owner required/);
  await assert.rejects(boot('life-boot-forbidden'), /First-party Life owner required/);
  await db.exec('reset role');
  assert.equal((await db.query("select count(*)::int as n from public.app_devices where device_key='life-boot-forbidden'")).rows[0].n, 0);
  await authenticate();
  assert.equal((await db.query('select time_zone from public.settings where user_id=$1', [owner])).rows[0].time_zone, 'UTC');
  console.log('PASS Life cold boot: atomic time-zone setup, compatible Home/Settings, idempotent devices, recoverable commands, expiry, owner checkpoint and OAuth rejection before writes.');
}
