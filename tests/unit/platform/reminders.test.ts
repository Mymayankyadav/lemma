import {describe, expect, it, vi} from 'vitest';
import type {TaskApi, TaskRecord} from '../../../src/data/tasks';
import type {CalendarBlockRecord} from '../../../src/data/study/contract';
import type {PendingReminderAction} from '../../../src/platform/bridge';
import {canFinishReminder, morningTimes, planReminderSchedule, planReminders, replayReminderActions,
  type ReminderInput} from '../../../src/platform/reminders';

const now = Date.parse('2026-12-23T02:00:00Z');
const task: TaskRecord = {
  id: 'task-1', version: 4, title: 'Call the library', body: '', status: 'backlog', completedAt: null,
  due: {kind: 'none'}, remindAt: '2026-12-23T11:30:00Z', estimateMinutes: 10, priority: 'normal',
  position: 0, createdAt: '2026-12-20T03:20:00Z', updatedAt: '2026-12-21T03:20:00Z',
};
const block: CalendarBlockRecord = {
  id: 'b', title: 'Read', startsAt: '2026-12-23T05:00:00Z', endsAt: '2026-12-23T05:30:00Z',
  status: 'planned', kind: 'study', timeZone: 'Asia/Kolkata', version: 1,
};
const input: ReminderInput = {
  prefs: {enabled: true, mode: 'daily'}, due: 0, blocks: [], chosen: [task], now,
  zone: 'Asia/Kolkata', clock24h: false,
};

