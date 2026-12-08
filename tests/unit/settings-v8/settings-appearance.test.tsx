import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {act, type ReactNode} from 'react';
import {createRoot, type Root} from 'react-dom/client';
import {MemoryRouter} from 'react-router';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {getApi} from '../../../src/data';
import {useSettings, useSubjects} from '../../../src/data/hooks';
import type {Settings} from '../../../src/data/types';
import {Appearance} from '../../../src/features/settings/v8/Appearance';
import {bootSettingsAppearance, refreshAppearancePreferences, SETTINGS_APPEARANCE_KEY} from '../../../src/features/settings/v8/appearancePreferences';
import SettingsV8 from '../../../src/features/settings/v8/SettingsV8';
import {Subjects} from '../../../src/features/settings/v8/Subjects';
import {MathInput, WritingAid} from '../../../src/features/settings/v8/TutorInput';
import {useTutorInputPreferences} from '../../../src/features/tutor/input/inputPreferences';
import {useWritingAidPreferences} from '../../../src/features/tutor/writingAid/preferences';
import {applyAppearance} from '../../../src/styles/appearance';
import {SnackbarProvider} from '../../../src/ui/v8';

const settings = {ui: {}} as Settings;
let host: HTMLDivElement, root: Root, cache: QueryClient;
let night = false;
const dark = Object.assign(new EventTarget(), {media: '(prefers-color-scheme: dark)'});
Object.defineProperty(dark, 'matches', {get: () => night});
const defaultMedia = Object.assign(new EventTarget(), {matches: false});

beforeEach(() => {
  Object.assign(globalThis, {IS_REACT_ACT_ENVIRONMENT: true});
  vi.stubGlobal('matchMedia', (query: string) => query === dark.media ? dark : defaultMedia);
  history.replaceState(null, '', '/?demo=1&flags=v7Shell,v8Look,writingAidSettings,proofAssistGhost');
  localStorage.clear();
  sessionStorage.clear();
  night = false;
  document.documentElement.setAttribute('data-v8', '');
  applyAppearance({mode: 'day', family: 'warm'});
  bootSettingsAppearance();
  refreshAppearancePreferences();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  cache = new QueryClient({defaultOptions: {queries: {retry: false}, mutations: {retry: false}}});
});

afterEach(async () => {
  await act(async () => root.unmount());
  cache.clear(); host.remove();
  localStorage.clear();
  refreshAppearancePreferences();
  document.documentElement.removeAttribute('data-v8');
  document.documentElement.removeAttribute('data-v7-reduce-effects');
  history.replaceState(null, '', '/');
});

async function render(children: ReactNode, route = '/settings') {
  await act(async () => root.render(<MemoryRouter initialEntries={[route]}><QueryClientProvider client={cache}>
    <SnackbarProvider>{children}</SnackbarProvider>
  </QueryClientProvider></MemoryRouter>));
}

async function seedSettingsQueries() {
  const api = getApi();
  const [data, subjects, styles] = await Promise.all([api.getSettings(), api.listSubjects(), api.listStyles()]);
  cache.setQueryData(['settings'], data);
  cache.setQueryData(['subjects'], subjects);
  cache.setQueryData(['styles'], styles);
  return subjects;
}

function bySetting(id: string) {
  const element = host.querySelector<HTMLElement>(`[data-setting-id="${id}"]`);
  expect(element, id).not.toBeNull();
  return element!;
}

function button(label: string) {
  const element = [...host.querySelectorAll('button')].find(control => control.getAttribute('aria-label') === label || control.textContent?.trim() === label);
  expect(element, label).toBeDefined();
  return element!;
}

async function click(label: string) {await act(async () => button(label).click());}

async function select(container: HTMLElement, value: string) {
  const control = container.querySelector<HTMLInputElement>(`input[value="${value}"]`);
  expect(control, value).not.toBeNull();
  await act(async () => control!.click());
}

async function type(control: HTMLInputElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(control, value);
    control.dispatchEvent(new Event('input', {bubbles: true}));
    control.dispatchEvent(new Event('change', {bubbles: true}));
  });
}

