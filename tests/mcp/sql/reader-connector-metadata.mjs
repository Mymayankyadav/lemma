// Connector reads and citations must follow the Reader's retained source metadata.
import assert from 'node:assert/strict';
import {createHash, randomUUID} from 'node:crypto';
import {test} from 'node:test';
import {tsImport} from 'tsx/esm/api';
import {openReaderDb, quote, readerCommand, readerVersion, section} from './fixtures/reader.mjs';

const {readerConnector} = await tsImport('../../../supabase/functions/mcp/reader-connector.ts', import.meta.url);

async function fixture() {
  const f = await openReaderDb(process.env.NOTIF_TEST_DATABASE_URL, {connector:true});
  const alice = await f.student('metadata-owner'), bob = await f.student('metadata-other');
  for (const owner of [alice.owner, bob.owner]) {
    await f.q("update public.settings set flags=jsonb_build_object('reader',true) where user_id=$1", [owner]);
  }
  const makeConnector = async owner => {
    const secret = await f.value('select connector_secret as value from public.settings where user_id=$1', [owner]);
    const hash = createHash('sha256').update(secret).digest('hex');
    const context = {userId:owner, db:{rpc:async (name,p) => {
      assert.equal(p.p_owner,owner);
      assert.equal(p.p_connector_hash,hash);
      const calls = {
        reader_connector_read:['select public.reader_connector_read($1,$2,$3,$4,$5,$6,$7) as value',
          [owner,hash,p.p_what,p.p_id,p.p_layer,p.p_offset,p.p_limit]],
        reader_connector_write:['select public.reader_connector_write($1,$2,$3,$4,$5::jsonb) as value',
          [owner,p.p_source,hash,p.p_code,JSON.stringify(p.p_command)]],
        reader_connector_command:['select public.reader_connector_command($1,$2,$3,$4::jsonb) as value',
          [owner,hash,p.p_code,JSON.stringify(p.p_command)]],
      };
      assert.ok(Object.hasOwn(calls,name));
      const [sql,params] = calls[name];
      try { return {data:await f.as('',()=>f.value(sql,params),'service_role'),error:null}; }
      catch(error) { return {data:null,error:{code:error.code,message:error.message}}; }
    }}};
    return readerConnector(context,secret);
  };
  const connector = await makeConnector(alice.owner), otherConnector = await makeConnector(bob.owner);
  const read = async args => JSON.parse(await connector.read(args));
  return {f,alice,bob,connector,otherConnector,read};
}

test('connector layers and replies cite known section pages beyond a partial transcription', async () => {
  const {f,alice,bob,connector,read} = await fixture();
  try {
    const first = section({page_from:1,page_to:2});
    const outline = await f.call(alice.owner,readerCommand('reader_sections','replace',alice.book,0,{}, {sections:[first]}));
    await f.q('update public.sources set page_count=1,storage_path=$2 where user_id=$1 and id=$3',
      [alice.owner,`${alice.owner}/${alice.book}.pdf`,alice.book]);
    assert.equal(await f.value('select count(*)::int as value from public.source_pages where user_id=$1 and source_id=$2 and page=2',
      [alice.owner,alice.book]),0);
    assert.equal((await read({what:'reader_section',id:first.id})).pageTo,2);

    // Page 3 is recorded only in another book and another owner's outline.
    // Neither can make that page a valid citation in Alice's current book.
    const another = await f.source(alice.owner,alice.project,'metadata-second');
    for (const [owner,book] of [[alice.owner,another],[bob.owner,bob.book]]) {
      await f.call(owner,readerCommand('reader_sections','replace',book,0,{},
        {sections:[section({page_from:3,page_to:9})]}));
    }
    const handoff = await f.as(alice.owner,()=>f.value('select public.reader_handoff_command($1::jsonb) as value',
      [JSON.stringify({operation:'start',sourceId:alice.book,operationId:randomUUID()})]));
    const refs = [{kind:'page',page:2}];
    const layer = (name,refs) => connector.write({command:{schemaVersion:1,operationId:randomUUID(),
      resource:'reader_layers',operation:'set',expectedVersion:0,target:{id:first.id},patch:{
        source_id:alice.book,layer:name,body:'The physical second page explains $Av=\\lambda v$.',
        structure_version:readerVersion(outline),handoff:handoff.code,refs,
      }}});
    for (const name of ['explained','crash']) {
      await assert.rejects(layer(name,[{kind:'page',page:3}]),/page reference is outside this book/i);
      assert.equal((await layer(name,refs)).status,'ok');
      assert.deepEqual((await read({what:'reader_section',id:first.id,layer:name})).revision.refs,refs);
    }
    const asked = await f.call(alice.owner,readerCommand('reader_turns','ask',alice.book,0,{},
      {section_id:first.id,layer:'original',anchor:quote,question:'Explain physical page 2.'}));
    const event = JSON.parse(await connector.next(handoff.code,undefined,AbortSignal.timeout(5000))).event;
    assert.equal(event.id,asked.changed[0].id);
    const turn = (operation,expectedVersion,patch={}) => connector.write({command:{schemaVersion:1,
      operationId:randomUUID(),resource:'reader_turns',operation,expectedVersion,target:{id:event.id},
      patch:{handoff:handoff.code,...patch}}});
    const claim = await turn('claim',event.version);
    const reply = refs => turn('reply',claim.version,{claimId:claim.claimId,generation:claim.generation,
      answer:'The second physical page explains the invariant direction.',refs});
    await assert.rejects(reply([{kind:'page',page:3}]),/page reference is outside this book/i);
    assert.equal((await reply(refs)).status,'answered');
    assert.deepEqual(await f.as(alice.owner,()=>f.value('select answer_refs as value from public.reader_turns where id=$1',
      [event.id])),refs);
  } finally { await f.db.close(); }
});

