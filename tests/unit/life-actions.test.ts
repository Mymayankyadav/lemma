// @vitest-environment jsdom

import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {publishAuth} from '../../src/data/authBoundary';
import {saveLifeAction} from '../../src/data/life/createAction';
import {getLifeMail, listActivity, listMail, type MailMessage} from '../../src/data/life/feed';
import {lifeActionDraft, lifeHttpUrl} from '../../src/data/life/prefill';
import {applyLifeRowAction, nextLifeSnooze} from '../../src/data/life/rowActions';
import {createDemoStudyApi} from '../../src/data/study/demo';
import {createDemoTaskApi} from '../../src/data/tasks/demo';
import {indexGmail} from '../../supabase/functions/life-sync/providers';

const {mockRpc, mockFrom, query} = vi.hoisted(() => {
  const query = {
    select: vi.fn().mockReturnThis(), eq: vi.fn().mockReturnThis(), or: vi.fn().mockReturnThis(),
    not: vi.fn().mockReturnThis(), in: vi.fn().mockReturnThis(), order: vi.fn().mockReturnThis(), ilike: vi.fn().mockReturnThis(),
    range: vi.fn(), maybeSingle: vi.fn(),
  };
  return {mockRpc: vi.fn(), mockFrom: vi.fn(() => query), query};
});
vi.mock('../../src/data/live/client', () => ({liveClient: () => ({rpc: mockRpc, from: mockFrom})}));

const now = new Date('2026-11-10T12:00:00Z');
const mailRef = {kind: 'mail', id: 'deadline'} as const;
const activityRef = {kind: 'activity', id: 'seminar'} as const;
const ids = (rows: Array<{id: string}>) => rows.map(row => row.id);

