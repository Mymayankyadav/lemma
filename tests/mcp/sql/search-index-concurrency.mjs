// The PR gate provides PostgreSQL for independent concurrent transactions.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {openReaderDb} from './fixtures/reader.mjs';

const url = process.env.NOTIF_TEST_DATABASE_URL;
if (url) {
  const f = await openReaderDb(url);
  try {
    const {owner, book} = await f.student('search-race');
    await f.q('insert into public.life_research_reports(user_id,id,run_id,markdown) values ($1,$2,$3,$4)',
      [owner, book, randomUUID(), 'Former report contents']);
    const documents = () => f.q("select body from public.search_documents where kind='research_report' and ref_id=$1", [book]);
    assert.equal((await documents()).length, 1);

    // A Reader editor can hold its row while a research transaction edits
    // the report. Each writer owns a different field in the search projection.
    await f.db.exec('begin');
    await f.q('select id from public.sources where id=$1 for no key update', [book]);
    try {
      await f.db.transaction(async connection => {
        await connection.query("set local lock_timeout = '2s'");
        await connection.query("update public.life_research_reports set markdown='Revised report' where id=$1", [book]);
      });
      await f.q("update public.sources set title='Revised title' where id=$1", [book]);
    } finally { await f.db.exec('commit'); }
    assert.deepEqual(await f.q("select title,body from public.search_documents where kind='research_report' and ref_id=$1", [book]),
      [{title: 'Revised title', body: 'Revised report'}]);

    await f.db.exec('begin');
    await f.q('delete from public.life_research_reports where id=$1', [book]);
    const connectionId = Promise.withResolvers();
    const rename = f.db.transaction(async connection => {
      const {rows} = await connection.query('select pg_backend_pid() as pid');
      connectionId.resolve(rows[0].pid);
      await connection.query("update public.sources set title='Renamed Reader copy' where id=$1", [book]);
    });
    try {
      const pid = await Promise.race([connectionId.promise, rename]);
      let waiting = false;
      for (let i = 0; i < 250 && !waiting; i++) {
        waiting = await f.value('select pg_backend_pid() = any(pg_blocking_pids($1)) as value', [pid]);
        if (!waiting) await delay(20);
      }
      assert.ok(waiting, 'rename overlapped the uncommitted report deletion');
    } finally {
      await f.db.exec('commit');
      await rename;
    }
    assert.deepEqual(await documents(), [], 'renaming the Reader copy must not republish a deleted report');
    assert.equal(await f.value('select title as value from public.sources where id=$1', [book]), 'Renamed Reader copy');
    console.log('PASS overlapping report deletion and Reader rename leave no stale search document');
  } finally {
    await f.db.close();
  }
} else {
  console.log('Search index concurrency uses the local PostgreSQL service; search-index.mjs covers the PGlite path.');
}
