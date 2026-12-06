import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {openReaderDb, planBlocks, question, quote, readerCommand, readerVersion, section} from './fixtures/reader.mjs';

const f = await openReaderDb();
try {
  const {owner,book,project} = await f.student('algebra');
  const other = await f.student('calculus');
  const otherBook = await f.source(owner,project,'second');
  const write = (resource,operation,version,patch,target={},source=book) =>
    f.call(owner,readerCommand(resource,operation,source,version,target,patch));
  const s = section({body:'a'.repeat(60000)});
  const otherSection = section();
  const h = {section_id:s.id,kind:'note',layer:'original'};
  const layer = {section_id:s.id,layer:'explained'};
  const refs = [{kind:'page',page:10}];
  const position = {section_id:s.id,layer:'original'};
  const largeQuote = {exact:'😀'.repeat(500),prefix:'x'.repeat(64),suffix:'y'.repeat(64),start:10,end:510,page:1};

  const structureVersion = readerVersion(await write('reader_sections','replace',0,{sections:[s]}));
  await write('reader_sections','replace',0,{sections:[otherSection]},{},otherBook);
  const bodies = [
    {body:'a'.repeat(60001)}, {kind:'preface'}, {words:-1}, {ord:-1},
    {page_from:0},{page_to:0},{page_to:null},{page_from:9,page_to:3},
    {minutes:{original:-1}}, {minutes:{extra:1}}, {minutes:{crash:'2'}},
  ];
  for (const patch of bodies) await assert.rejects(write('reader_sections','replace',structureVersion,{sections:[{...s,...patch}]}));
  await assert.rejects(write('reader_sections','replace',structureVersion,{sections:[{...s,id:7}]}),{code:'22023'});
  await assert.rejects(write('reader_sections','replace',structureVersion,{sections:[s],version:7}),{code:'22023'});
  assert.equal(await f.value('select length(body) as value from public.reader_sections where id=$1',[s.id]),60000);

  const goodLayer = {body:'x'.repeat(40000),refs,structure_version:structureVersion};
  for (const patch of [
    {body:'x'.repeat(40001)},{refs:[]},{refs:{}},{refs:[{kind:'page',page:0}]},{refs:[{kind:'page',page:'2'}]},
    {refs:[{kind:'section',section_id:'not-a-uuid'}]},{refs:[{kind:'page',page:11}]},
    {refs:[{kind:'section',section_id:otherSection.id}]},{author:'claude'},
  ]) await assert.rejects(write('reader_layers','set',0,{...goodLayer,...patch},layer));
  await assert.rejects(write('reader_layers','set',0,goodLayer,{...layer,layer:'original'}),{code:'22023'});
  assert.equal((await write('reader_layers','set',0,goodLayer,layer)).status,'ok');
  assert.equal(await f.value('select length(body) as value from public.reader_layers where section_id=$1',[s.id]),40000);

  assert.equal((await write('reader_marks','create',0,{...h,anchor:largeQuote,note:'a'.repeat(4000),colour:'green'})).status,'ok');
  for (const anchor of [
    {...largeQuote,exact:'a'.repeat(501)},{...largeQuote,prefix:'a'.repeat(65)},
    {...largeQuote,suffix:'a'.repeat(65)},{...largeQuote,start:-1},{...largeQuote,end:1},
    {...largeQuote,end:undefined},{...largeQuote,page:0},{...largeQuote,page:1.25},{...largeQuote,extra:'no'},
    {exact:'',prefix:'',suffix:''},{exact:1,prefix:'',suffix:''},
  ]) await assert.rejects(write('reader_marks','create',0,{...h,anchor}));
  for (const patch of [{note:'a'.repeat(4001)},{colour:'red'},{layer:'summary'},{kind:'tag'}]) {
    await assert.rejects(write('reader_marks','create',0,{...h,anchor:quote,...patch}));
  }
  await assert.rejects(write('reader_positions','set',0,{...position,anchor:{exact:'broken'}}),{code:'23514'});
  assert.equal((await write('reader_positions','set',0,{...position,anchor:null})).status,'ok');
  for (const patch of [{seconds_read:-1,status:'reading'},{seconds_read:1,status:'finished'}]) {
    await assert.rejects(write('reader_progress','set',0,patch,position),{code:'23514'});
  }

  const spec = {label:'x'.repeat(65536 - Buffer.byteLength(JSON.stringify({label:''})) - 1)};
  assert.equal((await write('reader_figures','create',0,{section_id:s.id,anchor:quote,spec})).status,'ok');
  for (const invalid of [{label:spec.label + 'x'},{label:'é'.repeat(32768)},[],null]) {
    await assert.rejects(write('reader_figures','create',0,{section_id:s.id,anchor:quote,spec:invalid}));
  }

  const wrongQuestions = [
    [],Array.from({length:11},(_,i)=>question({id:'q'+i})),
    [question(),question()], [question({kind:'essay'})], [question({prompt:''})], [question({explanation:1})],
    [question({options:['a']})], [question({options:Array.from({length:9},(_,i)=>''+i)})], [question({options:['a','a']})],
    [question({answer:'c'})], [question({kind:'msq',answer:['a','a']})], [question({kind:'msq',answer:[]})],
    [question({kind:'short',answer:5})], [question({kind:'short',options:undefined})],
    [question({anchor:{exact:'missing context'}})],
  ];
  for (const questions of wrongQuestions) await assert.rejects(write('reader_checks','create',0,{section_id:s.id,questions}),{code:'23514'});
  const correctQuestions = [
    question(),question({id:'msq',kind:'msq',options:['a','b','c'],answer:['a','b']}),
    question({id:'short',kind:'short',answer:'Linearly independent'}),
    ...Array.from({length:7},(_,i)=>question({id:'extra'+i,options:['a','b','c','d','e','f','g','h']})),
  ];
  const check = await write('reader_checks','create',0,{section_id:s.id,questions:correctQuestions});
  const check_id = check.changed[0].id;
  for (const [question_id,answer] of [['missing','a'],['q1','c'],['msq','a'],['msq',['c','c']],['short',[]]]) {
    await assert.rejects(write('reader_check_answers','answer',0,{answer},{check_id,question_id}),{code:'22023'});
  }
  assert.equal((await write('reader_check_answers','answer',0,{answer:['b','a']},{check_id,question_id:'msq'})).status,'ok');
  assert.equal((await write('reader_check_answers','answer',0,{answer:'My answer'},{check_id,question_id:'short'})).status,'ok');

  const plan = {goal:'exam',ends_at:'2026-12-31T12:00:00Z',minutes:15};
  const block = planBlocks(s.id)[0];
  const forty = Array.from({length:40},(_,i)=>({...block,id:'block-'+i}));
  assert.equal((await write('reader_plans','create',0,{...plan,blocks:forty})).status,'ok');
  for (const blocks of [
    [],[...forty,block],[block,block],[{...block,minutes:0}],[{...block,state:'finished'}],
    [{...block,section_ids:[]}],[{...block,section_ids:[otherSection.id]}],[{...block,check_id}],
  ]) await assert.rejects(write('reader_plans','create',0,{...plan,blocks}));
  await assert.rejects(write('reader_plans','create',0,{...plan,blocks:[block],exam_id:other.exam}),{code:'P0002'});
  await assert.rejects(write('reader_plans','create',0,{...plan,blocks:[block],ends_at:'infinity'}),{code:'23514'});
  const p = await write('reader_plans','create',0,{...plan,blocks:[block]});
  await assert.rejects(write('reader_checks','create',0,{plan_id:p.changed[0].id,block_id:'missing',questions:[question()]}),{code:'P0002'});
  const blockCheck = await write('reader_checks','create',0,{plan_id:p.changed[0].id,block_id:block.id,questions:[question()]});
  await write('reader_check_answers','answer',0,{answer:'a'},{check_id:blockCheck.changed[0].id,question_id:'q1'});
  const linkedPlan = blockCheck.changed[1];
  const retainedBlock = await write('reader_plans','update',linkedPlan.version,{blocks:[{...block,state:'doing'}]},{id:p.changed[0].id});
  assert.ok(readerVersion(retainedBlock) > linkedPlan.version);
  assert.equal(await f.value("select blocks->0->>'check_id' as value from public.reader_plans where id=$1",[p.changed[0].id]),
    blockCheck.changed[0].id);
  const removedBlock = await write('reader_plans','update',readerVersion(retainedBlock),
    {blocks:[{...block,id:'different'}]},{id:p.changed[0].id});
  assert.equal(await f.value('select count(*)::int as value from public.reader_check_answers where check_id=$1',
    [blockCheck.changed[0].id]),0);
  const undoneBlock = await f.undo(owner,removedBlock.actionNo);
  assert.equal(await f.value('select count(*)::int as value from public.reader_check_answers where check_id=$1',
    [blockCheck.changed[0].id]),1);
  await f.undo(owner,undoneBlock.as);
  assert.equal(await f.value('select count(*)::int as value from public.reader_check_answers where check_id=$1',
    [blockCheck.changed[0].id]),0);

  const ask = {...position,anchor:quote,question:'q'.repeat(4000)};
  const turn = await write('reader_turns','ask',0,ask);
  await assert.rejects(write('reader_turns','ask',0,{...ask,question:'q'.repeat(4001)}),{code:'23514'});
  await assert.rejects(write('reader_turns','ask',0,{...ask,state:'answered'}),{code:'22023'});
  await assert.rejects(f.q("update public.reader_turns set state='answered',answer=$1 where id=$2",
    ['x'.repeat(20001),turn.changed[0].id]),{code:'23514'});
  // The connector is outside this task; exercise the storage boundary using the test DB owner.
  const answeredVersion = await f.value(
    "update public.reader_turns set state='answered',answer=$1,answer_refs=$2 where id=$3 returning version as value",
    ['eigenvectors ' + 'x'.repeat(19987),JSON.stringify(refs),turn.changed[0].id]);
  await assert.rejects(write('reader_turns','cancel',answeredVersion,{}, {id:turn.changed[0].id}),{code:'22023'});
  assert.equal(await f.value("select tsv @@ plainto_tsquery('english','eigenvector') as value from public.reader_turns where id=$1",
    [turn.changed[0].id]),true);
  for (const table of ['reader_sections','reader_layers','reader_turns']) {
    assert.equal(await f.value(`select count(*)::int as value from pg_index i join pg_class c on c.oid=i.indexrelid
      join pg_am m on m.oid=c.relam where i.indrelid=$1::regclass and m.amname='gin'
      and pg_get_indexdef(i.indexrelid) like '%(tsv)'`,[table]),1);
    assert.equal(await f.value(`select attgenerated as value from pg_attribute where attrelid=$1::regclass and attname='tsv'`,[table]),'s');
  }

  for (const expectedVersion of [null,-1,1.5,'1',2147483648]) {
    await assert.rejects(f.call(owner,readerCommand('reader_sections','replace',book,expectedVersion,{}, {sections:[s]})),{code:'22023'});
  }
  await assert.rejects(f.call(owner,{...readerCommand('reader_sections','replace',book,structureVersion,{}, {sections:[s]}),
    operationId:randomUUID(),owner:other.owner}),{code:'22023'});
  console.log('PASS reader input limits, book-scoped references and full-text indexes');
} finally {await f.db.close();}
