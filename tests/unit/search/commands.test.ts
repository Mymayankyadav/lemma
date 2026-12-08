import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getTaskApi, setTaskApiForTests } from '../../../src/data/tasks';
import { getQuickCaptureApi, setQuickCaptureApiForTests } from '../../../src/data/quick-captures';
import { getStudyApi, setStudyApiForTests } from '../../../src/data/study';
import { getPresetApi, setPresetApiForTests } from '../../../src/data/presets';
import { createDemoMoneyApi } from '../../../src/data/money/demo';
import { setMoneyApiForTests } from '../../../src/data/money/api';
import { publishAuth } from '../../../src/data/authBoundary';
import { previewSearchCommands, registerSearchCommand, runSearchCommand } from '../../../src/features/search/commands';
import { deadlinePreview } from '../../../src/features/search/commands/workspace';
import { getDeadlineApi } from '../../../src/data/deadlines';
import { advanceSkip, getRun, resumeRun } from '../../../src/features/review-run/v6/adapter';

function navigation() {
  let to = '/calendar';
  const getLocation = () => to;
  const navigate = vi.fn((location: string, _options?: { replace?: boolean }) => { to = location; });
  return { getLocation, navigate };
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  history.replaceState({}, '', '/?demo=1');
});
afterEach(() => {
  publishAuth(null);
  setTaskApiForTests(null);
  setQuickCaptureApiForTests(null);
  setStudyApiForTests(null);
  setPresetApiForTests(null);
  setMoneyApiForTests();
});