beforeEach(() => {
  sessionStorage.clear();
  history.replaceState(null, '', '/?demo=1');
  vi.clearAllMocks();
  publishAuth(null);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('Life row triage', () => {
  it('hides a snoozed mail across reads until its exact time, includes it at the boundary and undoes a later snooze', async () => {
    vi.useFakeTimers({now});
    const until = '2026-11-11T08:00:00.000Z';
    const snooze = await applyLifeRowAction(true, mailRef, {type: 'snooze', until});
    expect(await getLifeMail(true, 'deadline')).toBeNull();
    expect(ids(await listMail(true, 'All', 0, true))).toEqual(['seminar', 'delivery']);
    expect(ids(await listMail(true, 'All', 0))).toContain('deadline');
    expect(await nextLifeSnooze(true)).toBe(until);

    vi.setSystemTime(Date.parse(until) - 1);
    expect(await getLifeMail(true, 'deadline')).toBeNull();
    vi.setSystemTime(until);
    expect(await getLifeMail(true, 'deadline')).toMatchObject({subject: 'Problem set 6'});
    expect(await nextLifeSnooze(true)).toBeNull();

    const later = await applyLifeRowAction(true, mailRef, {type: 'snooze', until: '2026-11-12T08:00:00.000Z'});
    await expect(snooze.undo()).rejects.toThrow('changed');
    expect(await getLifeMail(true, 'deadline')).toBeNull();
    await later.undo();
    expect(await nextLifeSnooze(true)).toBeNull();
    expect(await getLifeMail(true, 'deadline')).toMatchObject({id: 'deadline'});
    await snooze.undo();
    expect(JSON.parse(sessionStorage.getItem('lemma.demo.life-actions.default') ?? 'null')).toEqual({});
  });

  it('undoes Done and Dismiss on an Activity row and keeps the corresponding mail independent', async () => {
    const done = await applyLifeRowAction(true, activityRef, {type: 'done'});
    expect(ids(await listActivity(true, 'week', 0, 'UTC', true))).not.toContain('seminar');
    expect(ids(await listActivity(true, 'week', 0))).toContain('seminar');
    expect(await getLifeMail(true, 'seminar')).toMatchObject({id: 'seminar'});
    await done.undo();
    expect(ids(await listActivity(true, 'week', 0, 'UTC', true))).toContain('seminar');
    const dismiss = await applyLifeRowAction(true, activityRef, {type: 'dismiss'});
    expect(ids(await listActivity(true, 'week', 0, 'UTC', true))).not.toContain('seminar');
    await dismiss.undo();
    expect(ids(await listActivity(true, 'week', 0, 'UTC', true))).toContain('seminar');
  });

  it('undoes an active snooze and refuses a browser storage failure without hiding the row', async () => {
    vi.useFakeTimers({now});
    const snooze = await applyLifeRowAction(true, activityRef, {type: 'snooze', until: '2026-11-11T08:00:00Z'});
    expect(ids(await listActivity(true, 'week', 0, 'UTC', true))).not.toContain('seminar');
    await snooze.undo();
    expect(await nextLifeSnooze(true)).toBeNull();
    const write = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key, value) {
      if (key.includes('life-actions.')) throw new DOMException('Storage exhausted', 'QuotaExceededError');
      write.call(this, key, value);
    });
    await expect(applyLifeRowAction(true, activityRef, {type: 'done'})).rejects.toThrow('could not be saved');
    expect(ids(await listActivity(true, 'week', 0, 'UTC', true))).toContain('seminar');
  });

  it('keeps demo decisions scoped to a profile, including on Undo', async () => {
    const done = await applyLifeRowAction(true, mailRef, {type: 'done'});
    history.replaceState(null, '', '/?demo=stress');
    expect(await getLifeMail(true, 'deadline')).toMatchObject({id: 'deadline'});
    await expect(done.undo()).rejects.toThrow('account changed');
    history.replaceState(null, '', '/?demo=1');
    expect(await getLifeMail(true, 'deadline')).toBeNull();
    await done.undo();
  });

  it('uses owner-free live receipts, retries the same request after a lost acknowledgement, and fences Undo by account', async () => {
    publishAuth({id: 'signed-in-owner'});
    mockRpc.mockResolvedValueOnce({error: {message: 'Fetch failed'}, status: 0})
      .mockResolvedValueOnce({data: {status: 'applied', actionNo: 37}, error: null, status: 200})
      .mockResolvedValueOnce({data: true, error: null, status: 200});
    const ref = {kind: 'mail', id: '57010000-0000-4000-8000-000000000003'} as const;
    await expect(applyLifeRowAction(false, ref, {type: 'done'})).rejects.toThrow('before this change was confirmed');
    const done = await applyLifeRowAction(false, ref, {type: 'done'});
    expect(mockRpc.mock.calls[0]).toEqual(mockRpc.mock.calls[1]);
    expect(mockRpc.mock.calls[1]).toEqual(['life_triage_command', {p: {operationId: expect.any(String), ...ref, action: 'done'}}]);
    await done.undo();
    expect(mockRpc).toHaveBeenLastCalledWith('life_undo_triage', {p_action_no: 37});
    publishAuth({id: 'other-owner'});
    await expect(done.undo()).rejects.toThrow('account changed');
    expect(mockRpc).toHaveBeenCalledTimes(3);
  });

  it('projects normal Gmail mail records into delivery detail without changing the legacy activity kind', async () => {
    const indexed = indexGmail({id: 'mail-delivery', internalDate: String(Date.parse('2026-12-08T08:00:00Z')),
      payload: {headers: [{name: 'Subject', value: 'Notebook delivery'}]},
      snippet: 'On the way. Delivery to the mailroom. ETA: 10 Dec 2026.'}, new Date('2026-12-08T08:00:00Z'))!;
    expect(indexed.kind).toBe('mail');
    query.range.mockResolvedValueOnce({data: [{id: 'normal-gmail-delivery', subject: indexed.title, snippet: indexed.summary,
      received_at: '2026-12-08T08:00:00Z', activity_id: 'delivery-activity', activity_kind: indexed.kind,
      activity_title: indexed.title, activity_summary: indexed.summary, mail_kind: 'delivery'}], error: null});
    const [row] = await listMail(false, 'Deliveries', 0, true);
    expect(row.activity?.kind).toBe('mail');
    expect(row.mail_kind).toBe('delivery');
    expect(lifeActionDraft(row, 'UTC')).toMatchObject({date: '2026-12-10', place: 'the mailroom'});
    expect(query.in).toHaveBeenLastCalledWith('mail_kind', ['order', 'delivery']);
  });

  it('searches subject, snippet, sender and source before paging and treats SQL wildcard characters literally', async () => {
    expect(ids(await listMail(true, 'All', 0, true, 'topology'))).toEqual(['seminar']);
    expect(ids(await listMail(true, 'All', 0, true, 'not a matching subject'))).toEqual([]);
    query.range.mockResolvedValueOnce({data: [], error: null});
    await listMail(false, 'All', 30, true, '50%_done');
    expect(query.ilike).toHaveBeenLastCalledWith('search_text', '%50\\%\\_done%');
    expect(query.ilike.mock.invocationCallOrder.at(-1)).toBeLessThan(query.range.mock.invocationCallOrder.at(-1)!);
    expect(query.range).toHaveBeenLastCalledWith(30, 60);
  });

  it('reads due activity outside the normal date window and applies mail filters before paging', async () => {
    vi.useFakeTimers({now});
    const occurrence = '2026-10-20T10:00:00Z', returned = '2026-11-10T11:59:00Z';
    query.range.mockResolvedValueOnce({data: [{id: 'returned', kind: 'seminar', occurred_at: occurrence,
      snoozed_until: returned}], error: null}).mockResolvedValueOnce({data: [], error: null});
    const [activity] = await listActivity(false, 'week', 0, 'UTC', true);
    expect(activity).toMatchObject({id: 'returned', occurred_at: occurrence, snoozed_until: returned});
    expect(mockFrom).toHaveBeenLastCalledWith('life_activity_triage_v');
    expect(query.or).toHaveBeenLastCalledWith(expect.stringContaining(',snoozed_until.not.is.null'));
    expect(query.order).toHaveBeenCalledWith('snoozed_until', {ascending: false, nullsFirst: false});
    await listMail(false, 'Deliveries', 30, true);
    expect(mockFrom).toHaveBeenLastCalledWith('life_mail_triage_v');
    expect(query.in).toHaveBeenLastCalledWith('mail_kind', ['order', 'delivery']);
    expect(query.range).toHaveBeenLastCalledWith(30, 60);
    await expect(getLifeMail(false, 'malformed')).resolves.toBeNull();
    expect(mockFrom).toHaveBeenCalledTimes(2);

    query.maybeSingle.mockResolvedValueOnce({data: {snoozed_until: '2026-11-11T08:00:00Z'}, error: null});
    expect(await nextLifeSnooze(false)).toBe('2026-11-11T08:00:00Z');
    expect(mockFrom).toHaveBeenLastCalledWith('life_next_snooze_v');
  });
});

