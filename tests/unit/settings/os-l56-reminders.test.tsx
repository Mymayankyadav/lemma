import {act} from 'react';
import {createRoot, type Root} from 'react-dom/client';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {ReminderLists} from '../../../src/features/settings/v7/SettingsLists';
import type {Settings} from '../../../src/data/types';
import {SnackbarProvider} from '../../../src/ui/v8';

const mocks = vi.hoisted(() => ({write: vi.fn(), flag: true, requestPermission: vi.fn()}));
vi.mock('../../../src/data/hooks', () => ({useUpdateSettings: () => ({mutateAsync: mocks.write, isPending: false})}));
vi.mock('../../../src/flags', () => ({isFlagOn: (flag: string) => flag === 'v8Look' && mocks.flag}));
vi.mock('../../../src/platform/native', () => ({isNative: () => false}));
vi.mock('../../../src/platform/permissions', () => ({requestNotificationPermission: mocks.requestPermission}));

const settings = {timeZone: 'UTC', notify: {
  enabled: false, mode: 'off', quiet: {start: '22:00', end: '07:00'},
  kinds: {due: true, deadline: true}, digest: {weekday: 2, time: '10:00'}, future: {keep: true},
}} as unknown as Settings;
let host: HTMLDivElement, root: Root;
const findButton = (name: string) => [...host.querySelectorAll('button')].find(button =>
  (button.getAttribute('aria-label') ?? button.textContent?.trim()) === name)!;
const field = (id: string) => host.querySelector<HTMLInputElement | HTMLSelectElement>(`[data-setting-id="${id}"] input, [data-setting-id="${id}"] select`)!;

beforeEach(() => {
  Object.assign(globalThis, {IS_REACT_ACT_ENVIRONMENT: true});
  mocks.flag = true;mocks.write.mockReset().mockResolvedValue(settings);mocks.requestPermission.mockReset().mockResolvedValue('granted');
  host = document.createElement('div');document.body.append(host);root = createRoot(host);
});
afterEach(async () => {await act(async () => root.unmount());host.remove();});

async function render(data = settings) {
  await act(async () => root.render(<SnackbarProvider><ReminderLists settings={data}/></SnackbarProvider>));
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

  it('keeps the flag-off reminders controls on the existing sheet flow', async () => {
    mocks.flag = false;
    await render();
    expect(host.querySelector('.v7-set-switch label')?.textContent).toBe('Reminders');
    expect(host.querySelector('.v7-set-switch input[role="switch"]')).not.toBeNull();
    expect(findButton('Allow reminders')).toBeUndefined();
    expect(host.querySelector('input[type="time"]')).toBeNull();
  });
});
