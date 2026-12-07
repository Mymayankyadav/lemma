import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

export async function verifyLifeSync(db, owner, other, authenticate) {
  const sql = (await readFile(new URL('./sync.sql', import.meta.url), 'utf8'));
  await db.exec('reset role');
  await db.exec(sql);
  await db.exec(await readFile(new URL('../../../../../supabase/migrations/20261218023500_life_sync.sql', import.meta.url), 'utf8'));
  const one = async (text, params = []) => (await db.query(text, params)).rows[0].value;
  const service = () => db.exec('reset role; set role service_role');
  const control = (provider, action, payload = {}, person = owner) =>
    one('select public.life_sync_control($1,$2,$3,$4) as value', [person, provider, action, JSON.stringify(payload)]);
  const claim = async () => (await db.query('select public.life_sync_claim() as value')).rows.map(row => row.value);
  const finish = (job, result) => one('select public.life_sync_finish($1,$2,$3,$4) as value',
    [job.owner, job.provider, job.job, JSON.stringify(result)]);
  const active = job => one('select public.life_sync_job_active($1,$2,$3) as value', [job.owner, job.provider, job.job]);
  const start = {stateHash: 'a'.repeat(64), verifier: 'b'.repeat(43), proofHash: 'd'.repeat(64), native: false};

  await service();
  await control('gmail', 'start', start);
  const stage = () => one('select public.life_sync_oauth_stage($1,$2) as value', [start.stateHash, 'fixture-code']);
  const consume = (person = owner, proofHash = start.proofHash) =>
    one('select public.life_sync_oauth_take($1,$2) as value', [person, proofHash]);
  assert.equal(await consume(), null);
  assert.deepEqual(await stage(), {native: false});
  assert.equal(await stage(), null);
  assert.equal(await consume(other), null);
  assert.equal(await consume(owner, start.stateHash), null);
  assert.equal((await control('gmail', 'complete', {stateHash: start.stateHash, refresh: 'fixture-bad'})).applied, false);
  assert.deepEqual(await consume(), {stateHash: start.stateHash, code: 'fixture-code', verifier: start.verifier});
  assert.equal(await consume(), null, 'OAuth state is single-use');
  assert.equal((await control('gmail', 'complete', {stateHash: start.stateHash, refresh: 'fixture-refresh'})).applied, true);
  const gmail = (await claim()).find(row => row.provider === 'gmail');
  assert.equal(gmail.refresh, 'fixture-refresh');
  assert.equal(await active(gmail), true);
  assert.equal(await active({...gmail, owner: other}), false);
  assert.equal(await active({...gmail, provider: 'github'}), false);
  assert.equal(await active({...gmail, job: crypto.randomUUID()}), false);
  await db.exec('reset role');
  await db.query("update lemma_life.sync_connections set lease_until=statement_timestamp()-interval '1 second' where claimed=$1", [gmail.job]);
  await service();
  assert.equal(await active(gmail), false, 'an expired lease cannot authorize a provider read');
  await db.exec('reset role');
  await db.query("update lemma_life.sync_connections set lease_until=statement_timestamp()+interval '5 minutes' where claimed=$1", [gmail.job]);
  await service();
  assert.deepEqual(await claim(), [], 'another worker cannot take the same lease');

  const received = new Date();
  const event = new Date(received.getTime() + 86_400_000).toISOString();
  const mail = {key: 'fixture-index', kind: 'seminar', title: 'Fixture seminar', at: event,
    summary: 'a'.repeat(220), mail: {sender: 'Example Office', received: received.toISOString(), important: true}};
  assert.equal(await finish(gmail, {status: 'ready', items: [mail], refresh: 'fixture-rotated'}), true);
  assert.equal(await active(gmail), false, 'completed jobs cannot authorize later provider reads');
  assert.equal(await finish(gmail, {status: 'ready', items: []}), false, 'the lease is retired atomically');

  await authenticate();
  assert.equal(await one('select public.life_sync_owner() as value'), owner);
  const settings = await one('select public.life_sync_status() as value');
  assert.equal(settings[0].status, 'ready');
  assert.equal(JSON.stringify(settings).includes('fixture-rotated'), false);
  const {rows: [stored]} = await db.query('select sender,snippet,activity_kind,important from public.life_mail_index_v');
  assert.deepEqual(stored, {sender: 'Example Office', snippet: 'a'.repeat(200), activity_kind: 'seminar', important: true});
  const activity = await one('select activity_id as value from public.life_mail_index_v');
  const receipt = await one(`select public.life_command(jsonb_build_object('operationId',gen_random_uuid(),
    'resource','life_activity_items','operation','delete','id',$1::uuid)) as value`, [activity]);
  assert.equal(receipt.status, 'applied');
  assert.deepEqual((await db.query('select sender,snippet,activity_id,important from public.life_mail_index_v')).rows,
    [{sender: 'Example Office', snippet: 'a'.repeat(200), activity_id: null, important: true}],
    'the index retains visible mail after its separate activity is deleted');
  await assert.rejects(db.query('select public.life_sync_claim()'), /permission denied/i);
  await assert.rejects(active(gmail), /permission denied/i);
  await assert.rejects(db.query('select * from vault.decrypted_secrets'), /permission denied/i);
  await assert.rejects(db.query('select * from lemma_life.sync_oauth'), /permission denied/i);
  await assert.rejects(db.query('update lemma_life.sync_mail_metadata set important = false'), /permission denied/i);
  await authenticate(true);
  assert.equal(await one('select public.life_sync_owner() as value'), null);
  assert.deepEqual(await one('select public.life_sync_status() as value'), []);
  assert.deepEqual((await db.query('select * from public.life_mail_index_v')).rows, []);
  await assert.rejects(active(gmail), /permission denied/i);
  await db.exec('reset role; set role anon');
  await assert.rejects(active(gmail), /permission denied/i);

  await service();
  await db.exec('reset role');
  const westDay = await one("select (((statement_timestamp()+interval '1 minute') at time zone 'Pacific/Honolulu')::date)::text as value");
  const eastYesterday = await one("select (((statement_timestamp() at time zone 'Pacific/Kiritimati')::date)-1)::text as value");
  const ingest = async item => {
    await db.exec('reset role');
    await db.query("update lemma_life.sync_connections set next_sync_at=statement_timestamp() where user_id=$1 and provider='gmail'", [owner]);
    await service();
    const job = (await claim()).find(row => row.provider === 'gmail');
    assert.ok(job);
    assert.equal(await finish(job, {status: 'ready', items: [{...item,
      mail: {received: new Date().toISOString(), important: true}}]}), true);
  };
  const setup = zone => one('select to_jsonb(public.life_workspace_setup($1)) as value', [zone]);
  const home = () => one('select public.life_workspace_home(false,false) as value');
  await authenticate();
  await setup('UTC');
  await ingest({key: 'travel-west', kind: 'seminar', title: 'Travel seminar', event: {date: westDay}});
  await authenticate();
  assert.equal((await setup('Pacific/Honolulu')).time_zone, 'Pacific/Honolulu');
  const west = await home();
  const westActivity = await one('select to_jsonb(i) as value from public.life_activity_index_v i where title=$1', ['Travel seminar']);
  const westMail = await one('select to_jsonb(i) as value from public.life_mail_index_v i where subject=$1', ['Travel seminar']);
  const westInstantDay = await one("select ((occurred_at at time zone 'Pacific/Honolulu')::date)::text as value from public.life_activity_items where title=$1", ['Travel seminar']);
  assert.notEqual(westInstantDay, westDay, 'the UTC placeholder falls on the previous Honolulu date');
  assert.ok(west.life.rows.some(row => row.title === 'Travel seminar' && row.schedule_date === westDay));
  assert.equal(westActivity.schedule_date, westDay);
  assert.equal(westMail.schedule_date, westDay);
  await setup('UTC');
  // A later confirmed time clears the civil-date metadata instead of keeping
  // a stale date attached to an exact event. Move it out of the next assertion.
  await ingest({key: 'travel-west', kind: 'seminar', title: 'Travel seminar',
    at: new Date(Date.now() + 2 * 86_400_000).toISOString()});
  await authenticate();
  assert.equal(await one("select schedule_date as value from public.life_activity_index_v where title='Travel seminar'"), null);
  await ingest({key: 'travel-east', kind: 'deadline', title: 'Travel deadline', event: {date: eastYesterday}});
  await authenticate();
  assert.equal((await setup('Pacific/Kiritimati')).time_zone, 'Pacific/Kiritimati');
  const east = await home();
  const eastActivity = await one('select to_jsonb(i) as value from public.life_activity_index_v i where title=$1', ['Travel deadline']);
  const eastInstantDay = await one("select ((occurred_at at time zone 'Pacific/Kiritimati')::date)::text as value from public.life_activity_items where title=$1", ['Travel deadline']);
  assert.notEqual(eastInstantDay, eastYesterday, 'the UTC deadline placeholder falls on the next Kiritimati date');
  assert.equal(eastActivity.schedule_date, eastYesterday);
  assert.equal(east.life.rows.some(row => row.title === 'Travel deadline'), false, 'yesterday stays outside Today after eastward travel');
  await setup('UTC');
  await service();
  console.log('PASS Gmail date-only events retain their civil dates across time-zone changes and later time confirmation.');
  await db.exec('reset role');
  await db.query("update lemma_life.sync_connections set next_sync_at=statement_timestamp() where user_id=$1 and provider='gmail'", [owner]);
  await service();
  const disconnectedJob = (await claim()).find(row => row.provider === 'gmail');
  assert.equal(await active(disconnectedJob), true);
  assert.equal((await control('gmail', 'disconnect')).revoke, 'fixture-rotated');
  assert.equal(await active(disconnectedJob), false, 'disconnect retires a currently running job before future reads');
  assert.equal(await finish(disconnectedJob, {status: 'ready', items: [mail], refresh: 'fixture-late'}), false);
  await control('gmail', 'start', start);
  await stage();
  await consume();
  await control('gmail', 'disconnect');
  assert.equal((await control('gmail', 'complete', {stateHash: start.stateHash, refresh: 'fixture-late'})).applied, false);
  await control('arxiv', 'connect', {queries: ['cat:math.AT']});
  await control('arxiv', 'connect', {queries: ['cat:math.GN']}, other);
  const first = (await claim()).find(row => row.provider === 'arxiv');
  assert.ok(first);
  assert.equal(await active(first), true);
  assert.deepEqual(await claim(), [], 'only one arXiv source may lease the worker at once');
  const sourceEnabled = async (job, enabled) => {
    await db.exec('reset role');
    await db.query(`update public.life_sources s set enabled=$3 from lemma_life.sync_connections c
      where (s.user_id,s.id)=(c.user_id,c.source_id) and (c.user_id,c.provider)=($1,$2)`, [job.owner, job.provider, enabled]);
    await service();
  };
  await sourceEnabled(first, false);
  assert.equal(await active(first), false, 'disabling the source fences an already claimed worker');
  assert.equal(await finish(first, {status: 'ready', items: []}), false, 'a final response cannot save into a disabled source');
  await sourceEnabled(first, true);
  assert.equal(await finish(first, {status: 'ready', items: [{key: 'paper', kind: 'web', title: 'Fixture paper',
    summary: 'Abstract', url: 'https://arxiv.org/abs/2612.01234v1'}]}), true);
  await sourceEnabled(first, false);
  await db.exec('reset role');
  await db.query("update lemma_life.sync_connections set next_sync_at=statement_timestamp()-interval '1 day' where user_id=$1 and provider='arxiv'", [first.owner]);
  await service();
  const second = (await claim()).find(row => row.provider === 'arxiv');
  assert.ok(second, 'the earliest disabled arXiv source must not starve another owner');
  assert.notEqual(first.owner, second.owner);
  assert.equal(await active(second), true);
  await control('arxiv', 'disconnect', {}, second.owner);
  assert.equal(await active(second), false);
  assert.equal(await finish(second, {status: 'ready', items: []}), false);

  const {rows} = await db.query('select public.life_sync_reserve_youtube() as reserved from generate_series(1,101)');
  assert.equal(rows.filter(row => row.reserved).length, 100);
  assert.equal(rows.at(-1).reserved, false);
  console.log('PASS Life sync OAuth, Vault rotation, retired/disabled/expired leases, owner views and project-wide quota.');
}
