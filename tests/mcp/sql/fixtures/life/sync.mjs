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
  assert.deepEqual(await claim(), [], 'another worker cannot take the same lease');

  const received = new Date();
  const event = new Date(received.getTime() + 86_400_000).toISOString();
  const mail = {key: 'fixture-index', kind: 'seminar', title: 'Fixture seminar', at: event,
    summary: 'a'.repeat(220), mail: {sender: 'Example Office', received: received.toISOString(), important: true}};
  assert.equal(await finish(gmail, {status: 'ready', items: [mail], refresh: 'fixture-rotated'}), true);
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
  await assert.rejects(db.query('select * from vault.decrypted_secrets'), /permission denied/i);
  await assert.rejects(db.query('select * from lemma_life.sync_oauth'), /permission denied/i);
  await assert.rejects(db.query('update lemma_life.sync_mail_metadata set important = false'), /permission denied/i);
  await authenticate(true);
  assert.equal(await one('select public.life_sync_owner() as value'), null);
  assert.deepEqual(await one('select public.life_sync_status() as value'), []);
  assert.deepEqual((await db.query('select * from public.life_mail_index_v')).rows, []);

  await service();
  assert.equal((await control('gmail', 'disconnect')).revoke, 'fixture-rotated');
  await control('gmail', 'start', start);
  await stage();
  await consume();
  await control('gmail', 'disconnect');
  assert.equal((await control('gmail', 'complete', {stateHash: start.stateHash, refresh: 'fixture-late'})).applied, false);
  await control('arxiv', 'connect', {queries: ['cat:math.AT']});
  await control('arxiv', 'connect', {queries: ['cat:math.GN']}, other);
  const first = (await claim()).find(row => row.provider === 'arxiv');
  assert.ok(first);
  assert.deepEqual(await claim(), [], 'only one arXiv source may lease the worker at once');
  assert.equal(await finish(first, {status: 'ready', items: [{key: 'paper', kind: 'web', title: 'Fixture paper',
    summary: 'Abstract', url: 'https://arxiv.org/abs/2612.01234v1'}]}), true);
  const second = (await claim()).find(row => row.provider === 'arxiv');
  assert.ok(second);
  assert.notEqual(first.owner, second.owner);
  await control('arxiv', 'disconnect', {}, second.owner);
  assert.equal(await finish(second, {status: 'ready', items: []}), false);

  const {rows} = await db.query('select public.life_sync_reserve_youtube() as reserved from generate_series(1,101)');
  assert.equal(rows.filter(row => row.reserved).length, 100);
  assert.equal(rows.at(-1).reserved, false);
  console.log('PASS Life sync OAuth, Vault rotation, stale leases, owner views and project-wide quota.');
}
