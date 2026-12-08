import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { openReaderDb, readerCommand, section } from './fixtures/reader.mjs';

const f = await openReaderDb(process.env.N191_POSTGRES_URL);
try {
  await f.db.exec(await readFile(new URL('../../../supabase/tests/search_01_index.sql', import.meta.url), 'utf8'));

  const owner = await f.student('orchid-search-owner');
  const other = await f.student('orchid-other-owner');
  const book = await f.q('update public.sources set kind=$2 where id=$1 returning id', [owner.book, 'book']);
  const heading = section({ title: 'Orchid structures', body: 'Neverindexthischapterbody' });
  await f.call(owner.owner, readerCommand('reader_sections', 'replace', book[0].id, 0, {}, { sections: [heading] }));
  const query = (q, kinds = null) => f.as(owner.owner,
    () => f.q('select * from public.search_everything($1, $2)', [q, kinds]));
  const [hit] = await query('orchid struct');
  assert.equal(hit.kind, 'book_section');
  assert.match(hit.url, new RegExp('/read/' + owner.book + '/' + heading.id));
  assert.deepEqual(await query('neverindexthischapter'), []);
  assert.equal((await query('orchid search owner', ['book'])).length, 1);
  assert.equal((await query('orchid search owner', ['source'])).length, 0);

  // Source metadata changes after the activity write, in a separate table.
  const activity = randomUUID();
  await f.q(`insert into public.life_activity_items(user_id,id,dedupe_key,kind,title,summary,expires_at)
    values ($1,$2,'fixture','web','Orchid nursery','Neverindexvisitedtext',now()+interval '1 day')`, [owner.owner, activity]);
  await f.q(`insert into lemma_life.sync_activity_metadata(user_id,activity_id,external_url)
    values ($1,$2,'https://flowers.example/orchids')`, [owner.owner, activity]);
  await f.q(`insert into public.life_mail_messages(user_id,id,message_key,dedupe_key,subject,snippet,expires_at)
    values ($1,$2,'fixture','fixture','Orchid mail','The short excerpt',now()+interval '1 day')`, [owner.owner, randomUUID()]);
  const life = () => f.q("select kind,title,body,url,host from public.search_documents where kind in ('activity','mail') and owner_id=$1 order by kind", [owner.owner]);
  assert.deepEqual(await life(), [
    { kind: 'activity', title: 'Orchid nursery', body: '', url: 'https://flowers.example/orchids', host: 'flowers.example' },
    { kind: 'mail', title: 'Orchid mail', body: 'The short excerpt', url: '/life/mail', host: null },
  ]);
  assert.deepEqual(await query('orchid', ['activity','mail']), [], 'unauthorized Life session');
  await f.db.exec("create table if not exists auth.sessions(id uuid primary key, user_id uuid, oauth_client_id uuid, not_after timestamptz)");
  const session = randomUUID();
  await f.q('insert into auth.sessions(id,user_id) values ($1,$2)', [session, owner.owner]);
  const claims = {
    sub: owner.owner, session_id: session, aud: 'authenticated', role: 'authenticated',
    iss: 'https://yemqnhnztlbyxmjxidis.supabase.co/auth/v1', is_anonymous: false,
  };
  async function lifeSearch(jwt) {
    await f.q("select set_config('request.jwt.claims',$1,false)", [JSON.stringify(jwt)]);
    try { return await query('orchid', ['activity','mail']); }
    finally { await f.q("select set_config('request.jwt.claims','',false)"); }
  }
  assert.equal((await lifeSearch(claims)).length, 2);
  assert.deepEqual(await lifeSearch({ ...claims, client_id: randomUUID() }), [], 'OAuth cannot bypass Life access');
  assert.deepEqual(await lifeSearch({ ...claims, sub: other.owner }), [], 'different owner cannot reuse a session');
  await f.q('delete from lemma_life.sync_activity_metadata where activity_id=$1', [activity]);
  assert.equal((await life())[0].host, null);
  await f.q('delete from public.life_activity_items where id=$1', [activity]);
  assert.equal((await life()).length, 1);

  if (process.env.SEARCH_INDEX_PERF === '1') {
    await f.q(`insert into public.search_documents(owner_id,kind,ref_id,title,body,updated_at)
      select $1,'task','perf:'||n,case when n % 100 = 0 then 'Orchid gardening ' else 'Study entry ' end||n,
        'A synthetic search document for measuring query turnaround', now()-(n%100)*interval '1 day'
      from generate_series(1,50000) n`, [owner.owner]);
    await f.db.exec('analyze public.search_documents');
    await query('orchid gard');
    const before = performance.now();
    const hits = await query('orchid gard');
    console.log(`perf-report (non-blocking) search_everything: 50000 rows, ${hits.length} results, ${(performance.now()-before).toFixed(1)} ms`);
  }
  console.log('Search index: RLS, privileges, prefix, source lifecycle, Life privacy and idempotent backfill verified');
} finally {
  await f.db.close();
}