function fixture(kind: 'deadline' | 'delivery' | 'seminar', title: string, summary: string, details: Partial<NonNullable<MailMessage['activity']>> = {}): MailMessage {
  return {
    id: kind, subject: title, snippet: summary, received_at: '2026-11-10T07:16:00Z',
    source: {label: 'Gmail', kind: 'gmail'},
    activity: {id: 'activity-' + kind, kind, title, summary, occurred_at: '2026-11-11T23:22:00Z', ...details},
  };
}

const deadline = fixture('deadline', 'Problem set 6', 'Submission deadline · Course: Real Analysis', {
  schedule_precision: 'date', schedule_date: '2026-11-12', external_url: 'https://coursework.lemma.test/problem-set-6',
});
const delivery = fixture('delivery', 'Notebook delivery', 'On the way · Delivery to the mailroom · ETA: Thu 12 Nov. https://parcels.lemma.test/order/42');
const seminar = fixture('seminar', 'Algebraic topology seminar', 'Room 327. Reading: https://seminars.lemma.test/reading-list', {
  schedule_precision: 'exact', occurred_at: '2026-11-12T08:30:00Z',
});

describe('Life action prefill', () => {
  it('documents why masked numeric tracking references cannot identify a shipment', () => {
    const indexed = ['123456789012', '123456789013'].map(reference => indexGmail({
      id: 'parcel-' + reference, internalDate: String(now.getTime()),
      payload: {headers: [{name: 'Subject', value: 'Notebook parcel'}]},
      snippet: `Tracking number: ${reference}.`,
    }, now)!);
    expect(indexed.map(item => item.summary)).toEqual([
      'Tracking number: [phone or account number].',
      'Tracking number: [phone or account number].',
    ]);
    expect(indexed[0].key).not.toBe(indexed[1].key);
    expect(indexed[0].title).toBe(indexed[1].title);
  });

  it.each([
    'Tracking number: NB482X2.',
    'Tracking number: NB482X 2 boxes.',
    'Tracking number: NB482X 2 kg.',
    'Tracking: NB482X 12:30 PM.',
    'Tracking updated 12 Dec 2026.',
    'Tracking update 12 December 2026 at 14:00.',
    'Tracking number: NBOOK-482 163 was assigned.',
    'Tracking number: NBOOK-482 164 was delivered.',
    'Tracking number: NBOOK-482 163 for your records.',
    'Tracking number: NBOOK-482 164 for your records.',
    'Tracking: 2026-12-10 - In transit.',
    'Tracking: 2026-12-10 - Delivered.',
    'Tracking: NBOOK-482 200-gram package.',
  ])('preserves the real Gmail input for the shipment identity regression: %s', snippet => {
    const indexed = indexGmail({id: 'synthetic-tracking-prose', internalDate: String(now.getTime()),
      payload: {headers: [{name: 'Subject', value: 'Notebook parcel'}]}, snippet}, now)!;
    expect(indexed.summary).toBe(snippet);
  });

  it.each([
    ['Registration deadline', 'The materials are dated 2026-12-04 at 08:00. The deadline will be announced later.'],
    ['Seminar December 8, 2026 at 4 pm UTC', 'Seminar December 8, 2026 at 4 pm EST.'],
  ])('preserves the real Gmail indexer’s rejected schedule for %s', (subject, snippet) => {
    const observed = new Date('2026-12-08T08:00:00Z');
    const indexed = indexGmail({id: 'ambiguous-schedule', internalDate: String(observed.getTime()),
      payload: {headers: [{name: 'Subject', value: subject}]}, snippet}, observed)!;
    expect(indexed.event).toBeUndefined();
    expect(indexed.at).toBeUndefined();
    const message = fixture(indexed.kind as 'deadline' | 'seminar', indexed.title, indexed.summary!, {schedule_precision: 'unknown'});
    expect(lifeActionDraft(message, 'UTC')).toMatchObject({title: indexed.title, date: '', time: ''});
  });

  it.each([
    ['https://parcels.lemma.test/123456789012', ''],
    ['https://parcels.lemma.test/123456789012 or https://parcels.lemma.test/lookup', 'https://parcels.lemma.test/lookup'],
    ['https://parcels.lemma.test/track?email=person@example.test&id=AB12', ''],
    ['https://parcels.lemma.test/track?email=person@example.test&id=AB12 or https://parcels.lemma.test/lookup', 'https://parcels.lemma.test/lookup'],
  ])('does not prefill a URL damaged by the Gmail redactor: %s', (links, expected) => {
    const indexed = indexGmail({id: 'redacted-tracking', internalDate: String(now.getTime()),
      payload: {headers: [{name: 'Subject', value: 'Notebook delivery'}]}, snippet: 'Track your parcel: ' + links}, now);
    expect(indexed!.summary).toMatch(/\[(?:phone or account number|address)\]/);
    expect(indexed!.summary).not.toMatch(/123456789012|person@example\.test/);
    const mail = fixture('delivery', indexed!.title, indexed!.summary!);
    expect(lifeActionDraft(mail, 'UTC').link).toBe(expected);
  });

  it('preserves a deadline civil date across time zones and keeps the other draft fields', () => {
    const expected = {title: 'Problem set 6', date: '2026-11-12', time: '', place: 'Real Analysis',
      link: 'https://coursework.lemma.test/problem-set-6', durationMinutes: 15};
    expect(lifeActionDraft(deadline, 'Pacific/Honolulu')).toEqual(expected);
    expect(lifeActionDraft(deadline, 'Pacific/Kiritimati')).toEqual(expected);
  });

  it('extracts a mailroom and an ETA without borrowing the delivery observation time', () => {
    expect(lifeActionDraft(delivery, 'America/New_York')).toEqual({title: 'Notebook delivery',
      date: '2026-11-12', time: '', place: 'the mailroom', link: 'https://parcels.lemma.test/order/42', durationMinutes: 60});
  });

  it('renders an exact seminar instant in the owner zone with its room and reading link', () => {
    expect(lifeActionDraft(seminar, 'Asia/Kolkata')).toEqual({
      title: 'Algebraic topology seminar', date: '2026-11-12', time: '14:00', place: 'Room 327',
      link: 'https://seminars.lemma.test/reading-list', durationMinutes: 60, exactAt: '2026-11-12T08:30:00.000Z',
    });
  });

  it('leaves unconfirmed times empty and does not mistake unrelated dates for due dates', () => {
    const uncertain = fixture('seminar', 'Visiting lecture', 'Seminar on 12 Nov 2026 at 2 PM IST', {schedule_precision: 'unknown'});
    expect(lifeActionDraft(uncertain, 'Asia/Kolkata')).toMatchObject({date: '', time: ''});
    const exactText = fixture('seminar', 'Visiting lecture', 'Seminar on 2026-11-12 at 14:00 UTC+05:30');
    expect(lifeActionDraft(exactText, 'Europe/London')).toMatchObject({date: '2026-11-12', time: '08:30'});
    const conflicting = fixture('deadline', 'Different notices', 'Due 2026-11-12 or 2026-11-13', {schedule_precision: 'unknown'});
    expect(lifeActionDraft(conflicting, 'UTC')).toMatchObject({date: '', time: ''});
    const ordinary = {...deadline, activity: null, subject: 'Order receipt', snippet: 'Sent on 2026-11-10 at 08:00.'};
    expect(lifeActionDraft(ordinary, 'UTC')).toMatchObject({date: '', time: ''});
  });

  it.each(['javascript:alert(1)', 'https://user@domain.test/', 'https://@domain.test/', 'https:\\\\domain.test',
    'https://domain.test/a b', 'https://domain.test/\tbad', '//domain.test/'])('rejects a malformed or deceptive link %s', link => {
    expect(lifeHttpUrl(link)).toBe('');
  });
  it('returns the canonical host path for valid links', () => {
    expect(lifeHttpUrl('https://Coursework.Lemma.Test:443/a')).toBe('https://coursework.lemma.test/a');
  });
});

