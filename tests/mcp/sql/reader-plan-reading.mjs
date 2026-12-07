import assert from 'node:assert/strict';
import {openReaderDb, question, readerCommand, readerVersion, section} from './fixtures/reader.mjs';

const f = await openReaderDb();
try {
  const {owner, book} = await f.student('plan-reading');
  const first = section({id: 'abcdef00-0000-4000-8000-000000000001', title: 'Definitions', ord: 0});
  const second = section({title: 'Example', ord: 1});
  const unrelated = section({title: 'Appendix', ord: 2});
  const group = {id: 'group', title: 'Read the example', section_ids: [first.id, second.id], minutes: 20, state: 'doing'};
  const review = {id: 'review', title: 'Review the example', section_ids: [second.id], minutes: 10, state: 'todo'};
  const readFirst = {section_id: first.id, layer: 'original'};
  const readSecond = {section_id: second.id, layer: 'crash'};
  const write = (resource, operation, version, target, patch) =>
    f.call(owner, readerCommand(resource, operation, book, version, target, patch));

  for (const role of ['anon', 'authenticated', 'service_role']) {
    for (const signature of ['public.reader_blocks_valid(jsonb)', 'public.reader_plan_blocks(uuid,uuid,uuid,jsonb)']) {
      assert.equal(await f.value("select has_function_privilege($1::name, $2::text, 'execute') as value", [role, signature]), false);
    }
  }

  await write('reader_sections', 'replace', 0, {}, {sections: [first, second, unrelated]});
  const plan = await write('reader_plans', 'create', 0, {}, {
    goal: 'skim', ends_at: '2026-12-31T12:00:00Z', minutes: 30, blocks: [group, review],
  });
  const id = plan.changed[0].id;
  const blocks = () => f.value('select blocks as value from public.reader_plans where user_id=$1 and source_id=$2 and id=$3', [owner, book, id]);
  const update = (version, next) => write('reader_plans', 'update', version, {id}, {blocks: next});

  // Lifetime progress is independent, even for a section in two plan blocks.
  await write('reader_progress', 'set', 0, readSecond, {status: 'done', seconds_read: 300});
  assert.deepEqual(await blocks(), [group, review]);

  const firstWrite = await update(readerVersion(plan), [{...group, read_sections: [readFirst]}, review]);
  assert.deepEqual(await blocks(), [{...group, read_sections: [readFirst]}, review]);

  // An earlier client can reschedule a retained block using any accepted UUID casing.
  const olderClientGroup = {...group, section_ids: [first.id.toUpperCase(), second.id], minutes: 19};
  const rescheduled = await update(readerVersion(firstWrite), [olderClientGroup, review]);
  const partiallyRead = [{...olderClientGroup, read_sections: [readFirst]}, review];
  assert.deepEqual(await blocks(), partiallyRead);
  const stale = await update(readerVersion(firstWrite), [{...group, read_sections: [readSecond]}, review]);
  assert.equal(stale.status, 'conflict');
  assert.deepEqual(await blocks(), partiallyRead);

  const finished = [{...olderClientGroup, state: 'done', read_sections: [readFirst, readSecond]}, review];
  const finish = readerCommand('reader_plans', 'update', book, readerVersion(rescheduled), {id}, {blocks: finished});
  const receipt = await f.call(owner, finish);
  assert.deepEqual(await f.call(owner, finish), receipt);
  assert.deepEqual(await blocks(), finished);
  const undone = await f.undo(owner, receipt.actionNo);
  assert.deepEqual(await blocks(), partiallyRead);
  assert.deepEqual(await f.call(owner, finish), receipt);
  assert.deepEqual(await blocks(), partiallyRead);
  await f.undo(owner, undone.as);
  assert.deepEqual(await blocks(), finished);

  for (const read_sections of [null, readFirst, [readFirst, readFirst],
    [readFirst, {...readFirst, section_id: first.id.toUpperCase()}],
    [{...readFirst, layer: 'other'}], [{...readFirst, section_id: unrelated.id}], [{...readFirst, note: 'unexpected'}]]) {
    await assert.rejects(update(readerVersion(receipt), [{...group, read_sections}, review]), {code: '22023'});
  }
  const narrowed = {...olderClientGroup, section_ids: [second.id]};
  const changed = await update(readerVersion(receipt), [narrowed, review]);
  assert.deepEqual(await blocks(), [{...narrowed, read_sections: [readSecond]}, review]);
  await update(readerVersion(changed), [{...narrowed, read_sections: []}, review]);
  assert.deepEqual(await blocks(), [{...narrowed, read_sections: []}, review]);

  const linked = await write('reader_checks', 'create', 0, {}, {
    plan_id: id, block_id: group.id, questions: [question()],
  });
  const checkId = linked.changed[0].id;
  const checkTarget = {check_id: checkId, question_id: 'q1'};
  await write('reader_check_answers', 'answer', 0, checkTarget, {answer: 'a'});
  const reread = await update(linked.changed[1].version, [{...narrowed, read_sections: [readSecond]}, review]);
  const retained = await update(readerVersion(reread), [narrowed, review]);
  const checkedBlock = {...narrowed, read_sections: [readSecond], check_id: checkId};
  assert.deepEqual(await blocks(), [checkedBlock, review]);
  const answers = () => f.q('select answer from public.reader_check_answers where user_id=$1 and check_id=$2', [owner, checkId]);
  assert.deepEqual(await answers(), [{answer: 'a'}]);
  const removed = await update(readerVersion(retained), [review]);
  assert.deepEqual(await blocks(), [review]);
  assert.deepEqual(await answers(), []);
  await f.undo(owner, removed.actionNo);
  assert.deepEqual(await blocks(), [checkedBlock, review]);
  assert.deepEqual(await answers(), [{answer: 'a'}]);

  console.log('PASS durable block reading evidence, old clients, validation, check linkage, receipts and Undo');
} finally {await f.db.close();}