describe('chosen task reminders', () => {
  it('uses the original task title, a private lock screen and a task link for an older app', () => {
    const route = '/?view=thing&kind=task&id=task-1';
    const {items, schedule} = planReminderSchedule(input);
    expect(items).toEqual([{
      id: 'chosen:task-1', kind: 'chosen', taskId: task.id, version: 4, channel: 'calendar',
      at: Date.parse(task.remindAt!), title: task.title, body: 'You asked for this.', route,
      publicTitle: 'A reminder from Lemma',
      actions: [{id: 'open', label: 'Open', route}, {id: 'later', label: 'In an hour'}],
    }]);
    expect(schedule.candidates).toEqual(items);
  });

  it('requires both phone calls before offering Done', () => {
    expect(canFinishReminder([])).toBe(false);
    expect(canFinishReminder(['remindersPending'])).toBe(false);
    expect(canFinishReminder(['remindersAck'])).toBe(false);
    expect(canFinishReminder(['remindersPending', 'remindersAck'])).toBe(true);
  });

  it('offers Done only with an explicit task_done capability in the owner queue response', async () => {
    const methods = ['remindersPending', 'remindersAck'];
    const api = {getTask: vi.fn<TaskApi['getTask']>(), updateTask: vi.fn<TaskApi['updateTask']>()};
    const native = {
      remindersPending: async () => ({actions: [], supportedActions: ['later', 'task_done']}),
      remindersAck: vi.fn(async () => {}),
    };
    const support = await replayReminderActions(native, api, () => true);
    const [alarm] = planReminders({...input, phone: {methods, ...support}});
    expect(alarm.actions).toEqual([{id: 'task_done', label: 'Done'}, {id: 'later', label: 'In an hour'}]);
    expect(alarm).toMatchObject({taskId: task.id, version: task.version});
  });

  it('still opens the task for incomplete or unreported action support', () => {
    const methods = ['remindersPending', 'remindersAck'];
    for (const phone of [{methods}, {methods, supportedActions: ['open', 'later']},
      {methods: ['remindersPending'], supportedActions: ['task_done']},
      {methods: ['remindersAck'], supportedActions: ['task_done']}]) {
      const [alarm] = planReminders({...input, phone});
      expect(alarm.actions[0]).toEqual({id: 'open', label: 'Open', route: alarm.route});
    }
  });

  it('moves the same alarm on an edit and removes it when cleared, expired or closed', () => {
    const remindAt = '2026-12-25T15:00:00Z';
    const moved = planReminders({...input, chosen: [{...task, status: 'in_progress', version: 5, remindAt}]});
    expect(moved).toMatchObject([{id: 'chosen:task-1', version: 5, at: Date.parse(remindAt)}]);
    for (const patch of [{status: 'completed'}, {status: 'cancelled'}, {remindAt: null},
      {remindAt: new Date(now).toISOString()}, {remindAt: 'invalid'}] satisfies Partial<TaskRecord>[]) {
      expect(planReminders({...input, chosen: [{...task, ...patch}]})).toEqual([]);
    }
    expect(planReminders({...input, prefs: {enabled: false}})).toEqual([]);
    expect(planReminders({...input, prefs: {enabled: true, mode: 'off'}})).toEqual([]);
  });

  it('does not count chosen reminders against the ordinary daily allowance in either order', () => {
    const chosen = [task, {...task, id: 'early', remindAt: '2026-12-23T03:00:00Z'}];
    const {items, schedule} = planReminderSchedule({...input, chosen, blocks: [block, {...block, id: 'c'}],
      prefs: {enabled: true, maxPerDay: 1, kinds: {plan: true}}});
    expect(items.map(row => row.id)).toEqual(['chosen:early', 'block:b', 'chosen:task-1']);
    expect(schedule.maxPerDay).toBe(1);
    expect(schedule.candidates).toHaveLength(4);
  });

  it('moves an alarm past quiet hours, even when reread after its original time', () => {
    const shifted = planReminders({...input, now: Date.parse('2026-12-23T12:00:00Z'),
      prefs: {enabled: true, quiet: {start: '16:00', end: '18:00'}}});
    expect(shifted[0].at).toBe(Date.parse('2026-12-23T12:30:00Z'));
    const overnight = planReminders({...input, prefs: {enabled: true, quiet: {start: '17:00', end: '07:00'}}});
    expect(overnight[0].at).toBe(Date.parse('2026-12-24T01:30:00Z'));
  });

  it.each([
    ['2026-03-08T06:45:00Z', '02:30', '2026-03-08T07:00:00Z'],
    ['2026-11-01T06:05:00Z', '01:30', '2026-11-01T06:30:00Z'],
  ])('ends quiet hours in local wall time across a clock change on %s', (remindAt, end, expected) => {
    const items = planReminders({...input, zone: 'America/New_York', now: Date.parse(remindAt) - 60000,
      chosen: [{...task, remindAt}], prefs: {enabled: true, quiet: {start: '21:00', end}}});
    expect(items[0].at).toBe(Date.parse(expected));
  });

  it('keeps every reminder kind off a rest day and restores it on Undo', () => {
    const day = {...input, blocks: [block], due: 20, prefs: {enabled: true, kinds: {due: true, plan: true}}};
    const {items, schedule} = planReminderSchedule({...day, restDays: ['2026-12-23']});
    expect(items).toMatchObject([{id: 'due', at: Date.parse('2026-12-24T03:30:00Z')}]);
    expect(schedule.candidates).toEqual(items);
    expect(planReminders(day).map(row => row.id)).toEqual(['due', 'block:b', 'chosen:task-1']);
    expect(planReminders({...input, restDays: ['2026-12-24'],
      prefs: {enabled: true, quiet: {start: '17:00', end: '07:00'}}})).toEqual([]);
  });
});