describe('Life action creation', () => {
  it('creates the real task with its civil due date, place and link and removes the exact created task on Undo', async () => {
    const saved = await saveLifeAction('task', lifeActionDraft(deadline, 'Pacific/Honolulu'), 'Pacific/Honolulu');
    const api = createDemoTaskApi();
    const record = (await api.listTasks()).items.find(task => task.title === 'Problem set 6');
    expect(record).toMatchObject({title: 'Problem set 6', body: 'Real Analysis\nhttps://coursework.lemma.test/problem-set-6',
      due: {kind: 'date', date: '2026-11-12'}});
    await saved.undo();
    expect(await createDemoTaskApi().getTask(record!.id)).toBeNull();
  });

  it('refuses task creation Undo when the first read already includes a later edit', async () => {
    history.replaceState(null, '', '/?demo=0');
    publishAuth({id: 'signed-in-owner'});
    const id = '57010000-0000-4000-8000-000000000003';
    mockRpc.mockResolvedValueOnce({data: {status: 'ok', changed: [{id, version: 1}]}, error: null})
      .mockImplementationOnce(async (_name, {p}) => ({error: null, data: p.expectedVersion === 2
        ? {status: 'ok', changed: [{id, version: 3}]}
        : {status: 'conflict', conflict: {currentVersion: 2}}}));
    query.maybeSingle.mockResolvedValueOnce({data: {id, title: 'Edited elsewhere', version: 2}, error: null});

    const saved = await saveLifeAction('task', lifeActionDraft(deadline, 'UTC'), 'UTC');
    await expect(saved.undo()).rejects.toThrow('Task version conflict');
    expect(mockRpc).toHaveBeenLastCalledWith('task_command', {p: expect.objectContaining({
      operation: 'delete', target: {id}, expectedVersion: 1,
    })});
  });

  it('preserves a second daylight-saving fold instant and saves calendar details alongside the created block', async () => {
    const fold = {...seminar, activity: {...seminar.activity!, occurred_at: '2026-11-01T06:30:00Z'}};
    const draft = lifeActionDraft(fold, 'America/New_York');
    expect(draft).toMatchObject({date: '2026-11-01', time: '01:30'});
    const receipt = await saveLifeAction('calendar', draft, 'America/New_York');
    const range = {start: '2026-11-01T06:00:00Z', end: '2026-11-01T09:00:00Z'};
    const [record] = (await createDemoStudyApi().listCalendarBlocks(range)).filter(row => row.title === draft.title);
    expect(record).toMatchObject({startsAt: '2026-11-01T06:30:00.000Z', endsAt: '2026-11-01T07:30:00.000Z',
      timeZone: 'America/New_York', kind: 'busy'});
    expect(JSON.parse(sessionStorage.getItem('lemma.demo.life-calendar.default') ?? '{}')[record.id])
      .toEqual({place: draft.place, link: draft.link});
    await receipt.undo();
    expect((await createDemoStudyApi().listCalendarBlocks(range)).some(row => row.id === record.id)).toBe(false);
  });

  it('requires a real Calendar time when prefill found only a date', async () => {
    await expect(saveLifeAction('calendar', lifeActionDraft(deadline, 'UTC'), 'UTC')).rejects.toThrow('valid date and time');
  });
});
