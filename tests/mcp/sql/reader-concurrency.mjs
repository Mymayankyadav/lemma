// True simultaneous writers use the PR gate's disposable PostgreSQL service.
import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';
import {openReaderDb, planBlocks, readerCommand, readerVersion, section} from './fixtures/reader.mjs';

const url = process.env.NOTIF_TEST_DATABASE_URL;
if (!url) {
  console.log('Reader two-backend checks require the local PostgreSQL fixture. The reader PGlite suites run separately.');
} else {
  const f = await openReaderDb(url);
  try {
    const {owner,book,exam} = await f.student('algebra');
    const s = section();
    const bookCommand = (resource,operation,version,target,patch) => readerCommand(resource,operation,book,version,target,patch);
    const session = (run) => f.db.transaction(async client => {
      await client.query("select set_config('test.uid',$1,true)",[owner]);
      await client.query('set local role authenticated');
      return run(client);
    });
    const call = async (client, command) => (await client.query('select public.reader_command($1) as receipt',
      [JSON.stringify(command)])).rows[0].receipt;

    async function contend(first, second, firstTransaction = session) {
      const release = Promise.withResolvers();
      const firstReady = Promise.withResolvers();
      const secondPid = Promise.withResolvers();
      const a = firstTransaction(async client => {
        const result = await first(client);
        firstReady.resolve();
        await release.promise;
        return result;
      });
      await Promise.race([firstReady.promise,a]);
      const b = session(async client => {
        secondPid.resolve((await client.query('select pg_backend_pid() as pid')).rows[0].pid);
        return second(client);
      });
      try {
        const pid = await Promise.race([secondPid.promise,b]);
        let blocked = false;
        for (let i = 0; i < 250; i++) {
          blocked = await f.value('select cardinality(pg_blocking_pids($1)) > 0 as value',[pid]);
          if (blocked) break;
          await delay(20);
        }
        assert.ok(blocked,'the competing writer must wait for the uncommitted transaction');
      } finally {release.resolve();}
      return Promise.all([a,b]);
    }

    const replace = bookCommand('reader_sections','replace',0,{}, {sections:[s]});
    const runReplace = client => call(client,replace);
    const [first,replay] = await contend(runReplace,runReplace);
    assert.equal(first.status,'ok');
    assert.deepEqual(replay,first);
    assert.equal(await f.value('select count(*)::int as value from public.command_receipts where operation_id=$1',[replace.operationId]),1);

    const target = {section_id:s.id,layer:'original'};
    const a = bookCommand('reader_progress','set',0,target,{status:'reading',seconds_read:30});
    const b = bookCommand('reader_progress','set',0,target,{status:'done',seconds_read:60});
    const [winner,late] = await contend(client=>call(client,a),client=>call(client,b));
    assert.equal(winner.status,'ok');
    assert.deepEqual(late.conflict,{expectedVersion:0,currentVersion:readerVersion(winner)});
    assert.deepEqual(await f.q('select status,seconds_read,version from public.reader_progress where user_id=$1',[owner]),
      [{status:'reading',seconds_read:30,version:readerVersion(winner)}]);

    const plan = await f.call(owner,bookCommand('reader_plans','create',0,{}, {
      goal:'exam',ends_at:'2026-12-31T12:00:00Z',minutes:15,blocks:planBlocks(s.id),exam_id:exam,
    }));
    const id = plan.changed[0].id;
    const staleEdit = bookCommand('reader_plans','update',readerVersion(plan),{id},{minutes:20});
    const [,conflict] = await contend(
      client=>client.query('delete from public.exam_sittings where id=$1',[exam]),
      client=>call(client,staleEdit),
      run=>f.db.transaction(run),
    );
    assert.equal(conflict.status,'conflict');
    const {currentVersion} = conflict.conflict;
    assert.equal(conflict.conflict.expectedVersion,readerVersion(plan));
    assert.ok(currentVersion > readerVersion(plan));
    assert.deepEqual(await f.q('select exam_id,minutes,version from public.reader_plans where id=$1',[id]),
      [{exam_id:null,minutes:15,version:currentVersion}]);
    console.log('PASS native reader operation replay, natural-key contention and exam-link version conflict');
  } finally {await f.db.close();}
}
