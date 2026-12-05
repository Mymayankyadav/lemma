import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {openReaderDb, quote, readerCommand, readerVersion as revision, section} from './fixtures/reader.mjs';

const f = await openReaderDb(process.env.READER_TEST_DATABASE_URL);
try {
  const {owner,project} = await f.student('reader-history');
  const write = (book,resource,operation,version,target,patch) =>
    f.call(owner,readerCommand(resource,operation,book,version,target,patch));
  const replace = (book,version,sections) => write(book,'reader_sections','replace',version,{}, {sections});
  const passage = s => ({section_id:s.id,layer:'original',anchor:quote});

  const markBook = await f.source(owner,project,'mark-branches');
  const s = section();
  await replace(markBook,0,[s]);
  const id = randomUUID();
  const createMark = () => write(markBook,'reader_marks','create',0,{id},
    {...passage(s),kind:'note',note:'Initial note'});
  const created = await createMark();
  const discarded = await write(markBook,'reader_marks','update',revision(created),{id},{note:'Discarded edit'});
  await f.undo(owner,discarded.actionNo);
  const edited = await write(markBook,'reader_marks','update',revision(created),{id},{note:'Current edit'});
  assert.notEqual(revision(edited),revision(discarded),'a divergent edit must use a fresh revision');
  const staleDelete = await write(markBook,'reader_marks','delete',revision(discarded),{id});
  assert.equal(staleDelete.status,'conflict');
  assert.equal(staleDelete.conflict.currentVersion,revision(edited));
  assert.equal(await f.value('select note as value from public.reader_marks where id=$1',[id]),'Current edit');
  await write(markBook,'reader_marks','delete',revision(edited),{id});
  assert.ok(revision(await createMark()) > revision(edited),'recreating an ID must use a fresh revision');

  const outlineBook = await f.source(owner,project,'outline-branches');
  const first = section();
  const initial = await replace(outlineBook,0,[first]);
  const alternate = await replace(outlineBook,revision(initial),[{...first,body:'Discarded outline'}]);
  await f.undo(owner,alternate.actionNo);
  const current = await replace(outlineBook,revision(initial),[{...first,body:'Current outline'}]);
  assert.notEqual(revision(current),revision(alternate),'a divergent outline must use a fresh revision');
  const delayedLayer = await write(outlineBook,'reader_layers','set',0,
    {section_id:first.id,layer:'explained'},
    {body:'Explains discarded text',refs:[{kind:'page',page:1}],structure_version:revision(alternate)});
  assert.equal(delayedLayer.status,'conflict');
  assert.equal(delayedLayer.conflict.structureVersion,revision(current));
  assert.equal(await f.value('select count(*)::int as value from public.reader_layers where source_id=$1',[outlineBook]),0);
  const explanation = await write(outlineBook,'reader_layers','set',0,{section_id:first.id,layer:'explained'},
    {body:'Explains current text',refs:[{kind:'page',page:1}],structure_version:revision(current)});
  const undoExplanation = await f.undo(owner,explanation.actionNo);
  const changedOutline = await replace(outlineBook,revision(current),[{...first,body:'A different passage'}]);
  await assert.rejects(f.undo(owner,undoExplanation.as),{code:'40001'},'a layer redo requires its previous passage');
  assert.equal(await f.value('select count(*)::int as value from public.reader_layers where source_id=$1',[outlineBook]),0);
  await f.undo(owner,changedOutline.actionNo);
  await f.undo(owner,undoExplanation.as);
  assert.deepEqual(await f.q('select body,stale from public.reader_layers where source_id=$1',[outlineBook]),
    [{body:'Explains current text',stale:false}]);

  for (const dependency of ['layer','mark','citation']) {
    const book = await f.source(owner,project,'later-' + dependency);
    const a = section({body:'Take an eigenvector first.'});
    const b = section({ord:1,body:'Other text'});
    const unchanged = section({ord:2,body:'Independent topic'});
    const before = await replace(book,0,[a,b,unchanged]);
    const replacement = await replace(book,revision(before),[{...a,body:b.body},{...b,body:a.body},unchanged]);
    const edit = dependency === 'mark'
      ? await write(book,'reader_marks','create',0,{}, {...passage(b),kind:'highlight'})
      : await write(book,'reader_layers','set',0,{section_id:dependency === 'layer' ? b.id : unchanged.id,layer:'explained'},
        {body:'Explanation of moved passage',refs:[{kind:'section',section_id:b.id}],structure_version:revision(replacement)});

    await assert.rejects(f.undo(owner,replacement.actionNo),{code:'40001'},dependency);
    assert.equal(await f.value('select body as value from public.reader_sections where id=$1',[b.id]),a.body);
    assert.equal(await f.value('select undone_by as value from public.actions where no=$1',[replacement.actionNo]),null);
    const editInverse = await f.undo(owner,edit.actionNo);
    const inverse = await f.undo(owner,replacement.actionNo);
    assert.equal(await f.value('select body as value from public.reader_sections where id=$1',[a.id]),a.body);
    await assert.rejects(f.undo(owner,editInverse.as),{code:'40001'},dependency + ' against the restored outline');
    const redoneOutline = await f.undo(owner,inverse.as);
    const redoneEdit = await f.undo(owner,editInverse.as);
    assert.equal(await f.value('select body as value from public.reader_sections where id=$1',[b.id]),a.body);
    await assert.rejects(f.undo(owner,redoneOutline.as),{code:'40001'},'a redone ' + dependency);
    await f.undo(owner,redoneEdit.as);
    await f.undo(owner,redoneOutline.as);
    assert.equal(await f.value('select body as value from public.reader_sections where id=$1',[a.id]),a.body);
  }

  const independentBook = await f.source(owner,project,'unrelated-mark');
  await assert.rejects(replace(independentBook,0,[]),{code:'22023'});
  const changedSection = section();
  const independentSection = section({ord:1});
  const before = await replace(independentBook,0,[changedSection,independentSection]);
  const replacement = await replace(independentBook,revision(before),
    [{...changedSection,body:'Edited text'},independentSection]);
  const independentMark = await write(independentBook,'reader_marks','create',0,{},
    {...passage(independentSection),kind:'note',note:'Keep me'});
  await f.undo(owner,replacement.actionNo);
  assert.equal(await f.value('select note as value from public.reader_marks where id=$1',[independentMark.changed[0].id]),'Keep me');
  const undoIndependentMark = await f.undo(owner,independentMark.actionNo);
  await replace(independentBook,revision(before),[{...changedSection,body:'Another edit'},independentSection]);
  await f.undo(owner,undoIndependentMark.as);
  assert.equal(await f.value('select note as value from public.reader_marks where id=$1',[independentMark.changed[0].id]),'Keep me');

  for (const [resource,table] of [['positions','reader_positions'],['progress','reader_progress']]) {
    const book = await f.source(owner,project,'saved-' + resource);
    const firstSection = section();
    const firstOutline = await replace(book,0,[firstSection]);
    if (resource === 'positions') await write(book,table,'set',0,{},passage(firstSection));
    else await write(book,table,'set',0,{section_id:firstSection.id,layer:'original'},{status:'reading',seconds_read:3600});
    const reading = await f.q('select * from public.' + table + ' where source_id=$1',[book]);
    assert.equal(reading.length,1);
    await assert.rejects(f.undo(owner,firstOutline.actionNo),{code:'23503'},resource);
    await assert.rejects(f.as(owner,() => f.value('select public.undo_action($1,$2,true) as value',
      [owner,firstOutline.actionNo])),{code:'23503'},resource + ' with force');
    assert.deepEqual(await f.q('select * from public.' + table + ' where source_id=$1',[book]),reading);
    assert.equal(await f.value('select undone_by as value from public.actions where no=$1',[firstOutline.actionNo]),null);
    assert.equal(await f.value('select active as value from public.reader_sections where id=$1',[firstSection.id]),true);
  }
  console.log('PASS reader revision branching and undo conflicts preserve later annotations and telemetry');
} finally {await f.db.close();}
