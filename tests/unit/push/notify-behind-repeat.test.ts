import {it} from 'vitest';
import assert from 'node:assert/strict';
import { noticePlan } from '../../../supabase/functions/push/notice.ts';
import { createNoticeAdapters, type NoticeDb } from '../../../supabase/functions/push/tick.ts';
import { decideNotifications } from '../../../supabase/functions/notify/rules.ts';

const overdue = { slug: 'algebra', project: 'Algebra', code: 'A1', dueOn: '2026-11-20' };
const legacyKey = 'behind:algebra:A1';
const atNoon = (day: string) => day + 'T12:00:00.000Z';

function facts(day: string, sent: Record<string, string>, dismissals = 0) {
  return {
    tz: 'UTC', today: day, late: [overdue],
    history: { lastByKey: sent, dismissStreak: { behind: dismissals } },
  };
}
const prefs = { quiet: { start: '00:00', end: '00:00' } };
function decide(day: string, sent: Record<string, string>, dismissals = 0) {
  const plan = noticePlan(facts(day, sent, dismissals), prefs, Date.parse(atNoon(day)));
  const result = decideNotifications(plan.candidates, plan.context).find(row => row.candidate.kind === 'behind');
  assert.ok(result);
  return result;
}

async function queueKey(day: string, sent: Record<string, string>) {
  let queued: string | undefined;
  const db: Pick<NoticeDb, 'facts' | 'prefs' | 'queue'> = {
    facts: async () => facts(day, sent),
    prefs: async () => prefs,
    queue: async (_owner, rows) => {
      assert.equal(rows.length, 1);
      queued = rows[0].key;
      return 1;
    },
  };
  const adapter = createNoticeAdapters(db as NoticeDb, { send: async () => 'sent' });
  const signal = new AbortController().signal;
  const loaded = await adapter.load('synthetic-owner', Date.parse(atNoon(day)), signal);
  await adapter.queue('synthetic-owner', decideNotifications(loaded.candidates, loaded.context), signal);
  assert.ok(queued);
  return queued;
}

it('a repeat overdue notification can be queued once after its cooldown', async () => {
  // Production keeps a unique (owner,key) for every durable queue row.
  const sent: Record<string, string> = { [legacyKey]: atNoon('2026-11-26') };
  assert.equal(decide('2026-12-02', sent).status, 'suppressed');
  const repeat = decide('2026-12-03', sent);
  assert.equal(repeat.status, 'send');
  const occurrence = await queueKey('2026-12-03', sent);
  assert.equal(Object.hasOwn(sent, occurrence), false, 'repeat must have its own durable queue identity');
  assert.equal(await queueKey('2026-12-03', sent), occurrence, 'concurrent ticks share the occurrence key');
  assert.equal(await queueKey('2026-12-04', sent), occurrence, 'a pending repeat keeps its key across midnight');
  const held = noticePlan({...facts('2026-12-03', sent), holds: {[legacyKey]: atNoon('2026-12-04')}},
    prefs, Date.parse(atNoon('2026-12-03')));
  assert.equal(held.candidates.some(row => row.kind === 'behind'), false, 'the original scope still holds a repeat');

  sent[occurrence] = atNoon('2026-12-03');
  assert.equal(decide('2026-12-03', sent).status, 'suppressed');
  assert.equal(decide('2026-12-09', sent).status, 'suppressed');
  const next = decide('2026-12-10', sent);
  assert.equal(next.status, 'send');
  assert.equal(Object.hasOwn(sent, await queueKey('2026-12-10', sent)), false);
  assert.equal(decide('2026-12-10', sent, 3).status, 'suppressed');
  assert.equal(decide('2026-12-17', sent, 3).status, 'send');
});
