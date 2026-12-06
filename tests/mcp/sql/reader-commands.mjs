import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {openReaderDb, planBlocks, question, quote, readerCommand, readerResources, readerVersion, section} from './fixtures/reader.mjs';

const f = await openReaderDb();
try {
  const {owner,book,exam} = await f.student('algebra');
  const id = Object.fromEntries(['mark','figure','check','planCheck','plan','turn'].map(key => [key,randomUUID()]));
  const s = section();
  const layer = {section_id:s.id,layer:'explained'};
  const passage = {section_id:s.id,layer:'original',anchor:quote};
  const block = planBlocks(s.id);
  const ends_at = '2026-12-31T12:00:00Z';
  const checkAnswer = {check_id:id.planCheck,question_id:'q1'};

  const snapshot = async () => Object.fromEntries(await Promise.all(Object.keys(readerResources).map(async table => [
    table, await f.q('select * from public.' + table + ' where user_id=$1 order by id',[owner]),
  ])));
  const actions = () => f.value('select count(*)::int as value from public.actions where user_id=$1',[owner]);

  async function exercise(resource, operation, expectedVersion, target, patch, verify, reversible = true) {
    const cmd = readerCommand(resource, operation, book, expectedVersion, target, patch);
    const name = resource + ' ' + operation;
    const before = await snapshot();
    const actionsBefore = await actions();
    const receipt = await f.call(owner,cmd);
    assert.equal(receipt.status,'ok',name);
    assert.equal(receipt.operationId,cmd.operationId,name);
    const after = await snapshot();
    await verify(after,receipt,before);
    assert.notDeepEqual(after,before,name);
    assert.deepEqual(await f.call(owner,cmd),receipt,name + ' replay');
    assert.equal(await actions(),actionsBefore + 1,name + ' journals once');
    assert.deepEqual(await snapshot(),after,name + ' does not mutate on replay');

    const differentRequest = {...cmd, target:{...cmd.target,source_id:book},
      ...(operation === 'create' || operation === 'ask' ? {target:{...cmd.target,id:randomUUID()}} : {expectedVersion:expectedVersion + 1})};
    const reuse = await f.call(owner,differentRequest);
    assert.equal(reuse.status,'conflict',name + ' key reuse');
    assert.match(reuse.conflict.reason,/reused/);
    const staleCmd = {...cmd,operationId:randomUUID()};
    const conflict = await f.call(owner,staleCmd);
    assert.equal(conflict.status,'conflict',name + ' stale version');
    assert.equal(conflict.conflict.expectedVersion,expectedVersion);
    assert.equal(conflict.actionNo,null);
    assert.equal(await actions(),actionsBefore + 1,name + ' conflict creates no journal');
    assert.deepEqual(await snapshot(),after,name + ' conflict writes no rows');

    if (reversible) {
      const undone = await f.undo(owner,receipt.actionNo);
      assert.equal(undone.undone,receipt.actionNo,name);
      assert.deepEqual(await snapshot(),before,name + ' undo');
      assert.deepEqual(await f.call(owner,staleCmd),conflict,name + ' receipts keep prior conflict across undo');
      const redone = await f.undo(owner,undone.as);
      assert.equal(redone.undone,undone.as,name);
      assert.deepEqual(await snapshot(),after,name + ' redo');
    } else {
      assert.deepEqual(await f.q('select table_name,op from public.action_changes where action_no=$1',
        [receipt.actionNo]),[{table_name:resource,op:'insert'}],name);
      await assert.rejects(f.undo(owner,receipt.actionNo),{code:'0A000', message:/audit-only/});
      assert.deepEqual(await snapshot(),after,name + ' has no undo');
    }
    return receipt;
  }

  const outline = await exercise('reader_sections','replace',0,{}, {sections:[s]}, (after,receipt) => {
    assert.deepEqual(receipt.changed,[{id:book,version:after.reader_sections[0].structure_version}]);
    assert.equal(after.reader_sections[0].body,s.body);
  });
  const structure_version = readerVersion(outline);
  const explained = await exercise('reader_layers','set',0,layer,
    {body:'Explained eigenvectors',refs:[{kind:'page',page:1}],structure_version},
    after => assert.equal(after.reader_layers[0].body,'Explained eigenvectors'));
  const cleared = await exercise('reader_layers','clear',readerVersion(explained),layer,{},
    after => assert.equal(after.reader_layers[0].cleared,true));
  await exercise('reader_layers','set',readerVersion(cleared),layer,
    {body:'New explanation',refs:[{kind:'section',section_id:s.id}],structure_version},
    (after,receipt) => {
      const layer = after.reader_layers[0];
      assert.deepEqual([layer.cleared,layer.body],[false,'New explanation']);
      assert.equal(layer.version,readerVersion(receipt));
      assert.ok(layer.version > readerVersion(cleared));
    });
  const mark = await exercise('reader_marks','create',0,{id:id.mark},{...passage,kind:'highlight',colour:'pink'},
    after => assert.equal(after.reader_marks[0].colour,'pink'));
  const updatedMark = await exercise('reader_marks','update',readerVersion(mark),{id:id.mark},{colour:'blue',note:'Review'},
    after => assert.equal(after.reader_marks[0].note,'Review'));
  await exercise('reader_marks','delete',readerVersion(updatedMark),{id:id.mark},{},after => assert.deepEqual(after.reader_marks,[]));
  const position = await exercise('reader_positions','set',0,{},passage,
    after => assert.deepEqual(after.reader_positions[0].anchor,quote),false);
  const progress = await exercise('reader_progress','set',0,{section_id:s.id,layer:'original'},{status:'skimmed',seconds_read:60},
    after => assert.equal(after.reader_progress[0].seconds_read,60),false);
  const figure = await exercise('reader_figures','create',0,{id:id.figure},{section_id:s.id,anchor:quote,spec:{elements:[]}},
    after => assert.equal(after.reader_figures[0].author,'owner'));
  const updatedFigure = await exercise('reader_figures','update',readerVersion(figure),{id:id.figure},{caption:'Unit vector'},
    after => assert.equal(after.reader_figures[0].caption,'Unit vector'));
  await exercise('reader_figures','delete',readerVersion(updatedFigure),{id:id.figure},{},after => assert.deepEqual(after.reader_figures,[]));
  await exercise('reader_checks','create',0,{id:id.check},{section_id:s.id,questions:[question()]},
    after => assert.deepEqual(after.reader_checks[0].questions,[question()]));
  const plan = await exercise('reader_plans','create',0,{id:id.plan},{goal:'exam',ends_at,minutes:15,blocks:block,exam_id:exam},
    after => assert.equal(after.reader_plans[0].exam_id,exam));
  const updatedPlan = await exercise('reader_plans','update',readerVersion(plan),{id:id.plan},{blocks:[{...block[0],state:'doing'}]},
    after => assert.equal(after.reader_plans[0].blocks[0].state,'doing'));
  const linkedCheck = await exercise('reader_checks','create',0,{id:id.planCheck},{plan_id:id.plan,block_id:'first',questions:[question()]},
    (after,receipt) => {
      const linkedPlan = after.reader_plans[0];
      const check = after.reader_checks.find(check=>check.id===id.planCheck);
      assert.equal(linkedPlan.blocks[0].check_id,id.planCheck);
      assert.ok(linkedPlan.version > readerVersion(updatedPlan));
      assert.deepEqual(receipt.changed,[
        {id:id.planCheck,version:check.version},
        {id:id.plan,version:linkedPlan.version,resource:'reader_plans'},
      ]);
    });
  const answer = await exercise('reader_check_answers','answer',0,checkAnswer,{answer:'b'},
    after => assert.equal(after.reader_check_answers[0].answer,'b'));
  await exercise('reader_check_answers','answer',readerVersion(answer),checkAnswer,{answer:'a'},
    after => assert.equal(after.reader_check_answers[0].answer,'a'));
  await exercise('reader_plans','delete',linkedCheck.changed[1].version,{id:id.plan},{},after => {
    assert.deepEqual(after.reader_plans,[]);
    assert.deepEqual(after.reader_checks.map(check => check.id),[id.check]);
    assert.deepEqual(after.reader_check_answers,[]);
  });
  const turn = await exercise('reader_turns','ask',0,{id:id.turn},{...passage,question:'What is an eigenvector?'},
    after => assert.equal(after.reader_turns[0].state,'waiting'));
  await exercise('reader_turns','cancel',readerVersion(turn),{id:id.turn},{},
    after => assert.equal(after.reader_turns[0].state,'cancelled'));

  const positionUpdate = await f.call(owner,readerCommand('reader_positions','set',book,readerVersion(position),{},
    {section_id:s.id,layer:'explained'}));
  assert.ok(readerVersion(positionUpdate) > readerVersion(position));
  assert.equal((await snapshot()).reader_positions[0].anchor,null);
  const progressUpdate = await f.call(owner,readerCommand('reader_progress','set',book,readerVersion(progress),
    {section_id:s.id,layer:'original'},{status:'done',seconds_read:120}));
  assert.ok(readerVersion(progressUpdate) > readerVersion(progress));
  assert.equal((await snapshot()).reader_progress[0].status,'done');
  console.log('PASS all reader command operations, receipts, conflicts, undo and redo');
} finally {await f.db.close();}