describe('Done from the lock screen', () => {
  const action: PendingReminderAction = {id: 'pending-1', taskId: task.id, version: 3, at: now};
  function fixture(initial: TaskRecord | null, actions = [action]) {
    let row = initial;
    const native = {remindersPending: vi.fn(async () => ({actions})), remindersAck: vi.fn(async (_: {ids: string[]}) => {})};
    const getTask = vi.fn<TaskApi['getTask']>(async () => row);
    const updateTask = vi.fn<TaskApi['updateTask']>(async (_id, version) => {
      row = {...row!, status: 'completed', version: version + 1, completedAt: new Date(now).toISOString()};
      return {record: row, actionNo: 1};
    });
    const replay = (current = () => true) => replayReminderActions(native, {getTask, updateTask}, current);
    return {native, getTask, updateTask, replay};
  }

  it('ticks an edited but open task using its fresh version, then acknowledges once', async () => {
    const f = fixture({...task, status: 'in_progress'}, [action, action]);
    await f.replay();
    expect(f.updateTask).toHaveBeenCalledExactlyOnceWith(task.id, 4, {status: 'completed'});
    expect(f.native.remindersAck).toHaveBeenCalledExactlyOnceWith({ids: [action.id]});
    expect(f.updateTask.mock.invocationCallOrder[0]).toBeLessThan(f.native.remindersAck.mock.invocationCallOrder[0]);
  });

  it('can repeat the acknowledgement after a lost response without completing a task twice', async () => {
    const f = fixture(task);
    f.native.remindersAck.mockRejectedValueOnce(Error('disconnected'));
    await expect(f.replay()).rejects.toThrow('disconnected');
    await f.replay();
    expect(f.updateTask).toHaveBeenCalledOnce();
    expect(f.native.remindersAck).toHaveBeenCalledTimes(2);
  });

  it('acknowledges a deleted or closed task without changing it', async () => {
    for (const status of ['completed', 'cancelled', null] as const) {
      const f = fixture(status ? {...task, status} : null);
      await f.replay();
      expect(f.updateTask).not.toHaveBeenCalled();
      expect(f.native.remindersAck).toHaveBeenCalledOnce();
    }
  });

  it('leaves the pending entry in place while offline or when the snapshot is older', async () => {
    const f = fixture({...task, version: 2});
    await f.replay();
    expect(f.updateTask).not.toHaveBeenCalled();
    f.getTask.mockResolvedValueOnce(task);
    f.updateTask.mockRejectedValueOnce(Error('offline'));
    await expect(f.replay()).rejects.toThrow('offline');
    expect(f.native.remindersAck).not.toHaveBeenCalled();
  });

  it('stops if the owner changes while reading or writing', async () => {
    let active = true;
    const f = fixture(task);
    f.getTask.mockImplementationOnce(async () => {active = false; return task;});
    await f.replay(() => active);
    expect(f.updateTask).not.toHaveBeenCalled();
    active = true;
    f.updateTask.mockImplementationOnce(async () => {
      active = false;
      return {record: {...task, status: 'completed'}, actionNo: 9};
    });
    await f.replay(() => active);
    expect(f.native.remindersAck).not.toHaveBeenCalled();
  });
});