describe('command previews and reversible execution', () => {
  it('previews before writing and undoes a real task and note', async () => {
    const task = previewSearchCommands('/task Buy filter')[0];
    const note = previewSearchCommands('/note Warranty runs through June')[0];
    const taskExists = async () => (await getTaskApi().listTasks({ limit: 50 })).items.some(row => row.title === 'Buy filter');
    const noteExists = async () => (await getQuickCaptureApi().listOpen()).items.some(row => row.body === 'Warranty runs through June');
    expect(task).toMatchObject({ title: 'Add task', detail: 'Buy filter' });
    expect(note).toMatchObject({ title: 'Capture a note', detail: 'Warranty runs through June' });
    expect(await taskExists()).toBe(false);
    expect(await noteExists()).toBe(false);
    const addedTask = await runSearchCommand(task, navigation());
    const addedNote = await runSearchCommand(note, navigation());
    expect(await taskExists()).toBe(true);
    expect(await noteExists()).toBe(true);
    await Promise.all([addedTask.undo(), addedTask.undo(), addedNote.undo()]);
    expect(await taskExists()).toBe(false);
    expect(await noteExists()).toBe(false);
  });

  it('starts a timer for the previewed duration and discards it on Undo', async () => {
    const timer = previewSearchCommands('/timer 25')[0];
    const context = navigation();
    expect(timer).toMatchObject({ title: 'Start a 25-minute timer' });
    expect(await getStudyApi().activeStudyEntry()).toBeNull();
    const started = await runSearchCommand(timer, context);
    const active = await getStudyApi().activeStudyEntry();
    expect(active).toMatchObject({ status: 'running', mode: 'pomodoro', config: { focus_minutes: 25 } });
    expect(context.getLocation()).toBe('/focus');
    expect((await getPresetApi().getPreset(active!.presetId!))?.archivedAt).toBeTruthy();
    await started.undo();
    expect(await getStudyApi().activeStudyEntry()).toBeNull();
    expect(context.navigate).toHaveBeenLastCalledWith('/calendar', { replace: true });
  });

  it('logs a real expense and reverses it using the Money API', async () => {
    const api = createDemoMoneyApi();
    setMoneyApiForTests(api);
    const snapshot = await api.snapshot();
    const context = navigation();
    const log = previewSearchCommands('/log ₹250 lunch', { money: { enabled: true, locked: false, hidden: true, snapshot } })[0];
    expect(log).toMatchObject({ title: 'Log a spend · ₹ •••••', execute: expect.any(Function) });
    const result = await runSearchCommand(log, context);
    const entry = (await api.snapshot()).entries.find(row => row.merchantText === 'lunch' && row.status === 'posted');
    expect(entry).toMatchObject({ amountMinor: -25_000 });
    await result.undo();
    expect((await api.snapshot()).entries.find(row => row.id === entry?.id)?.status).toBe('reversed');
    expect(previewSearchCommands('/log ₹250 lunch', { money: { enabled: true, locked: true, snapshot } })[0].execute).toBeUndefined();
  });

  it('starts an actual review round and removes its untouched draft on Undo', async () => {
    const context = navigation();
    const result = await runSearchCommand(previewSearchCommands('/review')[0], context);
    const active = await resumeRun();
    expect(active?.items.length).toBeGreaterThan(0);
    expect(context.getLocation()).toBe(`/review/run?run=${active?.id}`);
    await result.undo();
    expect(await getRun(active!.id)).toBeNull();
    expect(await resumeRun()).toBeNull();
    expect(context.getLocation()).toBe('/calendar');
  });

  it('keeps review progress if the new round changed before Undo', async () => {
    const result = await runSearchCommand(previewSearchCommands('/review')[0], navigation());
    const active = (await resumeRun())!;
    const progressed = await advanceSkip(active, active.items[0].id, 'Card unavailable');
    await expect(result.undo()).rejects.toThrow('progress was kept');
    expect(await getRun(active.id)).toEqual(progressed);
  });

  it('opens the real Reader library and restores the prior page on Undo', async () => {
    history.replaceState({}, '', '/?demo=1&flags=reader');
    const context = navigation();
    const preview = previewSearchCommands('/read')[0];
    expect(preview).toMatchObject({ title: 'Resume reading' });
    const result = await runSearchCommand(preview, context);
    expect(context.getLocation()).toBe('/read');
    await result.undo();
    expect(context.getLocation()).toBe('/calendar');
  });

  it('routes settings commands and reverts navigation without replacing a newer page', async () => {
    const context = navigation();
    const settings = previewSearchCommands('/settings notifications')[0];
    expect(settings).toMatchObject({ title: 'Open Reminders settings' });
    const result = await runSearchCommand(settings, context);
    expect(context.getLocation()).toBe('/settings?section=reminders');
    await result.undo();
    expect(context.navigate).toHaveBeenLastCalledWith('/calendar', { replace: true });
    const second = await runSearchCommand(settings, context);
    context.navigate('/p/another');
    await second.undo();
    expect(context.getLocation()).toBe('/p/another');
  });

  it('turns a date answer into a civil deadline and removes it on Undo', async () => {
    const day = '2027-03-14';
    const previews = deadlinePreview(day, 'Sun, 14 Mar 2027');
    const result = await runSearchCommand(previews, navigation());
    const matches = async () => (await getDeadlineApi().listDeadlines({ limit: 50 })).items.filter(row => row.title === 'Deadline · Sun, 14 Mar 2027');
    expect((await matches())[0]).toMatchObject({ due: { kind: 'date', date: day } });
    await result.undo();
    expect(await matches()).toEqual([]);
  });

  it('registers feature commands without touching the parser and blocks stale-account Undo', async () => {
    history.replaceState({}, '', '/?demo=0');
    publishAuth({ id: 'search-owner-a' });
    const undo = vi.fn(async () => {});
    const unregister = registerSearchCommand({ name: 'example-feature', usage: '/example-feature topic', preview: detail => ({
      title: 'Example action', detail, execute: async () => ({ message: 'Action performed', undo }),
    }) });
    const preview = previewSearchCommands('/example-feature optics')[0];
    expect(preview).toMatchObject({ title: 'Example action', detail: 'optics' });
    const result = await runSearchCommand(preview, navigation());
    publishAuth({ id: 'search-owner-b' });
    await expect(result.undo()).rejects.toThrow('account changed');
    expect(undo).not.toHaveBeenCalled();
    unregister();
    expect(previewSearchCommands('/example-feature optics')).toEqual([]);
  });
});
