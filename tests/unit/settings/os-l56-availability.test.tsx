import {act} from 'react';
import {createRoot, type Root} from 'react-dom/client';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {afterEach, beforeEach, describe, expect, it} from 'vitest';
import {readWeekdayMinutes} from '../../../src/data/study-weekdays';
import type {Settings} from '../../../src/data/types';
import {WeekdayCapacitySettings} from '../../../src/features/settings/v8/WeekdayCapacitySettings';
import {SnackbarProvider} from '../../../src/ui/v8';

let host: HTMLDivElement, root: Root, cache: QueryClient;

beforeEach(() => {
  Object.assign(globalThis, {IS_REACT_ACT_ENVIRONMENT: true});
  sessionStorage.clear();window.history.replaceState({}, '', '/lemma/?demo=1');
  host = document.createElement('div');document.body.append(host);root = createRoot(host);
  cache = new QueryClient({defaultOptions: {queries: {retry: false, gcTime: 0}}});
});
afterEach(async () => {await act(async () => root.unmount());cache.clear();host.remove();sessionStorage.clear();});

function namedButton(name: string) {
  return [...host.querySelectorAll('button')].find(button => button.getAttribute('aria-label') === name || button.textContent === name);
}

describe('OS-L56 weekday capacity', () => {
  it('uses the daily minimum until configured, persists the new week and undoes the first edit back to the unconfigured state', async () => {
    const settings = {weekStart: 1, timeZone: 'UTC', rolloverHour: 4, planning: {daily_minimum_minutes: 30}} as Settings;
    await act(async () => root.render(<QueryClientProvider client={cache}><SnackbarProvider>
      <WeekdayCapacitySettings settings={settings} requested/>
    </SnackbarProvider></QueryClientProvider>));
    await expect.poll(() => namedButton('Increase Monday')?.disabled).toBe(false);
    const monday = () => host.querySelector('[data-setting-id="capacity-1"] output')?.textContent;
    expect(monday()).toBe('30');
    expect(await readWeekdayMinutes()).toBeNull();

    await act(async () => namedButton('Increase Monday')!.click());
    await expect.poll(() => namedButton('Undo')).toBeDefined();
    expect(await readWeekdayMinutes()).toEqual([30, 45, 30, 30, 30, 30, 30]);
    expect(monday()).toBe('45');

    await act(async () => namedButton('Undo')!.click());
    await expect.poll(readWeekdayMinutes).toBeNull();
    expect(monday()).toBe('30');
    expect(host.querySelector('[data-setting-id="weekly-capacity"]')?.textContent).toContain('Use daily minimum');
  });
});
