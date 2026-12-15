import assert from 'node:assert/strict';
import {test} from 'node:test';
import {handlePush, MAX_ATTEMPTS} from '../../../supabase/functions/push/handler.ts';

// These worker regressions run with plain Node 22, even without a database.
// The two hunt SQL fixtures separately exercise the real command/outbox lifecycle.
const secret = 'timer-retry-fixture-secret'.repeat(2);
const row = (id, attempts = 0) => ({id, user_id: 'owner', entry_id: 'entry', entry_version: id, attempts});

function fixture(rows, outcomes = {A: 'sent', B: 'retry'}) {
  const queue = rows.map(value => ({...value}));
  const displayed = {A: 'entry', B: 'entry'};
  const deliveries = [], deleted = [];
  const db = {
    claim: async () => queue.filter(item => !item.status && item.attempts < MAX_ATTEMPTS)
      .map(item => ({...item, attempts: ++item.attempts})),
    entry: async () => null,
    intervals: async () => [],
    context: async () => ({title: 'Algebra', clock24h: true}),
    tokens: async () => Object.keys(outcomes).map(id => ({id, token: id})),
    deleteToken: async id => { deleted.push(id); delete outcomes[id]; },
    finish: async (ids, status) => {
      for (const item of queue) if (ids.includes(item.id)) item.status = status;
    },
  };
  const sender = {send: async (token, data) => {
    const result = outcomes[token];
    if (result instanceof Error) throw result;
    deliveries.push({token, data, result});
    if (result === 'sent') displayed[token] = data.op === 'clear' ? null : data.entryId;
    return result;
  }};
  const drain = async () => (await handlePush({method: 'POST', secret},
    {db, sender, secret, now: () => Date.UTC(2026, 11, 10, 9)})).body;
  return {queue, outcomes, displayed, deliveries, deleted, db, drain};
}

test('A-037: a transient second phone keeps the clear pending until its next attempt', async () => {
  const f = fixture([row(1)]);
  assert.deepEqual(await f.drain(), {sent: 0, skipped: 0, failed: 0, retry: 1});
  assert.equal(f.displayed.A, null);
  assert.equal(f.displayed.B, 'entry');
  assert.equal(f.queue[0].status, undefined);
  f.outcomes.B = 'sent';
  assert.deepEqual(await f.drain(), {sent: 1, skipped: 0, failed: 0, retry: 0});
  assert.equal(f.displayed.B, null, 'the second phone receives the clear after its transient error');
  assert.equal(f.queue[0].status, 'sent');
});

test('A-038: an older command exhausts only its own budget when a fresh clear is coalesced', async () => {
  const f = fixture([row(1, 2), row(2)], {B: 'retry'});
  assert.deepEqual(await f.drain(), {sent: 0, skipped: 0, failed: 1, retry: 1});
  assert.equal(f.queue[0].status, 'failed', 'an exhausted row finishes');
  assert.equal(f.queue[1].attempts, 1);
  assert.equal(f.queue[1].status, undefined, 'the newer clear keeps its own retry budget');
  f.outcomes.B = 'sent';
  assert.deepEqual(await f.drain(), {sent: 1, skipped: 0, failed: 0, retry: 0});
  assert.equal(f.displayed.B, null, 'the still-eligible clear reaches the phone');
  assert.equal(f.queue[1].status, 'sent');
});

test('A-038: a thrown transport error preserves the fresh row budget', async () => {
  const f = fixture([row(1, 2), row(2)], {B: new Error('transient transport failure')});
  assert.deepEqual(await f.drain(), {sent: 0, skipped: 0, failed: 1, retry: 1});
  assert.equal(f.queue[1].status, undefined);
  f.outcomes.B = 'sent';
  assert.equal((await f.drain()).sent, 1);
  assert.equal(f.displayed.B, null);
});

test('A-038: a thrown database read error preserves the fresh row budget', async () => {
  const f = fixture([row(1, 2), row(2)], {B: 'sent'});
  const tokens = f.db.tokens;
  f.db.tokens = async () => { throw new Error('transient token read failure'); };
  assert.deepEqual(await f.drain(), {sent: 0, skipped: 0, failed: 1, retry: 1});
  assert.equal(f.queue[1].status, undefined);
  f.db.tokens = tokens;
  assert.equal((await f.drain()).sent, 1);
  assert.equal(f.displayed.B, null);
});

test('controls: a gone token is retired and a successful final attempt is delivered', async () => {
  const f = fixture([row(1, 2), row(2)], {A: 'gone', B: 'sent'});
  assert.deepEqual(await f.drain(), {sent: 2, skipped: 0, failed: 0, retry: 0});
  assert.deepEqual(f.deleted, ['A']);
  assert(f.queue.every(item => item.status === 'sent'));
  assert.equal(f.displayed.B, null);
});

test('controls: every row receives three attempts, and permanent failures do not retry', async () => {
  const f = fixture([row(1)], {B: 'retry'});
  assert.equal((await f.drain()).retry, 1);
  assert.equal((await f.drain()).retry, 1);
  assert.deepEqual(await f.drain(), {sent: 0, skipped: 0, failed: 1, retry: 0});
  assert.equal(f.queue[0].attempts, MAX_ATTEMPTS);
  assert.deepEqual(await f.drain(), {sent: 0, skipped: 0, failed: 0, retry: 0});
  const permanent = fixture([row(1)], {B: 'failed'});
  assert.deepEqual(await permanent.drain(), {sent: 0, skipped: 0, failed: 1, retry: 0});
});

test('a failed completion write still accounts for an exhausted timer row', async () => {
  const f = fixture([row(1, 2)], {B: 'retry'});
  f.db.finish = async () => { throw new Error('completion write unavailable'); };
  assert.deepEqual(await f.drain(), {sent: 0, skipped: 0, failed: 1, retry: 0});
});

test('a failed completion write accounts for both spent and still-eligible timer rows once', async () => {
  const f = fixture([row(1, 2), row(2)], {B: 'retry'});
  f.db.finish = async () => { throw new Error('completion write unavailable'); };
  assert.deepEqual(await f.drain(), {sent: 0, skipped: 0, failed: 1, retry: 1});
});
