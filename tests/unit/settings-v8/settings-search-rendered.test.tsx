import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {act} from 'react';
import {createRoot, type Root} from 'react-dom/client';
import {createMemoryRouter, RouterProvider} from 'react-router';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import type {SiteAccessList} from '../../../src/contracts';
import {getApi} from '../../../src/data';
import {authGeneration} from '../../../src/data/authBoundary';
import {changeIntegration} from '../../../src/data/life/integrations';
import type {SecuritySnapshot} from '../../../src/features/security/data';
import SettingsV8 from '../../../src/features/settings/v8/SettingsV8';
import {platformPort} from '../../../src/platform/port';
import {SnackbarProvider} from '../../../src/ui/v8';

let host: HTMLDivElement, root: Root, cache: QueryClient, router: ReturnType<typeof createMemoryRouter> | undefined;
const outside = '/outside';
const settingsIndex = '/settings';
const integrationsIndex = '/settings?section=integrations';
const connections = '/settings?section=security&view=connections';
const capacity = '/settings?section=planning&capacity=1';

beforeEach(() => {
  Object.assign(globalThis, {IS_REACT_ACT_ENVIRONMENT: true});
  const media = Object.assign(new EventTarget(), {matches: false});
  vi.stubGlobal('matchMedia', () => media);
  localStorage.clear(); sessionStorage.clear();
  history.replaceState(null, '', '/?demo=1&flags=v7Shell,v8Look,life,atlasAgendaV1');
  document.documentElement.setAttribute('data-v8', '');
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
  cache = new QueryClient({defaultOptions: {queries: {staleTime: Infinity, retry: false}, mutations: {retry: false}}});
});

afterEach(async () => {
  await act(async () => root.unmount());
  router?.dispose(); router = undefined;
  cache.clear(); host.remove();
  document.documentElement.removeAttribute('data-native-app'); document.documentElement.removeAttribute('data-v8');
  localStorage.clear(); sessionStorage.clear(); history.replaceState(null, '', '/');
  vi.restoreAllMocks(); vi.unstubAllGlobals();
});

async function render(entries: string[] = [settingsIndex]) {
  const api = getApi();
  const [settings, subjects, styles] = await Promise.all([api.getSettings(), api.listSubjects(), api.listStyles()]);
  cache.setQueryData(['settings'], {...settings, schedulingAlgorithm: undefined});
  cache.setQueryData(['subjects'], subjects); cache.setQueryData(['styles'], styles);
  router = createMemoryRouter([{path: '/settings', element: <SettingsV8 beta={false} />}, {path: outside, element: <p>Outside Settings</p>}],
    {initialEntries: entries});
  await act(async () => root.render(<QueryClientProvider client={cache}><SnackbarProvider><RouterProvider router={router!} />
  </SnackbarProvider></QueryClientProvider>));
}

async function open(route: string) {await act(async () => {await router!.navigate(route);});}
async function click(element: HTMLElement) {await act(async () => element.click());}
function anchored(id: string) {return host.querySelector<HTMLElement>(`[data-setting-id="${id}"]`);}

async function settle<T>(assert: () => T) {
  return vi.waitFor(async () => {
    await act(async () => {await new Promise(resolve => setTimeout(resolve, 10));});
    return assert();
  });
}

async function search(input: string) {
  const field = host.querySelector<HTMLInputElement>('input[type="search"]')!;
  expect(field).not.toBeNull();
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, input);
    field.dispatchEvent(new Event('input', {bubbles: true}));
  });
}

function result(id: string) {
  return [...host.querySelectorAll<HTMLAnchorElement>('[aria-label="Settings search results"] a')]
    .find(link => new URLSearchParams(link.search).get('setting') === id);
}

function controlLabel(control: HTMLElement) {
  const named = control.getAttribute('aria-label') ?? control.querySelector('.v8-list-title')?.textContent;
  if (named) return named.trim();
  if (control instanceof HTMLInputElement || control instanceof HTMLTextAreaElement || control instanceof HTMLSelectElement) {
    const label = control.labels?.[0];
    return (label?.querySelector(':scope > span')?.textContent ?? label?.firstChild?.textContent ?? '').trim();
  }
  return control.textContent?.trim() ?? '';
}

