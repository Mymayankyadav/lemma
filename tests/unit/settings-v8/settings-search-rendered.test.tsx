import {onlineManager, QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {act} from 'react';
import {createRoot, type Root} from 'react-dom/client';
import {createMemoryRouter, RouterProvider} from 'react-router';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import type {SiteAccessList} from '../../../src/contracts';
import {getApi} from '../../../src/data';
import {authGeneration} from '../../../src/data/authBoundary';
// Load the real demo adapter before route interactions start.
import '../../../src/data/demo/entry';
import {changeIntegration} from '../../../src/data/life/integrations';
import {getGoalApi} from '../../../src/data/study-goals';
import type {SecuritySnapshot} from '../../../src/features/security/data';
import type {RuleSnapshot} from '../../../src/features/security/rules/model';
import {scopedTutorGrantSettingId, type ScopedTutorGrant} from '../../../src/features/security/tutorGrants';
import {captureTokenSettingId, demoCaptureTokensKey} from '../../../src/features/settings/v8/captureTokenMetadata';
import SettingsV8 from '../../../src/features/settings/v8/SettingsV8';
import {writeDevicePref} from '../../../src/platform/device';
import {platformPort} from '../../../src/platform/port';
import {SnackbarProvider} from '../../../src/ui/v8';

const modelPlatform = vi.hoisted(() => ({android: false}));
vi.mock('../../../src/features/tutor/writingAid/decoder/androidPack', async importOriginal => {
  const actual = await importOriginal<typeof import('../../../src/features/tutor/writingAid/decoder/androidPack')>();
  return {...actual, get webModelInstall() {return !modelPlatform.android;}};
});

let host: HTMLDivElement, root: Root, cache: QueryClient, router: ReturnType<typeof createMemoryRouter> | undefined;
const outside = '/outside';
const settingsIndex = '/settings';
const dataIndex = '/settings?section=data';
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

async function enter(field: HTMLInputElement, input: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, input);
    field.dispatchEvent(new Event('input', {bubbles: true}));
  });
}

async function search(input: string) {
  const field = host.querySelector<HTMLInputElement>('input[type="search"]')!;
  expect(field).not.toBeNull();
  await enter(field, input);
}

function result(id: string) {
  return [...host.querySelectorAll<HTMLAnchorElement>('[aria-label="Settings search results"] a')]
    .find(link => new URLSearchParams(link.search).get('setting') === id);
}

async function findResult(id: string) {
  return settle(() => {
    const link = result(id);
    expect(link, id).toBeDefined();
    return link!;
  });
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
    if (control.closest('.v8-setting-stepper, [hidden], [inert], dialog:not([open]), details:not([open])')) return [];
    const label = controlLabel(control);
    const id = control.closest<HTMLElement>('[data-setting-id]')?.dataset.settingId;
    expect(label, control.outerHTML).not.toBe('');
    expect(id, `Search anchor for ${label}`).toBeTruthy();
    return [{label, id: id!}];
  });
}

