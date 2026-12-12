import assert from 'node:assert/strict';
import {tsImport} from 'tsx/esm/api';
import { openReaderDb } from './fixtures/reader.mjs';

const {createNoticeAdapters} = await tsImport('../../../supabase/functions/push/tick.ts', import.meta.url);
const f = await openReaderDb(process.env.NOTIF_TEST_DATABASE_URL);
const ownerId = i => '40000000-0000-4000-8000-' + String(i).padStart(12, '0');
try {
  for (let i = 1; i <= 203; i++) {
    const owner = ownerId(i);
    await f.q('insert into auth.users(id) values ($1)', [owner]);
    await f.q('insert into public.settings(user_id,connector_secret,notify) values ($1,$2,$3)', [
      owner, String(i).padStart(48, '0'), {enabled: i !== 202},
    ]);
    if (i !== 203) {
      await f.q('insert into public.device_push_tokens(user_id,device_key,token) values ($1,$2,$3)', [
        owner, 'local-phone', 'local-device-token-' + String(i).padStart(12, '0'),
      ]);
    }
  }
  const service = fn => f.as(null, fn, 'service_role');
  const adapter = createNoticeAdapters({
    owners: limit => service(async () => (await f.q('select public.notify_enabled_owners($1) as owner', [limit])).map(row => row.owner)),
    markStarted: owner => service(() => f.q('select public.notify_mark_owner_started($1)', [owner])),
    facts: async () => ({tz:'UTC'}), prefs: async () => ({}),
  }, {});
  const visited = new Set();
  const signal = new AbortController().signal;
  for (let tick = 0; tick < 3; tick++) {
    const page = await adapter.listEnabledOwners(signal);
    assert.equal(page.length, 200, 'per-tick owner budget still applies');
    assert.equal(new Set(page).size, page.length);
    assert.ok(!page.includes(ownerId(202)), 'disabled owner');
    assert.ok(!page.includes(ownerId(203)), 'owner has no delivery target');
    // Simulate a deadline after 75 starts. Owners merely returned by the
    // enumerator must still have their turn on a later tick.
    for (const owner of page.slice(0, 75)) {
      await adapter.load(owner, Date.UTC(2026, 11, 10, 12, tick * 5), signal);
      visited.add(owner);
    }
  }
  assert.equal(visited.size, 201, 'all eligible owners start within three bounded ticks');
  console.log('PASS all 201 eligible owners started across three interrupted ticks; disabled and no-device controls excluded');

  // A page selected before account deletion may reach load after cleanup. The
  // rotation table must obey the same guard as every owner-keyed public table.
  const deleting = ownerId(1), active = ownerId(2);
  assert.equal(await f.value('select count(*)::int as value from public.notify_owner_tick_starts where user_id=$1', [deleting]), 1);
  await service(() => f.q('select public.lemma_begin_account_delete($1)', [deleting]));
  await assert.rejects(service(() => f.q('select public.notify_mark_owner_started($1)', [deleting])),
    error => error.code === '42501', 'a selected owner cannot update its start after deletion begins');
  await assert.rejects(service(() => f.q('update public.notify_owner_tick_starts set started_at=clock_timestamp() where user_id=$1', [deleting])),
    error => error.code === '42501', 'a direct service-role update cannot bypass the deletion guard');
  const purged = await service(() => f.value('select public.lemma_purge_account_rows($1) as value', [deleting]));
  assert.equal(purged.status, 'purged');
  assert.equal(await f.value('select count(*)::int as value from auth.users where id=$1', [deleting]), 1,
    'the race occurs while the Auth row still exists');
  await assert.rejects(service(() => f.q('select public.notify_mark_owner_started($1)', [deleting])),
    error => error.code === '42501', 'a delayed worker cannot recreate the purged start');
  assert.equal(await f.value('select count(*)::int as value from public.notify_owner_tick_starts where user_id=$1', [deleting]), 0);
  await service(() => f.q('select public.notify_mark_owner_started($1)', [active]));
  assert.equal(await f.value('select count(*)::int as value from public.notify_owner_tick_starts where user_id=$1', [active]), 1,
    'an unmarked owner still advances');
  console.log('PASS rotation writes respect account deletion before and after the owner purge');
} finally { await f.db.close(); }
