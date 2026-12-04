import { describe, expect, it } from 'vitest';
import { noticePlan } from '../../../supabase/functions/push/notice';
import { decideNotifications } from '../../../supabase/functions/notify/rules';

const due = { key: 'money:bill:record:2026-12-01', reason: 'bill' as const, dueAt: '2026-12-01T11:00:00Z' };
const afternoon = Date.parse('2026-12-01T12:00:00Z');
const prefs = { quiet: { start: '22:00', end: '07:00' }, mode: 'as-happens', maxPerDay: 5 };

describe('Money reminders on the shared delivery rules', () => {
  it('uses generic lock-screen copy and an app-only link', () => {
    const plan = noticePlan({ tz: 'UTC', money: [due] }, prefs, afternoon);
    expect(plan.display.get(due.key)).toEqual({
      kind: 'deadline', title: 'Money reminder', body: 'Open Lemma to review a Money update.',
      url: '#/money/bills', actions: [{ action: 'open', title: 'Open', url: '#/money/bills' }],
    });
    expect(decideNotifications(plan.candidates, plan.context)[0]).toMatchObject({ status: 'send' });
  });

  it('obeys the global daily cap, quiet hours and deduplicated history', () => {
    const capped = noticePlan({ tz: 'UTC', money: [due], history: { sentToday: 5 } }, prefs, afternoon);
    expect(decideNotifications(capped.candidates, capped.context)[0]).toMatchObject({ status: 'suppressed', reason: 'cap' });
    const quiet = noticePlan({ tz: 'UTC', money: [due] }, prefs, Date.parse('2026-12-01T23:00:00Z'));
    expect(decideNotifications(quiet.candidates, quiet.context)[0]).toMatchObject({ status: 'defer', reason: 'quiet' });
    expect(noticePlan({ tz: 'UTC', money: [due], history: { lastByKey: { [due.key]: due.dueAt } } }, prefs, afternoon).candidates).toEqual([]);
  });
});