for (const removal of ['undo', 'clear']) test(`outline undo preserves active cross-section page citations (${removal})`, async () => {
  const {f,alice,connector,read} = await fixture();
  try {
    const first = section({page_from:1,page_to:1});
    const second = section({ord:1,page_from:1,page_to:1});
    const replace = (version,sections) => f.call(alice.owner,
      readerCommand('reader_sections','replace',alice.book,version,{},{sections}));
    const initial = await replace(0,[first,second]);
    await f.q('update public.sources set page_count=1 where user_id=$1 and id=$2',[alice.owner,alice.book]);
    const extended = await replace(readerVersion(initial),[first,{...second,page_to:2}]);
    const handoff = await f.as(alice.owner,()=>f.value('select public.reader_handoff_command($1::jsonb) as value',
      [JSON.stringify({operation:'start',sourceId:alice.book,operationId:randomUUID()})]));
    const refs = [{kind:'page',page:2}];
    const layer = await connector.write({command:{schemaVersion:1,operationId:randomUUID(),resource:'reader_layers',
      operation:'set',target:{id:first.id},expectedVersion:0,patch:{source_id:alice.book,layer:'crash',
        body:'See page two.',structure_version:readerVersion(extended),refs,handoff:handoff.code}}});
    await assert.rejects(f.undo(alice.owner,extended.actionNo),/page reference/i);
    assert.equal((await read({what:'reader_section',id:second.id})).pageTo,2);
    assert.deepEqual((await read({what:'reader_section',id:first.id,layer:'crash'})).revision.refs,refs);
    if (removal === 'undo') {
      await f.undo(alice.owner,layer.actionNo);
      await f.undo(alice.owner,extended.actionNo);
      assert.equal((await read({what:'reader_section',id:second.id})).pageTo,1);
    } else {
      const cleared = await connector.write({command:{schemaVersion:1,operationId:randomUUID(),resource:'reader_layers',
        operation:'clear',target:{id:first.id},expectedVersion:readerVersion(layer),patch:{source_id:alice.book,layer:'crash'}}});
      assert.equal(cleared.status,'ok');
      const undoOutline = await f.undo(alice.owner,extended.actionNo);
      assert.equal((await read({what:'reader_section',id:second.id})).pageTo,1);
      await assert.rejects(f.undo(alice.owner,cleared.actionNo),/page reference/i);
      await assert.rejects(read({what:'reader_section',id:first.id,layer:'crash'}),/layer unavailable/i);
      await f.undo(alice.owner,undoOutline.as);
      await f.undo(alice.owner,cleared.actionNo);
      assert.deepEqual((await read({what:'reader_section',id:first.id,layer:'crash'})).revision.refs,refs);
    }
  } finally { await f.db.close(); }
});

test('connector discovery retains books and marks after all sections retire', async () => {
  const {f,alice,bob,otherConnector,read} = await fixture();
  try {
    const first = section();
    const outline = await f.call(alice.owner,readerCommand('reader_sections','replace',alice.book,0,{}, {sections:[first]}));
    const mark = await f.call(alice.owner,readerCommand('reader_marks','create',alice.book,0,{},
      {section_id:first.id,layer:'original',anchor:quote,kind:'note',note:'Keep this note after retirement.'}));
    await f.call(alice.owner,readerCommand('reader_sections','replace',alice.book,readerVersion(outline),{}, {sections:[]}));
    assert.equal(await f.as(alice.owner,()=>f.value('select count(*)::int as value from public.reader_books where source_id=$1',
      [alice.book])),1);
    const listing = await read({what:'reader_books',limit:1});
    assert.equal(listing.books.length,1);
    assert.equal(listing.books[0].id,alice.book);
    assert.equal(listing.books[0].sectionCount,0);
    assert.deepEqual(listing.books[0].coverage,{explained:0,crash:0,stale:0});
    assert.equal(listing.nextCursor,null);
    const book = await read({what:'reader_book',id:alice.book});
    assert.deepEqual(book.sections,[]);
    assert.equal(book.markCounts.note,1);
    const marks = await read({what:'reader_marks',id:alice.book});
    assert.equal(marks.marks[0].id,mark.changed[0].id);
    assert.equal(marks.marks[0].note,'Keep this note after retirement.');
    assert.deepEqual(JSON.parse(await otherConnector.read({what:'reader_books'})).books,[]);
    await assert.rejects(otherConnector.read({what:'reader_book',id:alice.book}),/unavailable/i);
    assert.notEqual(alice.owner,bob.owner);
  } finally { await f.db.close(); }
});
