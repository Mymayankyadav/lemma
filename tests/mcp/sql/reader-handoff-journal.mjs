import assert from 'node:assert/strict';
import {createHash, randomBytes, randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {tsImport} from 'tsx/esm/api';
import {openReaderDb, planBlocks, question, quote, readerCommand, section} from './fixtures/reader.mjs';

const {sessionWrites, recentBookWrites} = await tsImport('../../../src/features/reader/ask/activity.ts', import.meta.url);
const f = await openReaderDb(process.env.NOTIF_TEST_DATABASE_URL, {connector: true});
try {
  const {owner, book} = await f.student('handoff-journal');
  const first = section();
  await f.call(owner, readerCommand('reader_sections', 'replace', book, 0, {}, {sections: [first]}));
  await f.q("update public.settings set flags=jsonb_build_object('reader',true) where user_id=$1", [owner]);
  const secret = await f.value('select connector_secret as value from public.settings where user_id=$1', [owner]);
  const hash = createHash('sha256').update(secret).digest('hex');
  const control = p => f.as(owner, () => f.value('select public.reader_handoff_command($1) as value', [p]));
  const session = await control({operation: 'start', sourceId: book, operationId: randomUUID()});
  const write = (resource, operation, patch, code, expectedVersion = 0, target = {}) => {
    const command = {schemaVersion: 1, operationId: randomUUID(), resource, operation, target, expectedVersion,
      patch: {source_id: book, ...patch}};
    return f.as('', () => f.value('select public.reader_connector_write($1,$2,$3,$4,$5) as value',
      [owner, 'claude', hash, code, command]), 'service_role');
  };
  const figures = JSON.parse(await readFile(new URL('../../../contracts/v2/reader-figure.fixtures.json', import.meta.url)));
  const attributed = [], independent = [];
  for (const [resource, patch] of [
    ['reader_figures', {section_id: first.id, anchor: quote, spec: figures.valid[0]}],
    ['reader_checks', {section_id: first.id, questions: [question()]}],
    ['reader_plans', {goal: 'exam', ends_at: '2026-12-31T12:00:00Z', minutes: 15, blocks: planBlocks(first.id)}],
  ]) {
    for (const [code, actions] of [[session.code, attributed], [null, independent]]) {
      actions.push((await write(resource, 'create', patch, code)).actionNo);
    }
  }
  for (const [layer, code, actions] of [['crash', session.code, attributed], ['explained', null, independent]]) {
    const target = {id: first.id};
    const set = await write('reader_layers', 'set', {layer, body: 'An explanation', structure_version: 1,
      refs: [{kind: 'section', section_id: first.id}]}, session.code, 0, target);
    actions.push((await write('reader_layers', 'clear', {layer}, code, set.changed[0].version, target)).actionNo);
  }
  const rows = await f.as(owner, () => f.q(`
    select a.no::int as action_no, c.table_name, c.op, c.new->>'section_id' as section,
      c.new->>'handoff_id' as handoff, c.new->>'layer' as layer, c.new->>'cleared' as cleared,
      to_jsonb(a) as actions
    from public.actions a join public.action_changes c on c.action_no=a.no
    where a.no=any($1) order by a.no,c.seq`, [[...attributed, ...independent]]));
  const index = {byId: new Map([[first.id, first]])};
  const writes = sessionWrites(rows, session.id, index);
  assert.deepEqual(writes.map(row => row.action), attributed);
  assert.ok(writes.every(row => row.undoable));
  assert.match(writes.at(-1).labels[0], /Crash cleared/);
  assert.deepEqual(recentBookWrites(rows, session.id, index).map(row => row.action), independent);
  const stopped = await control({operation: 'stop', id: session.id, operationId: randomUUID()});
  assert.equal(stopped.activityUntil, (await control({operation: 'status', id: session.id})).activityUntil);
  assert.ok(Date.parse(stopped.activityUntil) < Date.parse(stopped.expiresAt));
  for (const action of attributed.reverse()) assert.equal((await f.undo(owner, action)).undone, action);
  // The status RPC also reports a rotated secret as stopped. Its synthetic stop
  // time must never extend the stored stop and make the next chat's reply undoable.
  const rotated = randomBytes(24).toString('hex');
  await f.q('update public.settings set connector_secret=$1 where user_id=$2', [rotated, owner]);
  const replacement = await control({operation: 'start', sourceId: book, operationId: randomUUID()});
  const asked = await f.call(owner, readerCommand('reader_turns', 'ask', book, 0, {},
    {section_id: first.id, layer: 'original', anchor: quote, question: 'Why?'}));
  const turn = asked.changed[0];
  const command = (operation, expectedVersion, patch) => f.as('', () => f.value(
    'select public.reader_connector_command($1,$2,$3,$4) as value',
    [owner, createHash('sha256').update(rotated).digest('hex'), replacement.code, {
      schemaVersion: 1, operationId: randomUUID(), resource: 'reader_turns', operation,
      target: {id: turn.id}, expectedVersion, patch,
    }]), 'service_role');
  const claim = await command('claim', turn.version, {});
  const reply = await command('reply', claim.version, {claimId: claim.claimId, generation: claim.generation,
    answer: 'From the new chat.', refs: [{kind: 'section', section_id: first.id}]});
  const previous = await control({operation: 'status', id: session.id});
  assert.equal(await f.value('select created_at < $1::timestamptz as value from public.actions where no=$2',
    [previous.activityUntil, reply.actionNo]), false, 'the stopped session excludes the replacement reply');
  assert.equal(previous.activityUntil, stopped.activityUntil);
  console.log('PASS attached and independent Reader writes, stopped session boundaries and Undo');
} finally {await f.db.close();}
