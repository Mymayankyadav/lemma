import assert from 'node:assert/strict';
import {test} from 'node:test';
import {noticePlan} from '../../../supabase/functions/push/notice.ts';
import {decideNotifications} from '../../../supabase/functions/notify/rules.ts';

const scope = 'behind:algebra:CP1';
const original = '2026-11-26T12:00:00.000Z';
const queuedAt = '2026-12-03T12:00:00.000Z';
const failedKey = scope + ':after:' + Date.parse(original);
const failed = {id: '9007199254740993', key: failedKey, status: 'failed', createdAt: queuedAt};
const prefs = {quiet: {start: '00:00', end: '00:00'}, kinds: {behind: true}};

function at(iso, occurrence, sent = {[scope]: original}, dismissals = 0) {
  const plan = noticePlan({tz: 'UTC', today: iso.slice(0, 10),
    late: [{slug: 'algebra', project: 'Algebra', code: 'CP1', dueOn: '2026-11-20'}],
    history: {lastByKey: sent, dismissStreak: {behind: dismissals},
      behindOccurrences: occurrence ? {[scope]: occurrence} : {}},
  }, prefs, Date.parse(iso));
  const decision = decideNotifications(plan.candidates, plan.context).find(item => item.candidate.kind === 'behind');
  assert(decision);
  return {plan, decision};
}

test('a terminally failed weekly occurrence waits its interval, then gets a fresh durable key', () => {
  for (const iso of ['2026-12-03T12:00:01Z', '2026-12-10T11:59:59Z']) {
    const {decision} = at(iso, failed);
    assert.equal(decision.status, 'defer', 'failure does not reset the attempt budget on the next tick');
    assert.equal(decision.nextAt, Date.parse('2026-12-10T12:00:00Z'));
  }
  const {plan, decision} = at('2026-12-10T12:00:00Z', failed);
  assert.equal(decision.status, 'send');
  assert.notEqual(decision.candidate.key, failedKey, 'the queue must not collide with the terminal row');
  assert.equal(decision.candidate.key, scope + ':after-failure:' + failed.id);
  assert.equal(decision.candidate.lastSentAt, Date.parse(original), 'a failure is not a successful delivery');
  assert.equal(plan.context.sendsToday, 0);
  assert.equal(plan.display.get(decision.candidate.key).scope, scope);
});

test('an outstanding recovery retains its queue identity across midnight and later weeks', () => {
  const recoveryKey = at('2026-12-10T12:00:00Z', failed).decision.candidate.key;
  const pending = {...failed, id: '9007199254740994', key: recoveryKey, status: 'queued', createdAt: '2026-12-10T12:00:00Z'};
  for (const iso of ['2026-12-11T12:00:00Z', '2026-12-18T12:00:00Z']) {
    assert.equal(at(iso, pending).decision.candidate.key, recoveryKey);
  }
});

test('failed occurrences retain the fourteen-day dismissal cooldown and distinct bigint identities', () => {
  assert.equal(at('2026-12-10T12:00:00Z', failed, undefined, 3).decision.status, 'defer');
  assert.equal(at('2026-12-17T11:59:59Z', failed, undefined, 3).decision.status, 'defer');
  assert.equal(at('2026-12-17T12:00:00Z', failed, undefined, 3).decision.status, 'send');
  const firstKey = at('2026-12-10T12:00:00Z', failed).decision.candidate.key;
  const nextFailure = {...failed, id: '9007199254740994', key: firstKey};
  const nextKey = at('2026-12-10T12:00:00Z', nextFailure).decision.candidate.key;
  assert.notEqual(nextKey, firstKey, 'equal timestamps still progress to a distinct occurrence');
  assert.equal(nextKey, scope + ':after-failure:' + nextFailure.id);
});

test('a successful recovery resumes the ordinary weekly cadence, including a first-send failure', () => {
  const recoveredAt = '2026-12-10T12:00:00Z';
  const recoveryKey = at(recoveredAt, failed).decision.candidate.key;
  const sent = {[scope]: original, [recoveryKey]: recoveredAt};
  assert.equal(at('2026-12-17T11:59:59Z', undefined, sent).decision.status, 'suppressed');
  const following = at('2026-12-17T12:00:00Z', undefined, sent).decision;
  assert.equal(following.status, 'send');
  assert.equal(following.candidate.key, scope + ':after:' + Date.parse(recoveredAt));
  assert.equal(at('2026-12-04T12:00:00Z', {...failed, key: scope}, {}).decision.status, 'defer');
  assert.equal(at('2026-12-10T12:00:00Z', {...failed, key: scope}, {}).decision.status, 'send');
});
