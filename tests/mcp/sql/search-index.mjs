import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { openReaderDb, readerCommand, readerVersion, section } from './fixtures/reader.mjs';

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
  const source = await f.source(owner.owner, owner.project, 'orchid-source');
  await f.q("update public.sources set kind='notes' where id=$1", [source]);
  const sources = await query('orchid-source', ['source']);
  assert.equal(sources.length, 1);
  const [sourceResult] = sources;
  assert.equal(sourceResult.url, `/p/orchid-search-owner?tab=sources&source=${source}`);
  assert.equal(sourceResult.host, null);

  const [card] = await f.q(`insert into public.notes(user_id,project_id,front,back)
    values ($1,$2,'Orchid flashcard','Rhizome') returning id,no`, [owner.owner, owner.project]);
  assert.equal((await query('rhizom', ['card']))[0].url, `/cards/${card.no}`);
  await f.q(`insert into public.concepts(user_id,subject_id,slug,name,blurb)
    select user_id,subject_id,'taxonomy','Orchid taxonomy','Organising flower species' from public.projects where id=$1`, [owner.project]);
  assert.equal((await query('orchid taxon', ['concept'])).length, 1);
  await f.q(`insert into public.calendar_blocks(user_id,kind,title,starts_at,ends_at,time_zone)
    values ($1,'study','Orchid workshop','2030-11-22T22:00:00Z','2030-11-22T23:00:00Z','UTC')`, [owner.owner]);
  assert.equal((await query('orchid work', ['calendar_block'])).length, 1);
  await f.q(`insert into public.deadlines(user_id,title,kind,due_kind,due_date)
    values ($1,'Orchid seminar','seminar','date',current_date+1)`, [owner.owner]);
  assert.equal((await query('orchid semin', ['deadline'])).length, 1);
  const [timedDeadline] = await f.q(`insert into public.deadlines(user_id,title,kind,due_kind,due_at)
    values ($1,'Orchid timed deadline','other','instant','2030-11-22T22:00:00Z') returning id`, [owner.owner]);
  await f.q("update public.settings set time_zone='Asia/Kolkata' where user_id=$1", [owner.owner]);
  assert.equal((await query('orchid work', ['calendar_block']))[0].url, '/calendar?view=day&date=2030-11-23');
  assert.equal((await query('orchid timed', ['deadline']))[0].url, '/calendar?view=day&date=2030-11-23');
  await f.q("update public.settings set time_zone='America/New_York' where user_id=$1", [owner.owner]);
  assert.equal((await query('orchid work', ['calendar_block']))[0].url, '/calendar?view=day&date=2030-11-22');
  assert.equal((await query('orchid timed', ['deadline']))[0].url, '/calendar?view=day&date=2030-11-22');
  await f.q("update public.deadlines set due_at='2030-12-01T18:00:00Z' where id=$1", [timedDeadline.id]);
  assert.equal((await query('orchid timed', ['deadline']))[0].url, '/calendar?view=day&date=2030-12-01');
  await f.q("update public.settings set time_zone='UTC' where user_id=$1", [owner.owner]);
  await f.q(`insert into public.proposals(user_id,project_id,kind,payload,reason,origin)
    values ($1,$2,'card','{"front":"Orchid prompt"}','Greenhouse observations','claude')`, [owner.owner, owner.project]);
  assert.equal((await query('orchid prompt', ['proposal'])).length, 1);
  assert.equal((await query('linear algebra', ['project'])).length, 1);

  const passage = { section_id: heading.id, layer: 'original', anchor: { exact: heading.body, prefix: '', suffix: '' } };
  const waiting = await f.call(owner.owner, readerCommand('reader_turns', 'ask', owner.book, 0, {}, {
    ...passage, question: 'What is orchid pollination?',
  }));
  assert.deepEqual(await query('orchid pollination', ['pinned_answer']), []);
  await f.q("update public.reader_turns set state='answered',answer='A Cattleya can be pollinated by bees' where id=$1", [waiting.changed[0].id]);
  const [answer] = await query('cattley', ['pinned_answer']);
  assert.equal(answer.title, 'What is orchid pollination?');
  assert.equal(answer.url, `/read/${owner.book}/${heading.id}?layer=original`);
  readerVersion(await f.call(owner.owner, readerCommand('reader_marks', 'create', owner.book, 0, {}, {
    ...passage, kind: 'note', note: 'Reader note on pseudobulbs',
  })));
  readerVersion(await f.call(owner.owner, readerCommand('reader_marks', 'create', owner.book, 0, {}, {
    ...passage, kind: 'bookmark', note: 'Neverindexbookmarktext',
  })));
  assert.equal((await query('pseudobul', ['note'])).length, 1);
  assert.deepEqual(await query('neverindexbookmarktext'), []);
  await f.q("update public.projects set status='archived' where id=$1", [owner.project]);
  assert.deepEqual(await query('orchid', ['book', 'book_section', 'card', 'pinned_answer', 'proposal', 'source']), []);
  assert.deepEqual(await query('pseudobul', ['note']), []);
  assert.deepEqual(await query('linear algebra', ['project']), []);
  await f.q("update public.projects set status='active' where id=$1", [owner.project]);
  assert.equal((await query('cattley', ['pinned_answer'])).length, 1);
  await f.q("update public.notes set status='deleted' where id=$1", [card.id]);
  assert.deepEqual(await query('rhizom', ['card']), []);

  // Source metadata changes after the activity write, in a separate table.
  const activity = randomUUID();
  const mail = randomUUID();
  await f.q(`insert into public.life_activity_items(user_id,id,dedupe_key,kind,title,summary,occurred_at,expires_at)
    values ($1,$2,'fixture','web','Orchid nursery','Neverindexvisitedtext',now()-interval '2 hours',now()+interval '1 day')`, [owner.owner, activity]);
  await f.q(`insert into lemma_life.sync_activity_metadata(user_id,activity_id,external_url)
    values ($1,$2,'https://flowers.example/retailing?token=Neverindexqueryvalue')`, [owner.owner, activity]);
  await f.q(`insert into public.life_mail_messages(user_id,id,message_key,dedupe_key,subject,snippet,received_at,expires_at)
    values ($1,$2,'fixture','fixture','Orchid mail','The short excerpt',now()-interval '2 hours',now()+interval '1 day')`, [owner.owner, mail]);
  await f.q(`insert into lemma_life.sync_mail_metadata(user_id,message_id,sender) values ($1,$2,'Neverindexmailheaders')`, [owner.owner, mail]);
  const life = () => f.q("select kind,title,body,url,host from public.search_documents where kind in ('activity','mail') and owner_id=$1 order by kind", [owner.owner]);
  assert.deepEqual(await life(), [
    { kind: 'activity', title: 'Orchid nursery', body: 'flowers.example/retailing flowers example retailing',
      url: 'https://flowers.example/retailing?token=Neverindexqueryvalue', host: 'flowers.example' },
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
  async function lifeSearch(jwt, term = 'orchid', kinds = ['activity','mail']) {
    await f.q("select set_config('request.jwt.claims',$1,false)", [JSON.stringify(jwt)]);
    try { return await query(term, kinds); }
    finally { await f.q("select set_config('request.jwt.claims','',false)"); }
  }
  assert.equal((await lifeSearch(claims)).length, 2);
  assert.deepEqual(await lifeSearch({ ...claims, client_id: randomUUID() }), [], 'OAuth cannot bypass Life access');
  assert.deepEqual(await lifeSearch({ ...claims, sub: other.owner }), [], 'different owner cannot reuse a session');
  assert.equal((await lifeSearch(claims, 'retail', ['activity']))[0].host, 'flowers.example');
  for (const privateTerm of ['neverindexvisitedtext', 'neverindexmailheaders', 'neverindexqueryvalue']) {
    assert.deepEqual(await lifeSearch(claims, privateTerm), []);
  }
  await f.q("update public.life_activity_items set expires_at=now()-interval '1 hour' where id=$1", [activity]);
  await f.q("update public.life_mail_messages set expires_at=now()-interval '1 hour' where id=$1", [mail]);
  assert.equal((await life()).length, 2, 'expired source records are still pending cleanup');
  assert.deepEqual(await lifeSearch(claims), [], 'search retains source expiry before cleanup');
  await f.q('delete from lemma_life.sync_activity_metadata where activity_id=$1', [activity]);
  assert.equal((await life())[0].host, null);
  await f.q('delete from public.life_activity_items where id=$1', [activity]);
  assert.equal((await life()).length, 1);

  // Published Reader copies survive their private run. Search indexes the
  // published document, including reports restored independently by Undo.
  const report = await f.source(owner.owner, owner.project, 'orchid-report');
  await f.q("update public.sources set kind='book' where id=$1", [report]);
  await f.q('insert into public.life_research_reports(user_id,id,run_id,markdown) values ($1,$2,$3,$4)',
    [owner.owner, report, randomUUID(), '# Orchid report\n\nEpiphyte survey ' + 'x'.repeat(2000) + ' beyondsearchbound']);
  const reports = term => lifeSearch(claims, term, ['research_report']);
  const [published] = await reports('epiphyt');
  assert.equal(published?.url, `/read/${report}`);
  assert.equal(published.title, 'orchid-report');
  assert.deepEqual(await reports('beyondsearchbound'), []);
  await f.q("update public.sources set title='Cattleya field report' where id=$1", [report]);
  assert.equal((await reports('cattleya field'))[0]?.title, 'Cattleya field report');
  assert.deepEqual(await query('epiphyt', ['research_report']), []);
  assert.deepEqual(await lifeSearch({...claims, sub: other.owner}, 'epiphyt', ['research_report']), []);
  await f.q("update public.projects set status='archived' where id=$1", [owner.project]);
  assert.deepEqual(await reports('epiphyt'), []);
  await f.q("update public.projects set status='active' where id=$1", [owner.project]);
  await f.q('update public.life_research_reports set markdown=$2 where id=$1', [report, '# Orchid update\n\nBrassavola survey']);
  assert.deepEqual(await reports('epiphyt'), []);
  assert.equal((await reports('brassavola'))[0]?.url, `/read/${report}`);
  await f.q('delete from public.life_research_reports where id=$1', [report]);
  assert.deepEqual(await reports('brassavola'), []);

  const collection = randomUUID();
  const proposal = randomUUID();
  for (const record of [owner, other]) {
    await f.q(`insert into public.life_proposals(user_id,id,kind,title,payload)
      values ($1,$2,'collection','Tropical flowers','{}')`, [record.owner, proposal]);
    await f.q(`insert into public.life_collections(user_id,id,proposal_id,title,columns)
      values ($1,$2,$3,'Tropical flowers','[]')`, [record.owner, collection, proposal]);
    await f.q(`insert into public.life_collection_rows(user_id,collection_id,position,title,url,data)
      values ($1,$2,1,'Botany store','https://plants.example/oncidium','{}')`, [record.owner, collection]);
  }
  const collections = await lifeSearch(claims, 'tropical', ['collection']);
  assert.equal(collections.length, 1);
  assert.equal(collections[0].url, `/life/web?collection=${collection}`);
  const [link] = await lifeSearch(claims, 'oncid', ['collection_row']);
  assert.match(link.ref_id, new RegExp(`^${owner.owner}:${collection}:1:[0-9a-f]{64}$`));
  assert.equal(link.host, 'plants.example');
  assert.equal(link.url, 'https://plants.example/oncidium');
  // Approve the ordinary typed-column shape through the public Life command.
  // Its URL is intentionally absent from the legacy preview column.
  const typedProposal = randomUUID();
  await f.q(`insert into public.life_proposals(user_id,id,kind,title,payload)
    values ($1,$2,'collection','Typed nursery links',$3::jsonb)`, [owner.owner, typedProposal, JSON.stringify({
      columns: [{name: 'Title', key: 'title', type: 'text'}, {name: 'Paper name', key: 'paper_name', type: 'text'}, {name: 'Product page', key: 'product_page', type: 'url'},
        {name: 'Reference', type: 'url'}],
      rows: [{title: 'Typed orchid vendor', product_page: 'https://botany.example/odontoglossum?token=Neverindextypedtoken'},
        {title: 'Named URL fallback', Reference: 'https://botany.example/miltoniopsis'},
        {paper_name: 'Phalaenopsis Orchard', product_page: 'https://vendor.example/55', Reference: 'https://reference.example/sarracenia?token=Neverindexsecondarytoken'},
        {product_page: 'https://vendor.example/nepenthes', Reference: 'https://reference.example/heliamphora?token=Neverindexurlonlytoken'}],
    })]);
  await f.q("select set_config('request.jwt.claims',$1,false)", [JSON.stringify(claims)]);
  let typedCollection;
  try {
    [{id: typedCollection}] = await f.as(owner.owner, () => f.q('select public.life_save_collection($1) as id', [typedProposal]));
  } finally { await f.q("select set_config('request.jwt.claims','',false)"); }
  assert.equal((await f.q('select url from public.life_collection_rows where user_id=$1 and collection_id=$2 and position=1',
    [owner.owner, typedCollection]))[0].url, null);
  const [typedLink] = await lifeSearch(claims, 'odontog', ['collection_row']);
  assert.match(typedLink.ref_id, new RegExp(`^${owner.owner}:${typedCollection}:1:[0-9a-f]{64}$`));
  assert.equal(typedLink.url, 'https://botany.example/odontoglossum?token=Neverindextypedtoken');
  assert.equal(typedLink.host, 'botany.example');
  assert.equal((await lifeSearch(claims, 'milton', ['collection_row']))[0].url, 'https://botany.example/miltoniopsis');
  const identities = new Map();
  for (const [term, url, host, column] of [
    ['phalaenopsis', 'https://vendor.example/55', 'vendor.example', 'Product page'],
    ['sarracenia', 'https://reference.example/sarracenia?token=Neverindexsecondarytoken', 'reference.example', 'Reference'],
    ['phalaenopsis sarrac', 'https://reference.example/sarracenia?token=Neverindexsecondarytoken', 'reference.example', 'Reference'],
  ]) {
    const [cellMatch] = await lifeSearch(claims, term, ['collection_row']);
    assert.match(cellMatch.ref_id, new RegExp(`^${owner.owner}:${typedCollection}:3:[0-9a-f]{64}$`));
    assert.equal(cellMatch.title, 'Phalaenopsis Orchard');
    assert.equal(cellMatch.url, url, term);
    assert.equal(cellMatch.host, host, term);
    assert.equal(cellMatch.snippet, `Typed nursery links · ${column}`, term);
    identities.set(term, cellMatch.ref_id);
  }
  assert.notEqual(identities.get('phalaenopsis'), identities.get('sarracenia'));
  assert.equal(identities.get('sarracenia'), identities.get('phalaenopsis sarrac'));
  const [combinedMatch] = await lifeSearch(claims, 'vendor sarracenia', ['collection_row']);
  assert.equal(combinedMatch.url, `/life/web?collection=${typedCollection}`);
  assert.equal(combinedMatch.host, null);
  const [urlOnly] = await lifeSearch(claims, 'heliamph', ['collection_row']);
  assert.equal(urlOnly.title, 'reference.example/heliamphora');
  assert.equal(urlOnly.url, 'https://reference.example/heliamphora?token=Neverindexurlonlytoken');
  assert.equal(urlOnly.snippet, 'Typed nursery links · Reference');
  assert.deepEqual(await lifeSearch(claims, 'neverindexurlonlytoken', ['collection_row']), []);
  assert.deepEqual(await lifeSearch(claims, 'neverindextypedtoken', ['collection_row']), []);
  assert.deepEqual(await lifeSearch(claims, 'neverindexsecondarytoken', ['collection_row']), []);
  await f.q(`update public.life_collection_rows set data=jsonb_set(data, '{Reference}', '"https://new.example/pinguicula"')
    where (user_id,collection_id,position)=($1,$2,3)`, [owner.owner, typedCollection]);
  assert.deepEqual(await lifeSearch(claims, 'sarracenia', ['collection_row']), []);
  const [updatedLink] = await lifeSearch(claims, 'pinguicula', ['collection_row']);
  assert.equal(updatedLink.url, 'https://new.example/pinguicula');
  assert.equal(updatedLink.snippet, 'Typed nursery links · Reference');
  assert.deepEqual(await lifeSearch({...claims, client_id: randomUUID()}, 'odontog', ['collection_row']), []);
  await f.q('delete from public.life_collections where user_id=$1 and id=$2', [owner.owner, typedCollection]);
  assert.deepEqual(await lifeSearch(claims, 'odontog', ['collection_row']), []);
  assert.deepEqual(await lifeSearch(claims, 'pinguicula', ['collection_row']), []);
  await f.q("insert into public.memories(user_id,title,body) values ($1,'Growers','Visit the local conservatory')", [owner.owner]);
  const memories = await lifeSearch(claims, 'conservatory', ['memory']);
  assert.equal(memories.length, 1);
  const [memory] = memories;
  assert.equal(memory.url, '/life/memory');
  assert.equal(memory.host, null);
  await f.q(`insert into public.life_proposals(user_id,kind,title,payload)
    values ($1,'capture','Remember this','{"type":"url","url":"https://orchids.example/cymbidium"}'),
      ($1,'note','Tracking blossoms','{"body":"Water only on Sundays"}')`, [owner.owner]);
  assert.equal((await lifeSearch(claims, 'cymbid', ['capture']))[0].host, 'orchids.example');
  assert.equal((await lifeSearch(claims, 'tracking blossoms', ['note'])).length, 1);
  await f.q(`insert into public.quick_captures (id,user_id,body)
    values ($1,$2,'https://plants.example/dendrobium?token=Neverindexcapturetoken')`, [randomUUID(), owner.owner]);
  assert.equal((await query('dendrob', ['capture']))[0].url, 'https://plants.example/dendrobium?token=Neverindexcapturetoken');
  assert.deepEqual(await query('neverindexcapturetoken'), []);
  await f.q(`insert into public.money_proposals(user_id,kind,title,patch,reason,snapshot_hash,expires_at)
    values ($1,'goal','Neverindexmoneyfixture','{}','','fixture',now()+interval '1 day')`, [owner.owner]);
  assert.deepEqual(await lifeSearch(claims, 'neverindexmoneyfixture', null), []);

  if (process.env.SEARCH_INDEX_PERF === '1') {
    await f.q(`insert into public.search_documents(owner_id,kind,ref_id,title,body,updated_at)
      select $1,'task','perf:'||n,case when n % 100 = 0 then 'Orchid gardening ' else 'Study entry ' end||n,
        'A synthetic search document for measuring query turnaround', now()-(n%100)*interval '1 day'
      from generate_series(1,50000) n`, [owner.owner]);
    await f.db.exec('analyze public.search_documents');
    await query('orchid gard');
    const before = performance.now();
    const hits = await query('orchid gard');
    assert.equal(hits.length, 40);
    console.log(`perf-report (non-blocking) search_everything: 50000 rows, ${hits.length} results, ${(performance.now()-before).toFixed(1)} ms`);
  }
  console.log('Search index: RLS, privileges, prefix, source lifecycle, Life privacy and idempotent backfill verified');
} finally {
  await f.db.close();
}
