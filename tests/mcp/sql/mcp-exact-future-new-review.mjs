import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {openReaderDb} from './fixtures/reader.mjs'

// A-026: exact-card starts must obey the same explicit deferral as review_items.
const f = await openReaderDb(process.env.NOTIF_TEST_DATABASE_URL)
try {
  const {owner, project} = await f.student('exact-deferred')
  const command = envelope => f.as(owner, () => f.value(
    'select public.review_runs_command($1::jsonb) value', [JSON.stringify(envelope)]))
  const start = async cardId => command({
    operationId: randomUUID(), schemaVersion: 1, resource: 'review_runs', operation: 'start', target: {},
    patch: {filters: {includeNew: true, cardId}, selected_deck_ids: [], card_budget: 1,
      minute_budget: 1, scheduler_version: 'fsrs-5',
      settings_version: await f.value('select version value from settings where user_id=$1', [owner])},
  })
  const admitAndAbandon = async cardId => {
    const started = await start(cardId)
    assert.equal(started.status, 'ok')
    assert.equal(started.itemCount, 1)
    assert.equal(await f.value('select card_id value from review_run_items where run_id=$1', [started.run.id]), cardId)
    const ended = await command({operationId: randomUUID(), schemaVersion: 1, resource: 'review_runs',
      operation: 'abandon', target: {id: started.run.id}, expectedVersion: started.run.version, patch: {}})
    assert.equal(ended.run.status, 'abandoned')
  }
  for (const state of [0, 2]) {
    const [note] = await f.q("insert into notes(user_id,project_id,front,back,type) values($1,$2,$3,'A','basic') returning id,no",
      [owner, project, 'Exact card '+state])
    const [card] = await f.q("insert into cards(user_id,note_id,ord,state,due,reps) values($1,$2,1,$3,now()-interval '2 hours',$4) returning id",
      [owner, note.id, state, state === 0 ? 0 : 3])
    await admitAndAbandon(card.id)
    const schedule = async (operation, patch) => f.as(owner, () => f.value(
      'select public.card_schedule_command($1::jsonb) value', [JSON.stringify({
        operationId: randomUUID(), schemaVersion: 1, resource: 'card_schedule', operation,
        target: {noteNo: Number(note.no), ord: 1}, patch,
      })]))
    assert.equal((await schedule('reschedule', {due: '2037-08-01T12:00:00Z'})).status, 'ok')
    assert.equal(await f.value('select state value from cards where id=$1', [card.id]), state)
    const queued = await f.as(owner, () => f.q('select public.review_items($1,null,null,true,false) item', [['project:exact-deferred']]))
    assert(!queued.some(row => row.item.cardId === card.id))
    const before = await f.value('select count(*)::int value from review_runs where user_id=$1', [owner])
    await assert.rejects(() => start(card.id), /Requested review card is unavailable/,
      'An exact card ID must not bypass its explicitly deferred due date')
    assert.equal(await f.value('select count(*)::int value from review_runs where user_id=$1', [owner]), before,
      'A rejected exact-card start must not leave a review run')
    assert.equal((await schedule('reset', {})).status, 'ok')
    assert.equal(await f.value('select state value from cards where id=$1', [card.id]), 0)
    await admitAndAbandon(card.id)
  }
  console.log('PASS exact-card starts honor future rescheduling and admit reset-to-now cards')
} finally {
  await f.db.close()
}
