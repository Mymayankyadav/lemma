import {act} from 'react';
import {createRoot, type Root} from 'react-dom/client';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {ReminderLists} from '../../../src/features/settings/v7/SettingsLists';
import {mergeNotifyPrefs} from '../../../src/data/notify';
import type {CalendarBlockRecord} from '../../../src/data/study/contract';
import type {NotifyPrefs, Settings} from '../../../src/data/types';
import {planReminders} from '../../../src/platform/reminders';
import {SnackbarProvider} from '../../../src/ui/v8';

const mocks = vi.hoisted(() => ({write: vi.fn(), flag: true, native: false, server: false, requestPermission: vi.fn()}));
vi.mock('../../../src/data/hooks', () => ({useUpdateSettings: () => ({mutateAsync: mocks.write, isPending: false})}));
vi.mock('../../../src/data', async original => ({...await original<typeof import('../../../src/data')>(), getApi: () => ({updateSettings: mocks.write})}));
vi.mock('../../../src/flags', () => ({isFlagOn: (flag: string) => flag === 'v8Look' && mocks.flag}));
vi.mock('../../../src/platform/native', () => ({isNative: () => mocks.native}));
vi.mock('../../../src/platform/permissions', () => ({requestNotificationPermission: mocks.requestPermission}));
vi.mock('../../../src/platform/push', () => ({serverDelivers: () => mocks.server, requestTestNotice: vi.fn()}));

const settings = {timeZone: 'UTC', notify: {
  enabled: false, mode: 'off', quiet: {start: '22:00', end: '07:00'},
  kinds: {due: true, deadline: true}, digest: {weekday: 2, time: '10:00'}, future: {keep: true},
}} as unknown as Settings;
const eveningBlocks: CalendarBlockRecord[] = [21, 23].map(hour => ({id: `study-${hour}`, kind: 'study', title: 'Real analysis',
  startsAt: `2026-12-08T${hour}:00:00Z`, endsAt: `2026-12-08T${hour}:30:00Z`, timeZone: 'UTC', status: 'planned', version: 1}));
const evening = {due: 20, blocks: eveningBlocks, now: Date.parse('2026-12-08T20:00:00Z'), zone: 'UTC', clock24h: true};
let host: HTMLDivElement, root: Root, cache: QueryClient;
const findButton = (name: string) => [...host.querySelectorAll('button')].find(button =>
  (button.getAttribute('aria-label') ?? button.textContent?.trim()) === name)!;
const field = (id: string) => host.querySelector<HTMLInputElement | HTMLSelectElement>(`[data-setting-id="${id}"] input, [data-setting-id="${id}"] select`)!;

beforeEach(() => {
  Object.assign(globalThis, {IS_REACT_ACT_ENVIRONMENT: true});
  history.replaceState({}, '', '/lemma/?demo=1');
  mocks.flag = true;mocks.native = false;mocks.server = false;
  mocks.write.mockReset().mockResolvedValue(settings);mocks.requestPermission.mockReset().mockResolvedValue('granted');
  host = document.createElement('div');document.body.append(host);root = createRoot(host);
  cache = new QueryClient({defaultOptions: {queries: {retry: false}, mutations: {retry: false}}});
});
afterEach(async () => {await act(async () => root.unmount());host.remove();cache.clear();sessionStorage.clear();});

async function render(data = settings) {
  await act(async () => root.render(<QueryClientProvider client={cache}><SnackbarProvider><ReminderLists settings={data}/></SnackbarProvider></QueryClientProvider>));
}

