import {it} from 'vitest';
import assert from 'node:assert/strict';
import { noticePlan, type NoticePrefs } from '../../../supabase/functions/push/notice.ts';
import { decideNotifications } from '../../../supabase/functions/notify/rules.ts';

const preferences: NoticePrefs = {
  mode: 'as-happens',
  quiet: { start: '00:00', end: '00:00' },
  kinds: { due: false, deadline: false, rhythm: true },
};

it('a rhythm reminder on a prior local date still enforces the 72-hour cooldown', () => {
  const sent = '2026-12-08T10:00:00.000Z';
  const history = {
    // Include an older rhythm reminder and an unrelated reminder to exercise selection.
    lastByKey: {
      'rhythm:2026-12-04': '2026-12-04T10:00:00.000Z',
      'rhythm:2026-12-08': sent,
      'due:2026-12-09': '2026-12-09T09:00:00.000Z',
    },
    lastSentAt: '2026-12-09T09:00:00.000Z',
  };
  for (const [iso, expected] of [
    ['2026-12-09T12:00:00.000Z', 'suppressed'],
    ['2026-12-11T09:59:00.000Z', 'suppressed'],
    ['2026-12-11T10:00:00.000Z', 'send'],
  ]) {
    const plan = noticePlan({
      tz: 'UTC', today: iso.slice(0, 10), quietDays: 4, due: { count: 11 },
      tomorrow: [{ slug: 'algebra', project: 'Algebra', code: 'A1', title: 'Rings' }],
      history,
    }, preferences, Date.parse(iso));
    const decision = decideNotifications(plan.candidates, plan.context).find(row => row.candidate.kind === 'rhythm');
    assert.equal(decision?.status, expected, iso);
    if (expected === 'suppressed') assert.equal(decision?.reason, 'frequency');
  }
});
