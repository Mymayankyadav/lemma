import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {fillBook, openReaderDb, readerCommand, readerResources, readerVersion, section} from './fixtures/reader.mjs';

const f = await openReaderDb();
try {
  const alice = await f.student('algebra');
  const bob = await f.student('calculus');
  const aliceRows = await fillBook(f, alice);
  const bobRows = await fillBook(f, bob);
  await f.source(alice.owner, alice.project, 'unstructured');
  const tables = Object.keys(readerResources);
  for (const table of tables) {
    const registry = await f.q('select command_fn,mcp_ok,schema from public.lemma_command_resources where resource=$1',[table]);
    assert.deepEqual(registry, [{command_fn: 'reader_command', mcp_ok: false, schema: readerResources[table]}], table);
    assert.equal(await f.value('select relrowsecurity as value from pg_class where oid=$1::regclass', [table]), true, table);
    assert.equal(await f.value('select count(*)::int as value from lemma_export_private.resources where table_name=$1',[table]), 1, table);
    assert.equal(await f.value('select count(*)::int as value from public.lemma_undo_tables where table_name=$1',[table]),1,table);
    assert.equal(await f.value('select count(*)::int as value from pg_trigger where tgrelid=$1::regclass and tgname=$2',
      [table, 'lemma_account_delete_write_guard']), 1, table);
    for (const student of [alice,bob]) {
      await f.as(student.owner, async () => {
        assert.deepEqual(await f.q('select user_id,source_id from public.' + table),
          [{user_id: student.owner, source_id: student.book}], table);
        const foreign = student === alice ? bob : alice;
        assert.deepEqual(await f.q('select id from public.' + table + ' where user_id=$1', [foreign.owner]), [], table);
      });
    }
    await f.as(null, async () => assert.deepEqual(await f.q('select id from public.' + table), [], table), 'anon');
    for (const [role, owner] of [['authenticated', alice.owner], ['anon', null]]) {
      await f.as(owner, async () => {
        for (const statement of [
          'insert into public.' + table + ' default values',
          'update public.' + table + ' set id=id',
          'delete from public.' + table,
          'truncate public.' + table,
        ]) {
          await assert.rejects(f.q(statement), {code:'42501'}, statement);
        }
      }, role);
    }
  }
  await f.as(alice.owner, async () => {
    assert.deepEqual(await f.q('select source_id,structure_version from public.reader_books'),
      [{source_id:alice.book,structure_version:aliceRows.structureVersion}]);
  });
  await f.as(null, async () => assert.rejects(f.q('select source_id from public.reader_books'), {code:'42501'}), 'anon');

  const foreign = readerCommand('reader_sections','replace',bob.book,bobRows.structureVersion,{}, {sections:[section()]});
  await assert.rejects(f.call(alice.owner, foreign), {code:'P0002'});
  await assert.rejects(f.call(null, foreign, 'anon'), {code:'42501'});
  await assert.rejects(f.call(null, foreign), {code:'42501'});
  await f.as(alice.owner, async () => {
    await assert.rejects(f.q('select public.reader_write_row($1,$2,$3,$4,$5,$6)',
      ['reader_marks',bob.owner,bob.book,randomUUID(),'{}','delete']), {code:'42501'});
  });
  await f.as(null, async () => {
    // Reader resources are registered, but the existing generic connector cannot discover or execute them.
    await assert.rejects(f.q("select public.mcp_command($1,'claude',$2)",
      [bob.owner,JSON.stringify(foreign)]), /disabled for MCP/i);
  }, 'service_role');

  const crossBookMark = readerCommand('reader_marks','create',alice.book,0,{}, {
    section_id:bobRows.section.id,kind:'bookmark',layer:'original',
    anchor:{exact:'',prefix:'',suffix:'',page:1},
  });
  await assert.rejects(f.call(alice.owner,crossBookMark),{code:'P0002'});
  const crossBookAnswer = readerCommand('reader_check_answers','answer',alice.book,0,
    {check_id:bobRows.check,question_id:'q1'}, {answer:'a'});
  await assert.rejects(f.call(alice.owner,crossBookAnswer),{code:'22023'});
  const citeAnotherOwner = readerCommand('reader_layers','set',alice.book,0,{section_id:aliceRows.section.id,layer:'crash'},
    {body:'One line',refs:[{kind:'section',section_id:bobRows.section.id}],structure_version:aliceRows.structureVersion});
  await assert.rejects(f.call(alice.owner,citeAnotherOwner),{code:'23503'});
  assert.equal(await f.value('select count(*)::int as value from public.command_receipts where operation_id=$1',
    [citeAnotherOwner.operationId]),0);
  await assert.rejects(f.q('update public.reader_turns set state=$1,answer=$2,figure_id=$3 where id=$4',
    ['answered','Reason',bobRows.figure,aliceRows.turn]),{code:'23503'});

  const setCrash = {...citeAnotherOwner, patch:{...citeAnotherOwner.patch,refs:[{kind:'page',page:1}]}};
  const handoff = randomUUID();
  const spoof = {...setCrash,patch:{...setCrash.patch,handoff_id:handoff}};
  await f.q("select set_config('lemma.source','claude',false),set_config('lemma.tool','spoof',false),set_config('lemma.summary','Spoofed',false)");
  await assert.rejects(f.call(alice.owner,spoof),{code:'22023'});
  const app = await f.call(alice.owner,setCrash);
  const worker = await f.call(alice.owner,{...spoof,operationId:randomUUID(),expectedVersion:readerVersion(app)},'service_role');
  assert.ok(readerVersion(worker) > readerVersion(app));
  await f.q("select set_config('lemma.source','',false),set_config('lemma.tool','',false),set_config('lemma.summary','',false)");
  assert.deepEqual(await f.q('select source,tool,summary from public.actions where no in ($1,$2) order by no',
    [app.actionNo,worker.actionNo]), [
      {source:'app',tool:'reader_command',summary:'reader_layers set'},
      {source:'claude',tool:'spoof',summary:'Spoofed'},
    ]);
  assert.deepEqual(await f.q('select author,handoff_id from public.reader_layers where user_id=$1 and layer=$2',
    [alice.owner,'crash']), [{author:'claude',handoff_id:handoff}]);
  assert.equal(await f.value('select trusted_writer_version as value from public.command_receipts where operation_id=$1',
    [setCrash.operationId]),1);
  assert.equal(await f.value("select result->>'_request_sha256' is not null and result->>'_request' is null as value from public.command_receipts where operation_id=$1",
    [setCrash.operationId]),true);

  const reading = () => Promise.all(['reader_positions','reader_progress'].map(table =>
    f.q('select * from public.' + table + ' where user_id=$1',[bob.owner])));
  const savedReading = await reading();
  assert.deepEqual(savedReading.map(rows => rows.length),[1,1]);
  const sourceDelete = await f.as(bob.owner, async () => {
    await f.q('delete from public.sources where id=$1',[bob.book]);
    return f.value('select max(no)::int as value from public.actions where user_id=$1',[bob.owner]);
  });
  for (const table of tables) assert.equal(await f.value('select count(*)::int as value from public.' + table + ' where user_id=$1',[bob.owner]),0);
  const undoDelete = await f.undo(bob.owner,sourceDelete);
  for (const table of tables) assert.equal(await f.value('select count(*)::int as value from public.' + table + ' where user_id=$1',[bob.owner]),1,table);
  assert.deepEqual(await reading(),savedReading);
  await f.undo(bob.owner,undoDelete.as);
  for (const table of tables) assert.equal(await f.value('select count(*)::int as value from public.' + table + ' where user_id=$1',[bob.owner]),0);
  console.log('PASS reader ACLs, book ownership, trusted provenance and source cascade undo/redo');
} finally {await f.db.close();}