describe('two mornings in the owner’s time zone', () => {
  const morning = {on: true, ring: true, at: '07:30', short: false};
  const day = {...input, now: Date.parse('2026-12-23T01:30:00Z'), morning, chosen: []};

  const methods = ['remindersPending', 'remindersAck'];

  it('sends only two private morning cards after the owner-bound phone reports the kind', async () => {
    const api = {getTask: vi.fn<TaskApi['getTask']>(), updateTask: vi.fn<TaskApi['updateTask']>()};
    const native = {
      remindersPending: async () => ({actions: [], supportedKinds: ['morning']}),
      remindersAck: vi.fn(async () => {}),
    };
    const support = await replayReminderActions(native, api, () => true);
    const {items,schedule} = planReminderSchedule({...day,phone:{methods,...support}});
    expect(items).toEqual(morningTimes(day).map(({date,at}) => ({
      id:'morning:'+date, at, kind:'morning', channel:'digest', route:'/?view=morning',
      title:'Good morning', publicTitle:'Good morning', body:'Your day in a few lines.',
      actions:[{id:'open', label:'Open', route:'/?view=morning'}],
    })));
    expect(schedule.candidates).toEqual(items);
    expect(await replayReminderActions(native,api,() => false)).toBeUndefined();
  });

  it('installs no morning on an unknown phone or one supporting only task reminders', () => {
    for (const phone of [undefined, {methods}, {methods,supportedKinds:['chosen']},
      {methods,supportedActions:['task_done']}, {methods:[],supportedKinds:['morning']}]) {
      expect(planReminderSchedule({...day,phone}).schedule.candidates).toEqual([]);
    }
  });

  it('counts morning against the normal limit and keeps quiet and rest days empty', () => {
    const phone = {methods,supportedKinds:['morning']};
    const scheduled = {...day,phone,blocks:[block],prefs:{enabled:true,maxPerDay:1,kinds:{plan:true}}};
    expect(planReminders(scheduled).map(item=>item.id)).toEqual(['morning:2026-12-23','morning:2026-12-24']);
    expect(planReminders({...scheduled,restDays:['2026-12-23']}).map(item=>item.id)).toEqual(['morning:2026-12-24']);
    expect(planReminders({...day,phone,prefs:{enabled:true,quiet:{start:'22:00',end:'08:00'}}})).toEqual([]);
    expect(planReminders({...day,phone,morning:{...morning,on:false}})).toEqual([]);
  });

  it('plans today and tomorrow before the chosen hour, then the next two after it', () => {
    expect(morningTimes(day)).toEqual([
      {date: '2026-12-23', at: Date.parse('2026-12-23T02:00:00Z')},
      {date: '2026-12-24', at: Date.parse('2026-12-24T02:00:00Z')},
    ]);
    expect(morningTimes({...day, now}).map(item => item.date)).toEqual(['2026-12-24', '2026-12-25']);
    const changed = morningTimes({...day, morning: {...morning, at: '09:10'}});
    expect(changed[0].at).toBe(Date.parse('2026-12-23T03:40:00Z'));
  });

  it('uses civil time across both clock changes', () => {
    const split = (time: string) => {
      const [a, b] = morningTimes({...day, zone: 'America/New_York', now: Date.parse(time)});
      return (b.at - a.at)/3600000;
    };
    expect(split('2026-03-07T09:00:00Z')).toBe(23);
    expect(split('2026-10-31T09:00:00Z')).toBe(25);
  });

  it('requires both switches, a morning hour and enabled reminders', () => {
    for (const patch of [{on: false}, {ring: false}, {at: '12:00'}, {at: '06:61'}, {at: '7:30'}]) {
      expect(morningTimes({...day, morning: {...morning, ...patch}})).toEqual([]);
    }
    expect(morningTimes({...day, morning: undefined})).toEqual([]);
    expect(morningTimes({...day, prefs: {enabled: false}})).toEqual([]);
    expect(morningTimes({...day, prefs: {enabled: true, mode: 'off'}})).toEqual([]);
  });

  it('leaves out a quiet morning or a day of rest', () => {
    expect(morningTimes({...day, prefs: {enabled: true, quiet: {start: '22:00', end: '08:00'}}})).toEqual([]);
    expect(morningTimes({...day, restDays: ['2026-12-23']})).toEqual([
      {date: '2026-12-24', at: Date.parse('2026-12-24T02:00:00Z')},
    ]);
  });
});

describe('a temporary hold on all notifications',()=>{
  const atSix=Date.parse('2026-12-23T12:30:00Z');
  it('moves a chosen 5pm alarm to 6pm and restores the original time on Undo',()=>{
    const held=planReminderSchedule({...input,holdUntil:atSix});
    expect(held.items[0]).toMatchObject({id:'chosen:task-1',at:atSix});
    expect(held.schedule.candidates).toEqual(held.items);
    expect(planReminders(input)[0].at).toBe(Date.parse('2026-12-23T11:30:00Z'));
    expect(planReminders({...input,holdUntil:now-1})).toEqual(planReminders(input));
  });
  it('respects quiet hours and rest on the resumed day, skipping blocks that already ended',()=>{
    const quiet={start:'18:00',end:'07:00'};
    const day={...input,holdUntil:atSix,blocks:[block],prefs:{enabled:true,kinds:{plan:true},quiet}};
    expect(planReminders(day).map(item=>item.at)).toEqual([Date.parse('2026-12-24T01:30:00Z')]);
    expect(planReminderSchedule({...day,restDays:['2026-12-24']}).schedule.candidates).toEqual([]);
  });
  it('moves due and active block candidates before selecting for the daily limit',()=>{
    const resume=Date.parse('2026-12-23T05:10:00Z');
    const planned=planReminderSchedule({...input,due:12,blocks:[block],chosen:[],holdUntil:resume,
      prefs:{enabled:true,kinds:{plan:true,due:true},maxPerDay:1}});
    expect(planned.schedule.candidates.filter(item=>item.at===resume)).toHaveLength(2);
    expect(planned.items.filter(item=>item.at===resume)).toHaveLength(1);
  });
});