describe('Search against rendered Settings controls', () => {
  it('opens and highlights the selected focus preset from its label', async () => {
    await render();
    await search('25 minutes focus, 5 minutes break');
    const focusPreset = await findResult('focus-preset-25');
    expect(focusPreset.textContent).toContain('Selected');
    await click(focusPreset);
    await settle(() => {
      const preset = anchored('focus-preset-25');
      expect(preset?.getAttribute('aria-pressed')).toBe('true');
      expect(preset?.hasAttribute('data-setting-highlighted')).toBe(true);
    });
  });

  it('opens and highlights the review tuning action from its label', async () => {
    await render();
    await search('Tune to my reviews');
    await click(await findResult('tune-to-my-reviews'));
    await settle(() => {
      const tune = anchored('tune-to-my-reviews');
      expect(tune?.textContent).toBe('Tune to my reviews');
      expect(tune?.hasAttribute('data-setting-highlighted')).toBe(true);
    });
  });

  it('reveals and highlights Safety check when its search result returns to the Settings hub', async () => {
    await render();
    await search('Safety check');
    expect(anchored('safety-check')).toBeNull();
    await click(await findResult('safety-check'));
    expect(router!.state.location.pathname + router!.state.location.search).toBe('/settings?setting=safety-check');
    await settle(() => expect(anchored('safety-check')?.hasAttribute('data-setting-highlighted')).toBe(true));
    expect(host.querySelector<HTMLInputElement>('input[type="search"]')?.value).toBe('');
    expect(anchored('safety-check')?.querySelector('h2')?.textContent).toBe('Safety check');
  });

  it('opens the exact goal archive action', async () => {
    const {record} = await getGoalApi().createGoal({period: 'custom', startDate: '2080-01-01', endDate: '2080-01-08', timeZone: 'UTC', targetMinutes: 240});
    await render();
    const archiveId = `goal-archive-${record.id}`;
    await search('Archive goal 2080-01-01');
    await click(await findResult(archiveId));
    await settle(() => expect(anchored(archiveId)?.hasAttribute('data-setting-highlighted')).toBe(true));
    expect(document.activeElement).toBe(anchored(archiveId));
  });

  it('opens Model health and focuses its Diagnostic key disclosure', async () => {
    history.replaceState(null, '', '/?demo=1&flags=v7Shell,v8Look,atlasV3');
    await render();
    await search('Diagnostic key');
    const link = await findResult('diagnostic-key');
    expect(link.textContent).toContain('Stats for nerds › Model health');
    await click(link);

    const button = (label: string) => [...host.querySelectorAll('button')].find(button => button.textContent?.trim() === label);
    expect(button('Model health')?.getAttribute('aria-expanded')).toBe('true');
    await settle(() => expect(button('Diagnostic key')?.hasAttribute('data-setting-highlighted')).toBe(true));
    expect(document.activeElement).toBe(button('Diagnostic key'));
  });

  it('opens the faster typing opt-in when Android has no suggestion model row', async () => {
    modelPlatform.android = true;
    history.replaceState(null, '', '/?demo=1&flags=v7Shell,v8Look,-typeaheadV2');
    try {
      await render();
      await search('Suggestion model');
      await click(await findResult('suggestion-model'));
      await settle(() => expect(anchored('faster-typing')?.hasAttribute('data-setting-highlighted')).toBe(true));
      expect(anchored('suggestion-model')?.childElementCount).toBe(0);
      const optIn = anchored('faster-typing')?.querySelector<HTMLButtonElement>('[role="switch"]');
      expect(document.activeElement).toBe(optIn);
      await click(optIn!);
      await settle(() => expect(anchored('suggestion-model')?.hasAttribute('data-setting-highlighted')).toBe(true));
      expect(anchored('suggestion-model')?.textContent).toContain('Optional FP16 model');
    } finally {
      modelPlatform.android = false;
    }
  });

  it.each([
    {native: false, id: 'system-notification-settings', label: 'System notification settings', value: 'Blocked'},
    {native: true, id: 'notification-permission', label: 'Notifications', value: 'Allowed'},
    {native: true, id: 'on-time-alarms', label: 'On-time alarms', value: 'Within a minute'},
  ])('shows the current $label status in search and on the destination', async ({native, id, label, value}) => {
    if (native) {
      vi.stubGlobal('Capacitor', {isNativePlatform: () => true, getPlatform: () => 'android'});
      vi.spyOn(platformPort, 'native').mockResolvedValue({
        notificationStatus: async () => ({permission: 'granted', exactAlarms: false, channelsBlocked: []}),
      } as Awaited<ReturnType<typeof platformPort.native>>);
    } else {
      vi.stubGlobal('Notification', {permission: 'denied'});
    }
    await render();
    await search(label);
    const link = await findResult(id);
    await settle(() => expect(link.querySelector('small:last-child')?.textContent).toBe(value));
    await click(link);
    await settle(() => {
      expect(anchored(id)?.hasAttribute('data-setting-highlighted')).toBe(true);
      expect(anchored(id)?.textContent).toContain(value);
    });
  });

  it('focuses the archived goals count and opens the matching Restore goal action', async () => {
    const {record} = await getGoalApi().createGoal({period: 'custom', startDate: '2080-02-01', endDate: '2080-02-08', timeZone: 'UTC', targetMinutes: 240});
    await getGoalApi().archiveGoal(record.id, record.version);
    await render();
    await search('Archived goals');
    await click(await findResult('archived-goals'));
    expect(router!.state.location.search).toContain('section=planning&setting=archived-goals');
    await settle(() => expect(anchored('archived-goals')?.hasAttribute('data-setting-highlighted')).toBe(true));
    const summary = anchored('archived-goals')?.querySelector('summary')!;
    expect(summary.textContent).toMatch(/^Archived goals \([1-9]\d*\)$/);
    expect(document.activeElement).toBe(summary);

    await open(settingsIndex);
    const restoreId = `goal-restore-${record.id}`;
    await search('Restore goal 2080-02-01');
    const result = await findResult(restoreId);
    expect(result.querySelector('small:last-child')?.textContent).toBe('4 h · Archived');
    await click(result);
    await settle(() => expect(anchored(restoreId)?.hasAttribute('data-setting-highlighted')).toBe(true));
    expect(anchored(restoreId)?.closest('details')?.open).toBe(true);
    expect(document.activeElement).toBe(anchored(restoreId));
  });

  it('finds the saved device created in Data, shows its expiry and opens the actual row', async () => {
    history.replaceState(null, '', '/?demo=1&flags=v7Shell,v8Look,lifeCapture');
    await render([dataIndex]);
    const label = 'Gallery button';
    await enter(host.querySelector<HTMLInputElement>('#capture-device')!, label);
    await click(host.querySelector<HTMLButtonElement>('#capture-device + button')!);
    const secret = await settle(() => {
      const field = host.querySelector<HTMLInputElement>('#capture-token-value');
      expect(field?.value).toBe('example-token');
      return field!.value;
    });
    const {id, expiry} = await settle(() => {
      const row = [...host.querySelectorAll<HTMLElement>('[data-setting-id^="capture-token-"]')]
        .find(item => item.querySelector('strong')?.textContent === label);
      expect(row?.dataset.settingId).toBeTruthy();
      return {id: row!.dataset.settingId!, expiry: row!.querySelector('time')!.textContent};
    });

    await open(settingsIndex);
    await search(secret);
    expect(result(id)).toBeUndefined();
    await search(`${label} shortcut`);
    const link = await findResult(id);
    expect(link.querySelector('strong')?.textContent).toBe(label);
    expect(link.textContent).toContain('Settings › Data and account › Capture tokens');
    expect(link.textContent).toContain(`Active · ${expiry}`);
    expect(link.outerHTML).not.toContain(secret);
    await click(link);
    expect(router!.state.location.search).toBe(`?section=data&setting=${id}`);
    await settle(() => expect(anchored(id)?.hasAttribute('data-setting-highlighted')).toBe(true));
    expect(document.activeElement?.getAttribute('aria-label')).toBe(`Revoke ${label}`);
    expect(host.querySelector('#capture-token-value')).toBeNull();
  });

  it.each(['life,money,moneyChat', '-life,-money,-moneyChat'])('finds all grant types in Settings with flags %s', async flags => {
    history.replaceState(null, '', `/?demo=1&flags=v7Shell,v8Look,${flags}`);
    await render([connections]);
    const button = await settle(() => {
      const row = anchored('revoke-all');
      const control = row?.matches('button') ? row : row?.querySelector('button');
      expect(control).toBeTruthy();
      return control!;
    });
    const label = controlLabel(button);
    expect(label).toBe('Revoke all Life, Tutor and Money grants');
    await open(settingsIndex);
    await search(label);
    const link = await findResult('revoke-all');
    expect(link.querySelector('strong')?.textContent).toBe(label);
    await click(link);
    expect(router!.state.location.search).toBe('?section=security&view=connections&setting=revoke-all');
    await settle(() => expect(anchored('revoke-all')?.hasAttribute('data-setting-highlighted')).toBe(true));
  });

  it('finds the browser safety switches and Money chat grants on the actual Security screens', async () => {
    history.replaceState(null, '', '/?demo=1&flags=v7Shell,v8Look,life,money,moneyChat');
    const snapshot: RuleSnapshot = {revision: 'fixture', defaultsRevision: null, sessionId: null, sessionRevision: null,
      browserSafety: {smsCodes: false, passwordFill: true},
      targets: [{kind: 'site', target: 'https://catalogue.invalid', label: 'Catalogue', session: [],
        permanent: [{action: 'secret.fill.password', decision: 'blocked', unsigned: false}]}]};
    cache.setQueryData(['life-site-rules', authGeneration(), true], snapshot);
    await render(['/settings?section=security&view=browser-safety']);
    const sites = anchored('browser-password-fill-sites')!;
    await click(sites.querySelector('summary')!);
    const rows = renderedRows(anchored('browser-safety')!).map(row => ({...row,
      value: anchored(row.id)?.querySelector('[role="switch"]')?.getAttribute('aria-checked') === 'true' ? 'On' : 'Off'}));
    expect(rows.map(row => row.label)).toEqual(['Codes from SMS', 'Password fill', 'catalogue.invalid']);
    for (const row of rows) {
      await open(settingsIndex);
      await search(row.label);
      const match = await findResult(row.id);
      expect(match.querySelector('small:last-child')?.textContent).toBe(row.value);
      await click(match);
      await settle(() => expect(anchored(row.id)?.hasAttribute('data-setting-highlighted'), row.label).toBe(true));
    }

    await open(connections);
    const money = anchored('money-chat-grants')!;
    const label = controlLabel(money.querySelector('h2')!);
    expect(label).toBe('Money chat grants');
    await open(settingsIndex);
    await search(label);
    await click(await findResult('money-chat-grants'));
    await settle(() => expect(anchored('money-chat-grants')?.hasAttribute('data-setting-highlighted')).toBe(true));
    const manage = anchored('money-chat-grants')?.querySelector('a[href="/money/connections"]');
    expect(manage).toBeDefined();
    expect(document.activeElement).toBe(manage);
  }, 15_000);

  it.each([
    {native: false, saved: false, label: 'Set up passkey'},
    {native: false, saved: true, label: 'Remove passkey'},
    {native: true, saved: false, label: 'Set up screen lock'},
    {native: true, saved: true, label: 'Remove screen lock'},
  ])('finds $label and focuses the matching device protection action', async ({native, saved, label}) => {
    if (native) {
      vi.stubGlobal('Capacitor', {isNativePlatform: () => true, getPlatform: () => 'android'});
      vi.spyOn(platformPort.life, 'supports').mockImplementation(method => method === 'setSecureWindow');
      vi.spyOn(platformPort.life, 'setSecureWindow').mockResolvedValue({ok: true});
    }
    cache.setQueryData(['security-passkeys', authGeneration(), true], {available: true, saved});
    await render();
    await search(label);
    const link = await findResult('passkeys');
    expect(link.querySelector('small:last-child')?.textContent).toBe(saved ? 'Set up' : 'Available on this device');
    await click(link);
    const control = await settle(() => {
      const row = anchored('passkeys');
      expect(row?.hasAttribute('data-setting-highlighted')).toBe(true);
      return row!.querySelector('button');
    });
    expect(control?.textContent).toBe(label);
    expect(document.activeElement).toBe(control);
  });

  it('searches the actual Android planning controls and reports their device values', async () => {
    vi.stubGlobal('Capacitor', {isNativePlatform: () => true, getPlatform: () => 'android'});
    vi.spyOn(platformPort, 'native').mockResolvedValue({
      studyModeStatus: async () => ({access: true, enabled: true, active: false}),
      calendarStatus: async () => ({permission: 'granted'}),
      calendarList: async () => ({calendars: []}),
    } as Awaited<ReturnType<typeof platformPort.native>>);
    writeDevicePref('calendarSync', true);
    writeDevicePref('busyCalendars', ['fixture-calendar-a', 'fixture-calendar-b']);
    await render(['/settings?section=planning']);
    const group = await settle(() => {
      const node = host.querySelector<HTMLElement>('section[aria-label="On this phone"]');
      expect(node).not.toBeNull();
      return node!;
    });
    const rows = renderedRows(group);
    expect(rows.map(row => row.id)).toEqual(['study-mode', 'calendar-sync', 'busy-calendars']);
    for (const {id, label} of rows) {
      await open(settingsIndex);
      await search(label);
      const result = await findResult(id);
      const value = id === 'busy-calendars' ? '2 calendars' : 'On';
      await settle(() => expect(result.querySelector('small:last-child')?.textContent).toBe(value));
      await click(result);
      await settle(() => expect(anchored(id)?.hasAttribute('data-setting-highlighted')).toBe(true));
    }
  });

  it('finds and opens the exact Android calendar switch while offline', async () => {
    vi.stubGlobal('Capacitor', {isNativePlatform: () => true, getPlatform: () => 'android'});
    vi.spyOn(platformPort, 'native').mockResolvedValue({
      studyModeStatus: async () => ({access: true, enabled: false, active: false}),
      calendarStatus: async () => ({permission: 'granted'}),
      calendarList: async () => ({calendars: [
        {id: 'work', name: 'Work calendar', account: 'Work', colour: 0},
        {id: 'travel', name: 'Travel calendar', account: 'Personal', colour: 0},
      ]}),
    } as Awaited<ReturnType<typeof platformPort.native>>);
    writeDevicePref('calendarSync', true);
    writeDevicePref('busyCalendars', ['work']);
    const wasOnline = onlineManager.isOnline();
    onlineManager.setOnline(false);
    try {
      await render();
      await search('Work calendar');
      const link = await findResult('busy-calendar-work');
      expect(link.querySelector('strong')?.textContent).toBe('Work calendar · Work');
      expect(link.querySelector('small:last-child')?.textContent).toBe('On');
      await click(link);
      const calendar = await settle(() => {
        const row = anchored('busy-calendar-work');
        expect(row?.hasAttribute('data-setting-highlighted')).toBe(true);
        return row!.querySelector('[role="switch"]');
      });
      expect(calendar?.getAttribute('aria-checked')).toBe('true');
      expect(document.activeElement).toBe(calendar);
      expect(anchored('busy-calendar-travel')?.querySelector('[role="switch"]')?.getAttribute('aria-checked')).toBe('false');
    } finally {
      onlineManager.setOnline(wasOnline);
    }
  });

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

  it('loads older capture devices only after protection and keeps it enabled at the highlighted row', async () => {
    history.replaceState(null, '', '/?demo=1&flags=v7Shell,v8Look,-life,lifeCapture');
    seedNativeSecurity(true);
    const identifyingDetails = /Retired shortcut controller|opaque-old-capture-device|example-hidden-credential/;
    const activeDevice = {expires_at: '2080-01-02T00:00:00Z', revoked_at: null, last_used_at: null};
    const retired = {...activeDevice, id: 'opaque-old-capture-device', label: 'Retired shortcut controller',
      revoked_at: '2026-12-07T00:00:00Z', expires_at: '2027-01-01T00:00:00Z', token: 'example-hidden-credential'};
    const firstPage = Array.from({length: 50}, (_, index) => ({...activeDevice, id: `newer-${index}`, label: `New device ${index}`}));
    localStorage.setItem(demoCaptureTokensKey, JSON.stringify([...firstPage, retired]));
    let acknowledge!: (result: {ok: boolean}) => void;
    const pending = new Promise<{ok: boolean}>(resolve => {acknowledge = resolve;});
    const protection = vi.spyOn(platformPort.life, 'setSecureWindow').mockImplementation(({enabled}) => enabled ? pending : Promise.resolve({ok: true}));
    const changes = () => protection.mock.calls.map(([options]) => options.enabled);
    const id = captureTokenSettingId(retired.id);

    await render();
    await search('capture tokens');
    await settle(() => expect(changes()).toEqual([true]));
    expect(result('capture-tokens')).toBeDefined();
    await search('Retired shortcut controller');
    expect(host.querySelector('.settings-search-results')?.innerHTML).not.toMatch(identifyingDetails);
    expect(cache.getQueriesData({queryKey: ['capture-tokens']}).map(([, data]) => data)).toEqual([undefined]);
    await act(async () => {acknowledge({ok: true}); await pending;});

    const link = await findResult(id);
    expect(link.textContent).toContain('Retired shortcut controller');
    expect(link.textContent).toContain('Revoked · Expires');
    expect(JSON.stringify(cache.getQueriesData({queryKey: ['capture-tokens']}))).not.toContain(retired.token);
    await click(link);
    await settle(() => expect(anchored(id)?.hasAttribute('data-setting-highlighted')).toBe(true));
    expect(anchored(id)?.textContent).toContain('Revoked');
    expect(anchored(id)?.querySelector('time')?.dateTime).toBe(retired.expires_at);
    expect(changes()).toEqual([true]);
    await open(outside);
    await settle(() => expect(changes()).toEqual([true, false]));
  });

  it('keeps exact capture details hidden when native protection fails on a search destination', async () => {
    history.replaceState(null, '', '/?demo=1&flags=v7Shell,v8Look,lifeCapture');
    seedNativeSecurity(true);
    vi.spyOn(platformPort.life, 'setSecureWindow').mockResolvedValue({ok: false});
    const device = {id: 'private-device-id', label: 'Private capture device', expires_at: '2080-01-02T00:00:00Z', revoked_at: null, last_used_at: null};
    localStorage.setItem(demoCaptureTokensKey, JSON.stringify([device]));
    const id = captureTokenSettingId(device.id);
    await render([`${dataIndex}&setting=${id}`]);
    await settle(() => expect(host.textContent).toContain('Update the app to protect capture device names.'));
    expect(anchored(id)).toBeNull();
    expect(host.innerHTML).not.toContain(device.label);
    await open(settingsIndex);
    await search('capture device');
    expect(result('capture-tokens')).toBeDefined();
    expect(host.querySelector('.settings-search-results')?.innerHTML).not.toMatch(/Private capture device|private-device-id/);
  });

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

  it('finds checkpoint and exam tutor grants after protection even with Life disabled', async () => {
    history.replaceState(null, '', '/?demo=1&flags=v7Shell,v8Look,-life');
    seedNativeSecurity(true);
    const fixture: ScopedTutorGrant = {id: 'fixture-tutor-checkpoint-id', turnId: 'fixture-turn', kind: 'checkpoint', version: 1,
      targetId: 'fixture-checkpoint', pathSlug: 'fixture-path', pathTitle: 'Fixture study path', title: 'Scoped fixture checkpoint',
      expiresAt: '2080-01-02T00:00:00Z'};
    const exam = {...fixture, id: 'fixture-tutor-exam-id', kind: 'exam', title: 'Scoped fixture exam'} as const;
    cache.setQueryData(['security-tutor-grants', authGeneration(), true], [fixture, exam]);
    let acknowledge!: (result: {ok: boolean}) => void;
    const pending = new Promise<{ok: boolean}>(resolve => {acknowledge = resolve;});
    const protect = vi.spyOn(platformPort.life, 'setSecureWindow').mockImplementation(({enabled}) => enabled ? pending : Promise.resolve({ok: true}));
    await render();
    await search('Scoped fixture');
    await settle(() => expect(protect).toHaveBeenCalledWith({enabled: true}));
    expect(host.querySelector('.settings-search-results')?.innerHTML).not.toMatch(/Scoped fixture (checkpoint|exam)|fixture-tutor-(checkpoint|exam)-id/);
    await act(async () => {acknowledge({ok: true}); await pending;});
    for (const grant of [fixture, exam]) {
      await open(settingsIndex);
      await search(`Revoke tutor grant for ${grant.title}`);
      const id = scopedTutorGrantSettingId(grant), link = await findResult(id);
      expect(link.textContent).toContain(`${grant.pathTitle} · Expires`);
      await click(link);
      await settle(() => expect(anchored(id)?.hasAttribute('data-setting-highlighted')).toBe(true));
      expect(anchored(id)?.querySelector('button')?.getAttribute('aria-label')).toContain(grant.title);
    }
  });
});