function renderedRows(region: HTMLElement) {
  return [...region.querySelectorAll<HTMLElement>('button, a[href], input:not([type="hidden"]), textarea, select')].flatMap(control => {
    if (control.closest('.v8-setting-stepper, [hidden], [inert], dialog:not([open])')) return [];
    const label = controlLabel(control);
    const id = control.closest<HTMLElement>('[data-setting-id]')?.dataset.settingId;
    expect(label, control.outerHTML).not.toBe('');
    expect(id, `Search anchor for ${label}`).toBeTruthy();
    return [{label, id: id!}];
  });
}

describe('Search against rendered Settings controls', () => {
  it('finds the actual connected provider actions, authorisation controls, capacity actions and scheduling value', async () => {
    await changeIntegration(true, 'arxiv', 'connect', {queries: ['cat:math.GN']}, false);
    await render();
    const controls = new Map<string, string>();
    const panes = [
      {route: integrationsIndex, selector: '[aria-label="Life integrations"]', ready: 'integration-arxiv'},
      {route: `${integrationsIndex}&provider=arxiv`, selector: '[aria-label="Life integrations"]', ready: 'integration-arxiv-config'},
      {route: `${integrationsIndex}&provider=youtube`, selector: '[aria-label="Life integrations"]', ready: 'integration-youtube-config'},
      {route: `${integrationsIndex}&provider=gmail`, selector: '[aria-label="Life integrations"]', ready: 'review-gmail-access'},
      {route: `${integrationsIndex}&provider=gmail&consent=1`, selector: '[aria-label="Life integrations"]', ready: 'gmail-consent-allow'},
      {route: connections, selector: '#life-integration-grants', ready: 'integration-arxiv-revoke'},
      {route: capacity, selector: '[role="region"][aria-label="Weekly study capacity"]', ready: 'capacity-copy-monday'},
    ];
    for (const pane of panes) {
      await open(pane.route);
      await settle(() => expect(anchored(pane.ready), pane.route).not.toBeNull());
      renderedRows(host.querySelector<HTMLElement>(pane.selector)!).forEach(row => controls.set(row.id, row.label));
    }
    // One source of truth for the initial default, checked against the actual selected option.
    const algorithm = anchored('scheduling-algorithm')?.querySelector('select');
    expect(algorithm?.value).toBe('new');
    controls.set('scheduling-algorithm', controlLabel(algorithm!));
    expect(controls.get('integration-gmail-revoke')).toBe('Disconnect Gmail');
    expect(controls.get('integration-arxiv-revoke')).toBe('Stop following arXiv');
    expect(controls.get('capacity-copy-monday')).toBe('Copy Monday to all');
    expect(controls.size).toBeGreaterThan(15);

    await open(settingsIndex);
    for (const [control, label] of controls) {
      // Both links on the provider page lead to the same grant console.
      const id = control === 'integration-revoke-path' ? 'manage-integration-grants' : control;
      await search(label);
      const link = await settle(() => {
        const found = result(id);
        expect(found, `Search result for ${label} (${id})`).toBeDefined();
        return found!;
      });
      if (id === 'scheduling-algorithm') expect(link.textContent).toContain('New');
      if (id === 'integration-arxiv-config') expect(link.textContent).toContain('cat:math.GN');
      const anchor = id === 'manage-integration-grants' ? 'integration-grants' :
        ['all-integrations', 'set-up-integration'].includes(id) ? 'settings-section-heading' : id;
      await click(link);
      await settle(() => expect(anchored(anchor)?.hasAttribute('data-setting-highlighted'), label).toBe(true));
      await open(settingsIndex);
    }
  }, 20_000);

  it('uses the actual Tutor link label to find and open its canonical Security control', async () => {
    await render(['/settings?section=tutor']);
    const tutorLink = anchored('tutor-connector-link')?.querySelector('button');
    expect(tutorLink).not.toBeNull();
    const label = controlLabel(tutorLink!);
    await open(settingsIndex);
    await search(label);
    await click(result('tutor-connector')!);
    expect(router!.state.location.search).toContain('section=security&view=connections');
    await settle(() => expect(anchored('tutor-connector')?.hasAttribute('data-setting-highlighted')).toBe(true));
  });

  it('returns from a provider to the integrations list after normal navigation and from a deep link', async () => {
    await render([outside, settingsIndex]);
    await click(host.querySelector<HTMLAnchorElement>(`a[href="${integrationsIndex}"]`)!);
    await settle(() => expect(anchored('integration-arxiv')?.querySelector('button')).not.toBeNull());
    await click(anchored('integration-arxiv')!.querySelector('button')!);
    expect(router!.state.location.search).toBe('?section=integrations&provider=arxiv');
    const back = () => click(host.querySelector<HTMLButtonElement>('button[aria-label="Back"]')!);
    await back();
    expect(router!.state.location.search).toBe('?section=integrations');
    await act(async () => {await router!.navigate(-1);});
    expect(router!.state.location.search).toBe('');

    await open(outside);
    await open(`${integrationsIndex}&provider=arxiv`);
    await back();
    expect(router!.state.location.pathname + router!.state.location.search).toBe(integrationsIndex);
  });
});

