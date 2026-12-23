import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { tsImport } from 'tsx/esm/api';
import { openReaderDb } from './fixtures/reader.mjs';

const { readerImport } = await tsImport('../../../supabase/functions/reader-import/handler.ts', import.meta.url);
const { reserveImport } = await tsImport('../../../supabase/functions/reader-import/rate.ts', import.meta.url);
const { markdownSections } = await tsImport('../../../supabase/functions/reader-import/markdown.ts', import.meta.url);

const db = await openReaderDb(process.env.NOTIF_TEST_DATABASE_URL);
try {
  const {owner, project} = await db.student('quota-replay');
  await db.q("update public.settings set flags='{\"researchRuns\":true}' where user_id=$1", [owner]);
  // Model nineteen earlier arXiv imports sharing the same rolling quota.
  await db.q(`insert into public.command_receipts(user_id,operation_id,resource,result)
    select $1,gen_random_uuid(),'reader_import_quota',jsonb_build_object('slot',i) from generate_series(0,18) i`, [owner]);

  const slotStore = query => ({
    async usedSlots(id, since) {
      const rows = await query("select result->>'slot' as slot from public.command_receipts where user_id=$1 and resource='reader_import_quota' and created_at>$2", [id, since]);
      return new Set(rows.map(row => Number(row.slot)));
    },
    async latest(id, slot) {
      const [row] = await query("select operation_id,created_at from public.command_receipts where user_id=$1 and resource='reader_import_quota' and result->>'slot'=$2 order by created_at desc limit 1", [id, String(slot)]);
      return row && {operationId: row.operation_id, createdAt: new Date(row.created_at).toISOString()};
    },
    async insert(id, slot, operation) {
      const rows = await query("insert into public.command_receipts(user_id,operation_id,resource,result) values ($1,$2,'reader_import_quota',jsonb_build_object('slot',$3::integer)) on conflict do nothing returning 1", [id, operation, slot]);
      return rows.length === 1;
    },
  });
  const b64 = object => Buffer.from(JSON.stringify(object)).toString('base64url');
  const other = await db.student('other-reader');
  const tokenFor = id => b64({alg:'HS256'}) + '.' + b64({sub:id,role:'authenticated'}) + '.local';
  const token = tokenFor(owner);
  const sessions = new Map([[token, owner], [tokenFor(other.owner), other.owner]]);
  // Both RPC generations can coexist while Edge and migrations roll out.
  const upgraded = await db.value("select to_regprocedure('public.life_research_import_markdown_with_quota(uuid,uuid,text,text,jsonb,uuid)') is not null as value");
  const sql = upgraded
    ? 'select public.life_research_import_markdown_with_quota($1,$2,$3,$4,$5,$6) as value'
    : 'select public.life_research_import_markdown($1,$2,$3,$4,$5,$6) as value';
  const serve = readerImport({
    verifyUser: async received => sessions.has(received) ? {id:sessions.get(received)} : null,
    pathExists: (_token, user, path) => db.value(
      'select exists(select from public.projects where user_id=$1 and id=$2) as value', [user, path]),
    markdownEnabled: async () => true,
    reserve: id => reserveImport(slotStore(db.q), id),
    async saveMarkdown(_token, user, path, document) {
      const receipt = await db.as(null, () => db.value(
        sql,
        [user, path, document.title, document.markdown, JSON.stringify(document.sections), document.operationId],
      ), 'service_role');
      return receipt.status === 'quota_exceeded' ? null : receipt.source_id;
    },
    save: () => {throw Error('Unexpected arXiv write');},
  });
  const operation = randomUUID();
  const post = (operationId, changes = {}, bearer = token) => serve(new Request('http://127.0.0.1/reader-import', {
    method: 'POST', headers: {Authorization: 'Bearer ' + bearer},
    body: JSON.stringify({title: 'Algebra', markdown: '# Rings\nFixture.', pathId: project, operationId, ...changes}),
  }));
  const first = await post(operation);
  assert.equal(first.status, 201);
  const saved = await first.json();
  assert.ok(saved.sourceId);
  const replay = await post(operation);
  assert.equal(replay.status, 201, 'the final available slot must permit recovery of its completed receipt');
  assert.deepEqual(await replay.json(), saved);
  assert.equal((await post(randomUUID())).status, 429, 'the twenty-first new document is still limited');
  assert.equal(await db.value("select count(*)::int as value from public.command_receipts where user_id=$1 and resource='reader_import_quota'", [owner]), 20);
  assert.equal(await db.value("select count(*)::int as value from public.sources where user_id=$1 and title='Algebra'", [owner]), 1);
  // Compare the separate arXiv worker's next UUID for slot 19 with the SQL writer's.
  let predicted;
  await reserveImport({
    usedSlots: async () => new Set(Array.from({length:19}, (_, i) => i)),
    latest: async () => null,
    insert: async (_owner, _slot, id) => {predicted = id; return true;},
  }, owner);
  assert.equal(await db.value("select operation_id as value from public.command_receipts where user_id=$1 and resource='reader_import_quota' and result->>'slot'='19'", [owner]), predicted);

  // Leave a slot available: rejection must come from the receipt/path check.
  await db.q("update public.command_receipts set created_at=now()-interval '2 hours' where user_id=$1 and resource='reader_import_quota' and result->>'slot'='0'", [owner]);
  const changed = await post(operation, {markdown: '# Different\nChanged input.'});
  assert(changed.status >= 400 && changed.status !== 429, 'reusing the operation for changed input must be rejected');
  assert.equal((await changed.json()).sourceId, undefined);
  const crossed = await post(operation, {}, tokenFor(other.owner));
  assert.equal(crossed.status, 404, 'another signed-in owner cannot use the original Path and receipt');
  assert.equal((await crossed.json()).sourceId, undefined);
  assert.deepEqual(await (await post(operation)).json(), saved, 'the exact owner request still recovers the original receipt');
  assert.equal(await db.value("select count(*)::int as value from public.command_receipts where user_id=any($1) and resource='reader_import_quota'", [[owner, other.owner]]), 20);
  assert.equal(await db.value("select count(*)::int as value from public.sources where user_id=$1 and title='Algebra'", [owner]), 1);
  console.log('PASS final-slot replay, unchanged receipt, distinct operation rejected, twenty physical slots, one source');

  if (db.db.native) {
    // The first Markdown writer holds the final slot open. Verify the second
    // backend actually waits before committing, so these cannot run serially.
    for (const contender of ['exact', 'distinct', 'arxiv']) {
      const race = await db.student('quota-race-' + contender);
      await db.q("update public.settings set flags='{\"researchRuns\":true}' where user_id=$1", [race.owner]);
      await db.q(`insert into public.command_receipts(user_id,operation_id,resource,result)
        select $1,gen_random_uuid(),'reader_import_quota',jsonb_build_object('slot',i) from generate_series(0,18) i`, [race.owner]);
      const requestId = randomUUID();
      const markdown = '# Race\nFinal slot.';
      const write = async (connection, id) => {
        const sections = await markdownSections(markdown, 'Race', id);
        return (await connection.query(sql, [race.owner, race.project, 'Race', markdown, JSON.stringify(sections), id])).rows[0].value;
      };
      const ready = Promise.withResolvers();
      const release = Promise.withResolvers();
      const pid = Promise.withResolvers();
      const first = db.db.transaction(async connection => {
        await connection.query('set local role service_role');
        const receipt = await write(connection, requestId);
        ready.resolve((await connection.query('select pg_backend_pid() as pid')).rows[0].pid);
        await release.promise;
        return receipt;
      });
      const writer = await Promise.race([ready.promise, first]);
      const second = db.db.transaction(async connection => {
        // The Markdown RPC runs as the service role. The direct slot store
        // uses the same local database role as slotStore(db.q) above. A plain
        // cluster-wide test service_role can reject that insert before it
        // reaches the final-slot conflict, unlike the deployed receipt store.
        if (contender !== 'arxiv') await connection.query('set local role service_role');
        pid.resolve((await connection.query('select pg_backend_pid() as pid')).rows[0].pid);
        if (contender === 'arxiv') {
          return reserveImport(slotStore(async (query, args) => (await connection.query(query, args)).rows), race.owner);
        }
        return write(connection, contender === 'exact' ? requestId : randomUUID());
      });
      try {
        const backend = await Promise.race([pid.promise, second]);
        let blocked = false;
        for (let attempt = 0; attempt < 250 && !blocked; attempt++) {
          blocked = await db.value('select $2::int = any(pg_blocking_pids($1)) as value', [backend, writer]);
          if (!blocked) await delay(20);
        }
        assert(blocked, contender + ' contender must wait for the first writer');
      } finally {
        release.resolve();
        await Promise.allSettled([first, second]);
      }
      const [receipt, result] = await Promise.all([first, second]);
      assert.ok(receipt.source_id);
      if (contender === 'exact') assert.deepEqual(result, receipt);
      if (contender === 'distinct') assert.deepEqual(result, {status: 'quota_exceeded'});
      if (contender === 'arxiv') assert.equal(result, false);
      assert.equal(await db.value("select count(*)::int as value from public.command_receipts where user_id=$1 and resource='reader_import_quota'", [race.owner]), 20);
      assert.equal(await db.value("select count(*)::int as value from public.sources where user_id=$1 and title='Race'", [race.owner]), 1);
    }
    console.log('PASS native PostgreSQL final-slot races for exact replay, distinct Markdown, and arXiv');
  }
} finally {
  await db.db.close();
}
