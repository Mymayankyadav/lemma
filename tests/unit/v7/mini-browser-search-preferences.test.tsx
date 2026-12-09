// @vitest-environment-options {"url":"https://localhost/lemma/"}
import {act} from 'react';
import {createRoot, type Root} from 'react-dom/client';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {publishAuth} from '../../../src/data/authBoundary';
import {setBrowserLinkPreference, type BrowserLinkPreference} from '../../../src/features/mini/browserPreferences';
import {MiniBrowserPrompt} from '../../../src/features/mini/MiniBrowserPrompt';
import MiniBrowserSearch from '../../../src/features/search/SearchSheet';
import {fakeBrowserHost} from '../platform/fakeBrowserHost';

vi.mock('../../../src/data/money/queries', () => ({useMoneySnapshot: () => ({})}));
vi.mock('../../../src/features/money/appLock', () => ({useMoneyLocked: () => false}));
vi.mock('../../../src/data/StudyUiRelease', () => ({useStudyUi: () => false}));
vi.mock('../../../src/data/hooks', () => {
  const data = {projects: []};
  return {useHome: () => ({data}), useAtlas: () => ({})};
});
vi.mock('../../../src/data', () => ({getApi: () => ({getProject: async () => null, searchCards: async () => []})}));
vi.mock('../../../src/data/tasks', () => ({getTaskApi: () => ({listTasks: async () => ({items: []})})}));

const url = 'https://example.org/paper';
let host: HTMLDivElement, root: Root;
const onPick = vi.fn();
const field = () => host.querySelector<HTMLInputElement>('[role="combobox"]')!;
const row = () => [...host.querySelectorAll<HTMLElement>('.v7-search-row')].find(item => item.textContent?.startsWith('Go to '))!;
const key = (altKey = false) => act(async () => {
  field().dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', altKey, bubbles: true, cancelable: true}));
});
const render = () => act(async () => root.render(<><MiniBrowserPrompt/>
  <MiniBrowserSearch onPick={onPick} initial={{query: url, activeId: null, expanded: []}}/>
</>));

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  history.replaceState(null, '', '/lemma/?flags=miniBrowser,browserLinks');
  document.documentElement.setAttribute('data-v7', '');
  localStorage.clear();
  publishAuth({id: 'search-fixture'});
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => {root.unmount(); publishAuth(null);});
  host.remove();
  document.documentElement.removeAttribute('data-v7');
  vi.unstubAllGlobals();
});

const choices: {preference: BrowserLinkPreference; choice?: string; full: boolean}[] = [
  {preference: 'mini', full: false},
  {preference: 'full', full: true},
  {preference: 'ask', choice: 'Mini browser', full: false},
  {preference: 'ask', choice: 'Full browser', full: true},
];

describe.each([false, true])('Search preferences with a peek-only host=%s', peekOnly => {
  describe.each(['Enter', 'click'])('ordinary %s', activation => {
    it.each(choices)('honors $preference (choice=$choice) through the native adapter', async ({preference, choice, full}) => {
      const bridge = fakeBrowserHost(peekOnly ? {methods: ['browserPeek']} : {});
      setBrowserLinkPreference(preference);
      await render();
      if (activation === 'Enter') await key();
      else await act(async () => row().click());
      if (choice) {
        expect(bridge.nativePromise).not.toHaveBeenCalled();
        const dialog = host.querySelector('dialog[open]')!;
        expect(dialog.querySelector('h2')?.textContent).toBe('Open link in');
        const button = [...dialog.querySelectorAll('button')].find(item => item.textContent === choice)!;
        await act(async () => button.click());
      }
      const method = full && !peekOnly ? 'browserOpen' : 'browserPeek';
      const options = method === 'browserOpen' ? {url} : {url, from: 'search', mode: full ? 'full' : 'float'};
      expect(bridge.nativePromise).toHaveBeenCalledExactlyOnceWith('LemmaLife', method, options);
      expect(onPick).not.toHaveBeenCalled();
      expect(host.querySelector('dialog[open]')).toBeNull();
    });
  });
});

it.each(['full', 'ask'] as const)('Alt+Enter remains an explicit mini choice with preference %s', async preference => {
  const bridge = fakeBrowserHost();
  setBrowserLinkPreference(preference);
  await render();
  await key(true);
  expect(bridge.nativePromise).toHaveBeenCalledExactlyOnceWith('LemmaLife', 'browserPeek', {url, from: 'search', mode: 'float'});
  expect(host.querySelector('dialog[open]')).toBeNull();
});

it('keeps legacy Search usable after cancelling the browser choice', async () => {
  const bridge = fakeBrowserHost();
  setBrowserLinkPreference('ask');
  await render();
  await key();
  const cancel = [...host.querySelectorAll('dialog[open] button')].find(item => item.textContent === 'Cancel');
  expect(cancel).toBeDefined();
  await act(async () => cancel!.click());
  expect(host.querySelector('dialog[open]')).toBeNull();
  expect(host.querySelector('[role="alert"]')).toBeNull();
  expect(bridge.nativePromise).not.toHaveBeenCalled();
  expect(onPick).not.toHaveBeenCalled();
  expect(row()).toBeTruthy();
});

it('preserves typed Search input and focus while a peek-only host discovers its capability', async () => {
  const bridge = fakeBrowserHost({methods: ['browserPeek']});
  let finishDiscovery: (capabilities: unknown) => void = () => {};
  bridge.capabilities.mockImplementationOnce(() => new Promise(resolve => {finishDiscovery = resolve;}));
  await act(async () => root.render(<MiniBrowserSearch onPick={onPick}/>));
  const input = field();
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, url);
    input.dispatchEvent(new Event('input', {bubbles: true}));
  });
  expect(input.value).toBe(url);
  expect(document.activeElement).toBe(input);
  await act(async () => finishDiscovery({
    ok: true, bridgeVersion: 4, enabled: true,
    capabilities: {miniBrowser: {available: true, permission: 'not-needed'}},
  }));
  expect(field().value).toBe(url);
  expect(document.activeElement).toBe(input);
  await key(true);
  expect(bridge.nativePromise).toHaveBeenCalledExactlyOnceWith('LemmaLife', 'browserPeek', {url, from: 'search', mode: 'float'});
});