describe('OS-L56 Reminders', () => {
  it('disables every schedule, kind, quiet-hours and digest control while off and re-disables them on Undo', async () => {
    await render();
    const dependents = ['reminder-schedule','preferred-study-time','due-threshold','quiet-hours-start','quiet-hours-end','digest-day','digest-time'];
    const dependentFields = dependents.map(field);
    const due = findButton('Cards due');
    const master = findButton('Allow reminders');
    expect(master.getAttribute('aria-checked')).toBe('false');
    expect(due.getAttribute('aria-checked')).toBe('true');
    expect(due.disabled).toBe(true);
    expect(dependentFields.every(control => control.disabled)).toBe(true);
    await act(async () => due.click());
    expect(mocks.write).not.toHaveBeenCalled();

    await act(async () => master.click());
    expect(mocks.write).toHaveBeenNthCalledWith(1, {notify: {enabled: true, mode: 'daily'}});
    expect(mocks.requestPermission).toHaveBeenCalledTimes(1);
    expect(dependentFields.every(control => !control.disabled)).toBe(true);
    expect(due.disabled).toBe(false);
    expect(field('reminder-schedule').value).toBe('daily');

    await act(async () => findButton('Undo').click());
    expect(mocks.write).toHaveBeenNthCalledWith(2, {notify: {enabled: false, mode: 'off'}});
    expect(dependentFields.every(control => control.disabled)).toBe(true);
    expect(due.disabled).toBe(true);
    const settingsLink = host.querySelector<HTMLButtonElement>('[data-setting-id="system-notification-settings"] button');
    expect(settingsLink?.disabled).toBe(false);
  });

  it('auto-saves a native quiet time field and restores only that field on Undo', async () => {
    await render({...settings, notify: {...settings.notify, enabled: true, mode: 'daily'}});
    const time = field('quiet-hours-start') as HTMLInputElement;
    expect(time.type).toBe('time');
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(time, '21:30');
      time.dispatchEvent(new Event('input', {bubbles: true}));
      time.dispatchEvent(new Event('change', {bubbles: true}));
    });
    expect(mocks.write).toHaveBeenNthCalledWith(1, {notify: {quiet: {start: '21:30'}}});
    expect(time.value).toBe('21:30');
    await act(async () => findButton('Undo').click());
    expect(mocks.write).toHaveBeenNthCalledWith(2, {notify: {quiet: {start: '22:00'}}});
    expect(time.value).toBe('22:00');
    expect(field('quiet-hours-end').value).toBe('07:00');
  });

  it('persists the displayed quiet hours on first enable and filters late native reminders without server delivery', async () => {
    mocks.native = true;
    let persisted: NotifyPrefs = {enabled: false, mode: 'off', studyTime: '23:00', kinds: {due: true, plan: true}};
    const before = {...settings, notify: persisted};
    mocks.write.mockImplementation(async ({notify}: {notify: NotifyPrefs}) => {
      persisted = mergeNotifyPrefs(persisted, notify);
      return {...settings, notify: persisted};
    });
    await render(before);
    expect(field('quiet-hours-start').value).toBe('22:00');
    await act(async () => findButton('Allow reminders').click());
    expect(mocks.write).toHaveBeenCalledExactlyOnceWith({notify: {enabled: true, mode: 'daily', quiet: {start: '22:00', end: '07:00'}}});
    const planned = planReminders({...evening, prefs: persisted, serverDue: false});
    expect(planned.map(item => item.id)).toEqual(['block:study-21']);
    await act(async () => findButton('Undo').click());
    expect(persisted.enabled).toBe(false);
    expect(persisted.quiet).toBeFalsy();
  });

  it.each([false, true])('shows the effective server range without writing settings (native: %s)', async native => {
    history.replaceState({}, '', '/lemma/?demo=0');
    mocks.native = native;
    mocks.server = native;
    const notify: NotifyPrefs = {enabled: true, mode: 'daily', kinds: {plan: true}};
    await render({...settings, notify});
    expect(field('quiet-hours-start').value).toBe('22:00');
    expect(field('quiet-hours-end').value).toBe('07:00');
    const quietHours = host.querySelector('[data-setting-id="quiet-hours"]');
    const note = native ? 'Server reminders pause during these hours. Change either time to apply quiet hours to time blocks on this phone.' :
      'Pause reminders during these hours.';
    expect(quietHours?.textContent).toContain(note);
    if (native) {
      const planned = planReminders({...evening, prefs: notify, serverDue: true});
      expect(planned.map(item => item.id)).toEqual(['block:study-21', 'block:study-23']);
    }
    expect(mocks.write).not.toHaveBeenCalled();
  });

  it('shows a server fallback for a null endpoint left by legacy Undo and preserves the saved time', async () => {
    const legacy = {...settings, notify: {enabled: true, mode: 'daily', quiet: {start: null, end: '06:30'}}} as unknown as Settings;
    await render(legacy);
    expect(field('quiet-hours-start').value).toBe('22:00');
    expect(field('quiet-hours-end').value).toBe('06:30');
    expect(mocks.write).not.toHaveBeenCalled();
  });

  it('shows no quiet hours for local Android schedules without a saved range', async () => {
    mocks.native = true;
    await render({...settings, notify: {enabled: true, mode: 'daily'}});
    expect(field('quiet-hours-start').value).toBe('');
    expect(field('quiet-hours-end').value).toBe('');
    expect(host.textContent).toContain('No quiet hours set.');
    expect(mocks.write).not.toHaveBeenCalled();
  });

  it('keeps the flag-off reminders controls on the existing sheet flow', async () => {
    mocks.flag = false;
    await render();
    expect(host.querySelector('.v7-set-switch label')?.textContent).toBe('Reminders');
    expect(host.querySelector('.v7-set-switch input[role="switch"]')).not.toBeNull();
    expect(findButton('Allow reminders')).toBeUndefined();
    expect(host.querySelector('input[type="time"]')).toBeNull();
  });
});
