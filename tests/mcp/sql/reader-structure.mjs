import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {openReaderDb, quote, readerCommand, readerVersion, section} from './fixtures/reader.mjs';

const f = await openReaderDb();
try {
  const {owner,book,project} = await f.student('algebra');
  const otherBook = await f.source(owner,project,'other-book');
  const write = (resource, operation, version, patch, target = {}, source = book) =>
    f.call(owner,readerCommand(resource,operation,source,version,target,patch));
  const replace = (version,sections,source) => write('reader_sections','replace',version,{sections},{},source);
  const root = section({kind:'part',body:'Overview remains unchanged.',page_from:null,page_to:null});
  const original = section({parent_id:root.id,ord:0});
  const layerTarget = {section_id:original.id,layer:'explained'};
  const initialVersion = readerVersion(await replace(0,[original,root])); // A child may be sent before its parent.
  await write('reader_layers','set',0,{body:'Explained eigenbases',refs:[{kind:'page',page:1}],structure_version:initialVersion},layerTarget);
  const rootLayer = await write('reader_layers','set',0,
    {body:'Overview explanation',refs:[{kind:'section',section_id:original.id}],structure_version:initialVersion},
    {section_id:root.id,layer:'explained'});

  const mark = async anchor => (await write('reader_marks','create',0,{
    section_id:original.id,layer:'original',kind:'note',note:'Keep this',anchor,
  })).changed[0].id;
  const move = await mark({...quote,start:5,end:19,page:1});
  const lost = await mark({exact:'A passage whose transcription disappeared',prefix:'',suffix:''});
  const ambiguous = await mark({exact:'duplicate',prefix:'',suffix:''});
  const pageOnly = await mark({exact:'',prefix:'',suffix:'',start:2,end:2,page:2});
  await write('reader_positions','set',0,{section_id:original.id,layer:'original',anchor:quote});

  const newBody = '😀 Then Take an eigenvector first. duplicate';
  const best = section({parent_id:root.id,ord:0,body:newBody,page_from:1,page_to:1});
  const distractor = section({parent_id:root.id,ord:1,body:'Use an eigenvector now. duplicate',page_from:2,page_to:2});
  const snapshot = async () => ({
    book:await f.q('select * from public.reader_books where source_id=$1',[book]),
    sections:await f.q('select * from public.reader_sections where source_id=$1 order by id',[book]),
    layers:await f.q('select * from public.reader_layers where source_id=$1 order by id',[book]),
    marks:await f.q('select * from public.reader_marks where source_id=$1 order by id',[book]),
    position:await f.q('select * from public.reader_positions where source_id=$1',[book]),
  });
  const before = await snapshot();
  for (const invalid of [
    [root,{...original,parent_id:randomUUID()}],
    [{...root,parent_id:original.id},original],
    [root,{...root,title:'Duplicate ID'}],
    [root,best,{...distractor,ord:best.ord}],
    [root,{...best,body:'a'.repeat(60001)}],
  ]) {
    await assert.rejects(replace(initialVersion,invalid));
    assert.deepEqual(await snapshot(),before,'invalid replacements leave the entire book intact');
  }
  const foreignRoot = section();
  const otherInitial = readerVersion(await replace(0,[foreignRoot],otherBook));
  await assert.rejects(replace(initialVersion,[{...foreignRoot,ord:1,title:'Already used'}, best, root]),{code:'23505'});
  assert.deepEqual(await snapshot(),before,'section ID collisions roll back retirement and head updates');

  const receipt = await replace(initialVersion,[root,best,distractor]);
  const replacedVersion = readerVersion(receipt);
  assert.deepEqual(receipt.changed,[{id:book,version:replacedVersion}]);
  assert.ok(replacedVersion > initialVersion);
  const after = await snapshot();
  assert.deepEqual(after.sections.filter(row=>row.active).map(row=>row.structure_version),Array(3).fill(replacedVersion));
  assert.equal(after.sections.find(row=>row.id===original.id).active,false);
  assert.equal(after.book[0].structure_version,replacedVersion);
  assert.deepEqual(after.layers.map(row=>[row.section_id,row.stale]).sort(),[[original.id,true],[root.id,false]].sort());
  assert.ok(after.layers.find(row=>row.section_id===original.id).version > before.layers.find(row=>row.section_id===original.id).version);
  assert.equal(after.layers.find(row=>row.section_id===root.id).version,readerVersion(rootLayer));
  const shifted = after.marks.find(row=>row.id===move);
  assert.equal(shifted.section_id,best.id);
  const start = [...newBody.split('an eigenvector')[0]].length;
  assert.deepEqual(shifted.anchor,{...quote,page:1,start,end:start + [...quote.exact].length});
  assert.ok(shifted.version > before.marks.find(row=>row.id===move).version);
  for (const id of [lost,ambiguous]) {
    assert.deepEqual(after.marks.find(row=>row.id===id),before.marks.find(row=>row.id===id));
  }
  const pageMark = after.marks.find(row=>row.id===pageOnly);
  assert.equal(pageMark.section_id,distractor.id);
  assert.deepEqual(pageMark.anchor,{exact:'',prefix:'',suffix:'',page:2});
  assert.deepEqual(after.position,before.position);
  const staleWriter = await write('reader_layers','set',readerVersion(rootLayer),
    {body:'Outdated summary',refs:[{kind:'page',page:1}],structure_version:initialVersion},
    {section_id:root.id,layer:'explained'});
  assert.equal(staleWriter.status,'conflict');
  assert.equal(staleWriter.conflict.structureVersion,replacedVersion);

  const undo = await f.undo(owner,receipt.actionNo);
  assert.deepEqual(await snapshot(),before);
  await f.undo(owner,undo.as);
  assert.deepEqual(await snapshot(),after);
  const retiredVersion = readerVersion(await replace(replacedVersion,[]));
  assert.equal((await snapshot()).book[0].structure_version,retiredVersion);
  assert.ok((await snapshot()).sections.every(row=>!row.active));
  const stillEmptyVersion = readerVersion(await replace(retiredVersion,[]));
  assert.equal((await snapshot()).book[0].structure_version,stillEmptyVersion);
  const restoredVersion = readerVersion(await replace(stillEmptyVersion,[root,original]));
  const restored = await snapshot();
  assert.equal(restored.book[0].structure_version,restoredVersion);
  assert.equal(restored.marks.find(row=>row.id===move).section_id,original.id);
  assert.ok(restored.sections.find(row=>row.id===original.id).active);

  const empty = await replace(otherInitial,[],otherBook);
  const reopenedSection = section({title:'New outline'});
  const reopened = await replace(readerVersion(empty),[reopenedSection],otherBook);
  const activeOutline = () => f.q('select id,structure_version from public.reader_sections where source_id=$1 and active',[otherBook]);
  await assert.rejects(f.undo(owner,empty.actionNo),/Undo A[0-9]+ first/);
  assert.deepEqual(await activeOutline(),[{id:reopenedSection.id,structure_version:readerVersion(reopened)}]);
  const undoReopened = await f.undo(owner,reopened.actionNo);
  assert.deepEqual(await activeOutline(),[]);
  assert.equal(await f.value('select structure_version as value from public.reader_books where source_id=$1',[otherBook]),readerVersion(empty));
  await f.undo(owner,undoReopened.as);
  assert.deepEqual(await activeOutline(),[{id:reopenedSection.id,structure_version:readerVersion(reopened)}]);

  const pinnedAnchor = {...quote,start:5,end:19,page:1};
  const pinned = await write('reader_marks','create',0,{
    section_id:reopenedSection.id,layer:'original',kind:'highlight',colour:'green',anchor:pinnedAnchor,
  },{},otherBook);
  const readPinned = async () => (await f.q('select section_id,anchor from public.reader_marks where user_id=$1 and id=$2',
    [owner,pinned.changed[0].id]))[0];

  const movedSection = section({page_from:2,page_to:2});
  const moved = await replace(readerVersion(reopened),[movedSection],otherBook);
  const movedMark = {section_id:movedSection.id,anchor:{...pinnedAnchor,page:2}};
  assert.deepEqual(await readPinned(),movedMark,'a unique quote match updates a page hint left outside the new section');
  const undoMove = await f.undo(owner,moved.actionNo);
  assert.deepEqual(await readPinned(),{section_id:reopenedSection.id,anchor:pinnedAnchor});
  await f.undo(owner,undoMove.as);
  assert.deepEqual(await readPinned(),movedMark);

  const pageOneDuplicate = section({page_from:1,page_to:1,ord:1});
  const duplicated = await replace(readerVersion(moved),[{...movedSection,label:'1.1'},pageOneDuplicate],otherBook);
  assert.deepEqual(await readPinned(),movedMark,'a later duplicate on the old page must not steal the mark');

  const multiPage = section({page_from:3,page_to:4});
  await replace(readerVersion(duplicated),[multiPage],otherBook);
  assert.deepEqual(await readPinned(),{section_id:multiPage.id,anchor:{...quote,start:5,end:19}},
    'drop the obsolete hint when the new section spans several pages');
  console.log('PASS atomic reader structure replacement, stale layers, quote remapping and undo/redo');
} finally {await f.db.close();}
