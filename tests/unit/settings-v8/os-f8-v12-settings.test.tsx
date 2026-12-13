import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {act} from 'react';
import {createRoot, type Root} from 'react-dom/client';
import {MemoryRouter} from 'react-router';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import SettingsV8 from '../../../src/features/settings/v8/SettingsV8';
import {SnackbarProvider} from '../../../src/ui/v8';

let host: HTMLDivElement, root: Root, cache: QueryClient;
let wide = false;

beforeEach(() => {
  Object.assign(globalThis, {IS_REACT_ACT_ENVIRONMENT: true});
  vi.stubGlobal('matchMedia', (query: string) => Object.assign(new EventTarget(), {media: query, matches: wide && /min-width: 900px/.test(query)}));
  history.replaceState(null, '', '/?demo=1&flags=v7Shell,v8Look,v12Look');
  document.documentElement.setAttribute('data-v8', '');
  document.documentElement.setAttribute('data-v12', '');
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  cache = new QueryClient({defaultOptions: {queries: {retry: false}, mutations: {retry: false}}});
});

afterEach(async () => {
  await act(async () => root.unmount());
  cache.clear(); host.remove();
  wide = false;
  document.documentElement.removeAttribute('data-v8');
  document.documentElement.removeAttribute('data-v12');
  sessionStorage.removeItem('lemma.demo');
  history.replaceState(null, '', '/');
  vi.unstubAllGlobals();
});

async function render(route: string) {
  await act(async () => root.render(<MemoryRouter initialEntries={[route]}><QueryClientProvider client={cache}>
    <SnackbarProvider><SettingsV8 beta={false}/></SnackbarProvider>
  </QueryClientProvider></MemoryRouter>));
}

describe('OS-F8 · V12 Settings (Q10, frames settings-*)', () => {
  it('lists Personalize, Study, Account and access and Workspace options, with Search settings in the bar', async () => {
    await render('/settings');
    expect(host.querySelector('header.v12-appbar button[aria-label="Search settings"]')).not.toBeNull();
    expect(host.querySelector('.settings-v12-intro')?.textContent).toBe('Manage your study workspace, preferences and connections.');
    expect(Array.from(host.querySelectorAll('.settings-v12-group-title'), title => title.textContent))
      .toEqual(['Personalize', 'Study', 'Account and access', 'Workspace options']);
    const titles = Array.from(host.querySelectorAll('.settings-v12-group .v12-row-title'), title => title.textContent);
    expect(titles.slice(0, 6)).toEqual(['Appearance', 'Reminders', 'Subjects', 'Tutor', 'Study and review', 'Planning']);
    expect(titles).toEqual(expect.arrayContaining(['Data and account', 'Connections', 'Security', 'Beta', 'Advanced']));
    expect(host.querySelector('a.v12-row[href="/settings?section=advanced&view=beta"]')).not.toBeNull();
  });

  it('keeps the settings search box on the index and focuses it from the bar', async () => {
    await render('/settings');
    const input = host.querySelector<HTMLInputElement>('.settings-search input[type="search"]');
    expect(input).not.toBeNull();
    await act(async () => host.querySelector<HTMLButtonElement>('header.v12-appbar button[aria-label="Search settings"]')!.click());
    expect(document.activeElement).toBe(input);
  });

  it('opens each page titled as the frames, under the Settings parent line, with the sections list beside it from 900 px', async () => {
    wide = true;
    await render('/settings?section=tutor');
    expect(host.querySelector('.v12-title')?.textContent).toBe('Tutor settings');
    expect(host.querySelector('.v12-sub')?.textContent).toBe('Settings');
    expect(host.querySelector('button[aria-label="Back to Settings"]')).not.toBeNull();
    expect(host.querySelector('nav[aria-label="Settings sections"]')).not.toBeNull();
    expect(host.querySelector('header.v12-appbar button[aria-label="Search settings"]')).not.toBeNull();
  });

  it('gives Beta a page of its own', async () => {
    await render('/settings?section=advanced&view=beta');
    expect(host.querySelector('.v12-title')?.textContent).toBe('Beta settings');
    expect(host.querySelector('[role="switch"][aria-label="Beta testing"]')).not.toBeNull();
  });
});