describe('Security search on Android', () => {
  const identifyingDetails = /Fixture Alpha (chat|phone)|fixture-alpha\.invalid|opaque-test-(client|device)/;

  function seedNativeSecurity(supports: boolean) {
    vi.stubGlobal('Capacitor', {isNativePlatform: () => true, getPlatform: () => 'android'});
    vi.spyOn(platformPort.life, 'supports').mockImplementation(method => method === 'setSecureWindow' && supports);
    const now = '2026-12-07T00:00:00Z';
    const snapshot: SecuritySnapshot = {stopped: false, sessions: [],
      connections: [{id: 'opaque-test-client', label: 'Fixture Alpha chat', state: 'active', scopes: ['life.items.read'], lastUse: now}],
      phones: [{id: 'opaque-test-device', label: 'Fixture Alpha phone', createdAt: now, revokedAt: null, reachable: true}]};
    const sites: SiteAccessList = {sites: [{origin: 'https://fixture-alpha.invalid', source: 'installed', level: 'read-only',
      duration: 'installed', since: now, grant_id: null, status: 'active'}]};
    cache.setQueryData(['life-security', authGeneration(), true], snapshot);
    cache.setQueryData(['life-site-access', authGeneration(), true], sites);
  }

  it.each([false, true])('keeps names and identifiers out of search when secure-window support is %s and protection cannot start', async supports => {
    seedNativeSecurity(supports);
    const protect = vi.spyOn(platformPort.life, 'setSecureWindow').mockResolvedValue({ok: false});
    await render();
    expect(host.innerHTML).not.toMatch(identifyingDetails);
    for (const query of ['connections', 'devices', 'sites', 'fixture alpha']) {
      // Avoid counting the input's own value as a disclosed result.
      await search(query);
      expect(host.querySelector('.settings-search-results')?.innerHTML).not.toMatch(identifyingDetails);
    }
    await search('connections');
    expect(result('connections')?.textContent).toContain('1 active connection');
    await click(result('connections')!);
    await settle(() => expect(host.textContent).toContain('Update the app to protect this screen.'));
    expect(host.innerHTML).not.toMatch(identifyingDetails);
    expect(protect.mock.calls.some(([options]) => options.enabled)).toBe(supports);
  });

  it('shows exact labels and hrefs only after acknowledgement and keeps both split-view consumers protected', async () => {
    seedNativeSecurity(true);
    vi.stubGlobal('matchMedia', (media: string) => Object.assign(new EventTarget(), {matches: media === '(min-width: 900px)'}));
    let acknowledge!: (result: {ok: boolean}) => void;
    const pending = new Promise<{ok: boolean}>(resolve => {acknowledge = resolve;});
    const protect = vi.spyOn(platformPort.life, 'setSecureWindow').mockImplementation(({enabled}) => enabled ? pending : Promise.resolve({ok: true}));
    const changes = () => protect.mock.calls.map(([options]) => options.enabled);
    await render();

    await search('connections');
    await settle(() => expect(changes()).toEqual([true]));
    expect(result('connections')?.textContent).toContain('1 active connection');
    await search('Fixture Alpha');
    expect(host.querySelector('.settings-search-results')?.innerHTML).not.toMatch(identifyingDetails);
    expect(result('connection-opaque-test-client')).toBeUndefined();
    expect(result('security-device-opaque-test-device')).toBeUndefined();
    expect(result('site-access-https://fixture-alpha.invalid')).toBeUndefined();

    await act(async () => {acknowledge({ok: true}); await pending;});
    expect(result('connection-opaque-test-client')?.textContent).toContain('Fixture Alpha chat');
    expect(result('security-device-opaque-test-device')?.textContent).toContain('Fixture Alpha phone');
    expect(result('site-access-https://fixture-alpha.invalid')?.textContent).toContain('https://fixture-alpha.invalid');
    await click(result('security-device-opaque-test-device')!);
    await settle(() => expect(anchored('security-device-opaque-test-device')?.hasAttribute('data-setting-highlighted')).toBe(true));
    expect(changes()).toEqual([true]);

    // Leaving the Security pane keeps the active search protected.
    await open('/settings?section=appearance');
    expect(result('security-device-opaque-test-device')).toBeDefined();
    expect(changes()).toEqual([true]);
    await open('/settings?section=security&view=devices');
    await settle(() => expect(anchored('security-device-opaque-test-device')).not.toBeNull());
    // Clearing the query keeps the visible Security pane protected.
    await click(host.querySelector<HTMLButtonElement>('button[aria-label="Clear settings search"]')!);
    expect(anchored('security-device-opaque-test-device')).not.toBeNull();
    expect(changes()).toEqual([true]);
    await open(outside);
    await settle(() => expect(changes()).toEqual([true, false]));
    expect(host.innerHTML).not.toMatch(identifyingDetails);
  });

  it.each([true, false])('waits for a previous native release (ok: %s) and for the new acknowledgement', async ok => {
    seedNativeSecurity(true);
    let finishRelease!: (result: {ok: boolean}) => void;
    let acknowledgeAgain!: (result: {ok: boolean}) => void;
    const releasing = new Promise<{ok: boolean}>(resolve => {finishRelease = resolve;});
    const enablingAgain = new Promise<{ok: boolean}>(resolve => {acknowledgeAgain = resolve;});
    let enabledCalls = 0;
    const protect = vi.spyOn(platformPort.life, 'setSecureWindow').mockImplementation(({enabled}) => {
      if (!enabled) return releasing;
      return ++enabledCalls === 1 ? Promise.resolve({ok: true}) : enablingAgain;
    });
    const changes = () => protect.mock.calls.map(([options]) => options.enabled);

    await render();
    await search('Fixture Alpha');
    await settle(() => expect(result('connection-opaque-test-client')).toBeDefined());
    await click(host.querySelector<HTMLButtonElement>('button[aria-label="Clear settings search"]')!);
    await settle(() => expect(changes()).toEqual([true, false]));
    await search('Fixture Alpha');
    expect(changes()).toEqual([true, false]);
    expect(host.querySelector('.settings-search-results')?.innerHTML).not.toMatch(identifyingDetails);

    await act(async () => {finishRelease({ok}); await releasing;});
    await settle(() => expect(changes()).toEqual([true, false, true]));
    expect(host.querySelector('.settings-search-results')?.innerHTML).not.toMatch(identifyingDetails);

    await act(async () => {acknowledgeAgain({ok: true}); await enablingAgain;});
    expect(result('connection-opaque-test-client')?.textContent).toContain('Fixture Alpha chat');
    expect(result('security-device-opaque-test-device')?.textContent).toContain('Fixture Alpha phone');
    expect(result('site-access-https://fixture-alpha.invalid')?.textContent).toContain('https://fixture-alpha.invalid');
  });
});
