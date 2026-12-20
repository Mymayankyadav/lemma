// Existing journal snapshots must remain usable when the reader connector lands.
import assert from 'node:assert/strict';
import {createHash, randomUUID} from 'node:crypto';
import {readFile, readdir} from 'node:fs/promises';
import {migrations, openReaderDb, quote, readerCommand, section} from './fixtures/reader.mjs';

const f = await openReaderDb(process.env.NOTIF_TEST_DATABASE_URL, {connector:true, deferConnector:true});
try {
  const {owner, project, book} = await f.student('reader-upgrade');
  const first = section();
  await f.call(owner, readerCommand('reader_sections','replace',book,0,{}, {sections:[first]}));
  const ask = (source, passage) => f.call(owner, readerCommand('reader_turns','ask',source,0,{}, {
    section_id:passage.id, layer:'original', anchor:quote, question:'Why this eigenvector?',
  }));
  const turn = id => f.value('select to_jsonb(t) as value from public.reader_turns t where user_id=$1 and id=$2', [owner,id]);
  assert.equal(await f.value(`select count(*)::int as value from information_schema.columns
    where table_schema='public' and table_name='reader_turns' and column_name in ('requested_at','request_kind')`), 0);

  // Establish the base behaviour without altering any production migration or journal.
  const baseline = await ask(book, first);
  const original = await turn(baseline.changed[0].id);
  const baseUndo = await f.undo(owner, baseline.actionNo);
  assert.equal((await f.undo(owner, baseUndo.as)).changes, 1);
  assert.deepEqual(await turn(baseline.changed[0].id), original);

  const pending = await ask(book, first);
  const pendingId = pending.changed[0].id;
  const pendingRow = await turn(pendingId);
  const pendingUndo = await f.undo(owner, pending.actionNo);
  assert.equal(await turn(pendingId), undefined);

  // A source deletion also journals reader turns in their pre-connector shape.
  const deletedBook = await f.source(owner, project, 'upgrade-deleted');
  const deletedSection = section();
  await f.call(owner, readerCommand('reader_sections','replace',deletedBook,0,{}, {sections:[deletedSection]}));
  const deletedTurn = await ask(deletedBook, deletedSection);
  const deletedId = deletedTurn.changed[0].id;
  const deletedRow = await turn(deletedId);
  const deletion = await f.as(owner, async () => {
    await f.q('delete from public.sources where user_id=$1 and id=$2', [owner,deletedBook]);
    return f.value('select max(no)::int as value from public.actions where user_id=$1', [owner]);
  });
  const oldJournal = await f.q('select old,new from public.action_changes where action_no in ($1,$2) order by action_no,seq',
    [pendingUndo.as,deletion]);

  for (const name of (await readdir(migrations)).filter(n => n.endsWith('.sql') && n.includes('_reader_connector_')).sort()) {
    await f.db.exec(await readFile(new URL(name,migrations), 'utf8'));
  }
  assert.deepEqual(await f.q('select old,new from public.action_changes where action_no in ($1,$2) order by action_no,seq',
    [pendingUndo.as,deletion]), oldJournal, 'upgrading must not rewrite existing journal snapshots');

  const withoutNewFields = ({requested_at,request_kind,passage_text,...row}) => {
    assert.equal(passage_text, null, 'legacy questions had no stored full selection');
    return row;
  };
  const assertRestored = async (id, before) => {
    const restored = await turn(id);
    assert.deepEqual(withoutNewFields(restored), before);
    assert.equal(restored.request_kind, 'question');
    assert.ok(Number.isFinite(Date.parse(restored.requested_at)));
    return restored;
  };
  const redo = await f.undo(owner, pendingUndo.as);
  assert.equal(redo.changes, 1);
  const restored = await assertRestored(pendingId, pendingRow);
  const secondUndo = await f.undo(owner, redo.as);
  await f.undo(owner, secondUndo.as);
  assert.deepEqual(await turn(pendingId), restored, 'new snapshots retain their original intent and request time');

  const restoreSource = await f.undo(owner, deletion);
  const restoredDeleted = await assertRestored(deletedId, deletedRow);
  const deleteAgain = await f.undo(owner, restoreSource.as);
  assert.equal(await turn(deletedId), undefined);
  await f.undo(owner, deleteAgain.as);
  assert.deepEqual(await turn(deletedId), restoredDeleted);

  // The restored legacy question is also an ordinary read-along event.
  await f.q("update public.settings set flags=jsonb_build_object('reader',true) where user_id=$1", [owner]);
  const secret = await f.value('select connector_secret as value from public.settings where user_id=$1', [owner]);
  const handoff = await f.as(owner, () => f.value('select public.reader_handoff_command($1::jsonb) as value',
    [JSON.stringify({operation:'start',sourceId:deletedBook,operationId:randomUUID()})]));
  const next = await f.as('', () => f.value('select public.reader_connector_command($1,$2,$3,$4::jsonb) as value',
    [owner,createHash('sha256').update(secret).digest('hex'),handoff.code,JSON.stringify({operation:'next'})]), 'service_role');
  assert.equal(next.event.id, deletedId);
  assert.equal(next.event.kind, 'question');
  assert.equal(next.event.question, deletedRow.question);
  console.log('PASS reader connector upgrades preserve legacy turn redo, source deletion undo and read-along events');
} finally {await f.db.close();}