describe('Appearance', () => {
  it('stores independent day and night themes, previews an inactive choice, and follows System changes', async () => {
    await render(<Appearance settings={settings} />);
    await select(bySetting('day-colour-theme'), 'catppuccin-latte');
    expect(document.documentElement.dataset.colourTheme).toBe('catppuccin-latte');
    await select(bySetting('night-colour-theme'), 'warm-graphite-oled');
    expect(host.querySelector('[aria-label="Appearance preview"]')?.getAttribute('data-v8-theme')).toBe('warm-graphite-oled');
    expect(document.documentElement.dataset.colourTheme).toBe('catppuccin-latte');
    await select(bySetting('theme-mode'), 'auto');
    await act(async () => {night = true; dark.dispatchEvent(new Event('change'));});
    expect(document.documentElement.dataset.colourTheme).toBe('warm-graphite-oled');
    await act(async () => {night = false; dark.dispatchEvent(new Event('change'));});
    expect(document.documentElement.dataset.colourTheme).toBe('catppuccin-latte');
    expect(JSON.parse(localStorage.getItem(SETTINGS_APPEARANCE_KEY)!)).toMatchObject({mode: 'auto', dayTheme: 'catppuccin-latte', nightTheme: 'warm-graphite-oled'});
    await click('Undo');
    expect(document.documentElement.dataset.appearanceMode).toBe('day');
    expect(JSON.parse(localStorage.getItem(SETTINGS_APPEARANCE_KEY)!)).toMatchObject({dayTheme: 'catppuccin-latte', nightTheme: 'warm-graphite-oled'});
  });

  it('applies 200% text, high contrast, reduced motion, and the shared muted background with Undo', async () => {
    await render(<Appearance settings={settings} />);
    const range = bySetting('text-size').querySelector<HTMLInputElement>('input')!;
    expect(range.getAttribute('max')).toBe('200');
    await type(range, '200');
    expect(document.documentElement.style.getPropertyValue('--settings-text-size')).toBe('200%');
    expect(range.getAttribute('aria-valuetext')).toBe('200%');
    await click('Undo');
    expect(range.getAttribute('aria-valuetext')).toBe('100%');
    expect(document.documentElement.style.getPropertyValue('--settings-text-size')).toBe('');

    await click('High contrast');
    expect(document.documentElement.dataset.contrast).toBe('high');
    await click('Undo');
    expect(document.documentElement.dataset.contrast).toBeUndefined();

    await click('Reduce effects and motion');
    expect(document.documentElement.hasAttribute('data-v7-reduce-effects')).toBe(true);
    await click('Undo');
    expect(document.documentElement.hasAttribute('data-v7-reduce-effects')).toBe(false);

    const muted = button('Muted background').getAttribute('aria-checked') === 'true';
    await click('Muted background');
    expect(document.documentElement.hasAttribute('data-v8-muted')).toBe(!muted);
    await click('Undo');
    expect(document.documentElement.hasAttribute('data-v8-muted')).toBe(muted);
  });

  it('restores the legacy theme and text when v8 is disabled after editing', async () => {
    await render(<Appearance settings={settings} />);
    await select(bySetting('night-colour-theme'), 'catppuccin-latte-dark-oled');
    await select(bySetting('theme-mode'), 'night');
    await click('High contrast');
    expect(document.documentElement.dataset.colourTheme).toBe('catppuccin-latte-dark-oled');
    history.replaceState(null, '', '/?demo=1&flags=v7Shell,-v8Look');
    document.documentElement.removeAttribute('data-v8');
    await act(async () => refreshAppearancePreferences());
    expect(document.documentElement.dataset.colourTheme).toBe('warm-paper');
    expect(document.documentElement.dataset.contrast).toBeUndefined();
  });
});

describe('Settings navigation and local preferences', () => {
  it('searches by a synonym and highlights the real destination control', async () => {
    await seedSettingsQueries();
    await render(<SettingsV8 beta={false} />);
    const field = host.querySelector<HTMLInputElement>('input[type="search"]')!;
    await type(field, 'font scale');
    const results = host.querySelector('[aria-label="Settings search results"]')!;
    const match = results.querySelector<HTMLAnchorElement>('a[href*="setting=text-size"]')!;
    expect(match.textContent).toContain('Text size');
    expect(match.textContent).toContain('Settings › Appearance');
    await act(async () => match.click());
    await vi.waitFor(() => expect(bySetting('text-size').hasAttribute('data-setting-highlighted')).toBe(true));
    expect(document.activeElement).toBe(bySetting('text-size').querySelector('input'));
  });

  it('persists Tutor math and writing aid preferences and reverses each saved switch', async () => {
    function Current() {
      const math = useTutorInputPreferences(), writing = useWritingAidPreferences();
      return <output data-test="tutor-prefs">{JSON.stringify([math.recognition, math.automatic, writing.fasterTyping])}</output>;
    }
    const current = () => JSON.parse(host.querySelector('[data-test="tutor-prefs"]')!.textContent!);
    await render(<><MathInput /><WritingAid /><Current /></>);
    expect(button('Automatic insertion when qualified').disabled).toBe(true);
    await click('Draw single symbols');
    expect(current()).toEqual([true, false, false]);
    await click('Automatic insertion when qualified');
    expect(current()).toEqual([true, true, false]);
    await click('Undo');
    expect(current()).toEqual([true, false, false]);
    await click('Try faster typing');
    expect(current()).toEqual([true, false, true]);
    await click('Undo');
    expect(current()).toEqual([true, false, false]);
  });

  it('saves a subject glyph through the existing data adapter and Undo restores it', async () => {
    const api = getApi(), available = await seedSettingsQueries(), first = available[0];
    const next = first.glyph === 'λ' ? 'Σ' : 'λ';
    function Selected() {
      const owner = useSettings(), subjects = useSubjects();
      return owner.data && subjects.data ? <Subjects settings={owner.data} rows={subjects.data}
        selected={subjects.data.find(subject => subject.id === first.id)} /> : null;
    }
    await render(<Selected />);
    await vi.waitFor(() => expect(host.querySelector('[data-setting-id="subject-glyph"]')).not.toBeNull());
    await click(`Use ${next}`);
    await vi.waitFor(async () => expect((await api.listSubjects()).find(subject => subject.id === first.id)?.glyph).toBe(next));
    await vi.waitFor(() => expect(host.querySelector('.v8-snackbar-message')?.textContent).toBe('Saved'));
    await click('Undo');
    await vi.waitFor(async () => expect((await api.listSubjects()).find(subject => subject.id === first.id)?.glyph).toBe(first.glyph));
  });
});
