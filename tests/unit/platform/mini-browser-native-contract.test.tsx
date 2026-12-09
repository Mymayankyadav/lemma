// @vitest-environment-options {"url":"https://localhost/lemma/"}
import {act} from 'react';
import {createRoot, type Root} from 'react-dom/client';
import {afterEach, beforeEach, expect, it, vi} from 'vitest';
import fixtures from '../../fixtures/mini-browser/a24-contract.json';
import {browserPeekCapabilitySnapshot, platformPort} from '../../../src/platform/port';
import {publishAuth} from '../../../src/data/authBoundary';
import {subscribeBrowserPeekState} from '../../../src/platform/browser';
import {TutorBrowserContext} from '../../../src/features/tutor/TutorBrowserContext';
import {MiniBrowserPrompt} from '../../../src/features/mini/MiniBrowserPrompt';
import {openMiniBrowser} from '../../../src/features/mini/browser';
import {setBrowserLinkPreference} from '../../../src/features/mini/browserPreferences';
import {fakeBrowserHost} from './fakeBrowserHost';

const stateCases = fixtures.miniBrowser.events.browserPeekState.cases;
const paper = stateCases[0].detail;
const emit = (name: string, detail: unknown) => window.dispatchEvent(new CustomEvent(name, {detail}));
let host: HTMLDivElement, root: Root;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  history.replaceState(null, '', '/lemma/?flags=miniBrowser');
  document.documentElement.setAttribute('data-v7', '');
  host = document.body.appendChild(document.createElement('div')); root = createRoot(host);
});
afterEach(async () => {
  await act(async () => {emit('browserPeekState', stateCases[3].detail); root.unmount();});
  host.remove(); localStorage.clear(); document.documentElement.removeAttribute('data-v7'); vi.unstubAllGlobals(); vi.restoreAllMocks();
});

it.each(fixtures.capabilities)('honors the published native resource state: $name', async fixture => {
  const bridge = fakeBrowserHost();
  if (!bridge.headers[0].methods.some(method => method.name === 'lifeCapabilities')) bridge.headers[0].methods.push({name: 'lifeCapabilities', rtype: 'promise'});
  const capacitor = window.Capacitor as unknown as {nativePromise: (plugin: string, method: string, options: unknown) => Promise<unknown>};
  const original = capacitor.nativePromise;
  const capabilities = vi.fn(async (_options: unknown) => fixture.result);
  capacitor.nativePromise = (plugin, method, options) => method === 'lifeCapabilities' ? capabilities(options) : original(plugin, method, options);
  expect(await platformPort.life.supports('browserPeek')).toBe(false);
  expect(await platformPort.life.supports('browserPeek')).toBe(false);
  expect(capabilities).toHaveBeenCalledExactlyOnceWith(fixtures.miniBrowser.capabilityRequests.compatible);
  expect(fixture.result.bridgeVersion).toBe(fixtures.miniBrowser.capabilityRequests.compatibleVersion);
  expect(bridge.nativePromise).not.toHaveBeenCalled();
});

it('receives every published native window state and unregisters without reading page context', async () => {
  const bridge = fakeBrowserHost();
  await platformPort.life.supports('browserPeek');
  const accept = vi.fn();
  const stop = subscribeBrowserPeekState(accept);
  for (const fixture of stateCases) {
    emit('browserPeekState', fixture.detail);
    expect(accept).toHaveBeenLastCalledWith(fixture.detail.mode === null ? null : fixture.detail);
  }
  stop(); emit('browserPeekState', paper);
  expect(accept).toHaveBeenCalledTimes(stateCases.length);
  expect(bridge.nativePromise).not.toHaveBeenCalled();
});

it('coordinates the composer tap with native consent, then reviews without sending', async () => {
  const bridge = fakeBrowserHost();
  const add = vi.fn(() => true);
  bridge.nativePromise.mockResolvedValueOnce({ok: false, error: 'consent_required'});
  await act(async () => root.render(<TutorBrowserContext draft="Existing draft" limit={5000} disabled={false} onAdd={add}/>));
  await act(async () => {bridge.emitBrowserPeekState(paper); emit('browserPeekState', paper);});
  expect(bridge.nativePromise).not.toHaveBeenCalled();
  const chip = [...host.querySelectorAll('button')].find(button => button.textContent === 'Send page to tutor')!;
  await act(async () => chip.click());
  expect(bridge.nativePromise).toHaveBeenCalledExactlyOnceWith('LemmaLife', 'browserPeekContext', {});
  expect(host.querySelector('dialog[open]')?.textContent).toContain('choose Send to tutor');
  expect(add).not.toHaveBeenCalled();
  const context = {title: paper.title, url: paper.url, selection: 'Reference excerpt'};
  bridge.nativePromise.mockResolvedValueOnce({ok: true, ...context});
  await act(async () => emit('browserPeekContextReady', {destination: 'notes'}));
  expect(bridge.nativePromise).toHaveBeenCalledTimes(1);
  await act(async () => emit('browserPeekContextReady', {destination: 'tutor'}));
  expect(bridge.nativePromise).toHaveBeenCalledTimes(2);
  expect([...host.querySelectorAll('dialog[open] dd')].map(node => node.textContent)).toEqual([context.title, context.url]);
  expect(add).not.toHaveBeenCalled();
  const confirm = [...host.querySelectorAll('button')].find(button => button.textContent === 'Add to draft')!;
  await act(async () => confirm.click());
  expect(add).toHaveBeenCalledTimes(1);
});

it('falls back directly to the legacy opener when the native mini resource is off, even with Ask saved', async () => {
  const bridge = fakeBrowserHost({miniEnabled: false});
  setBrowserLinkPreference('ask');
  await act(async () => root.render(<MiniBrowserPrompt/>));
  await expect(openMiniBrowser({url: paper.url!, from: 'reader'})).resolves.toBe('opened');
  expect(bridge.nativePromise).toHaveBeenCalledExactlyOnceWith('LemmaLife', 'browserOpen', {url: paper.url});
  expect(host.querySelector('dialog[open]')).toBeNull();
});

it('treats a failed capability handshake as unavailable and preserves the legacy opener', async () => {
  const bridge = fakeBrowserHost();
  bridge.capabilities.mockRejectedValueOnce(new Error('native capability unavailable'));
  await expect(openMiniBrowser({url: paper.url!, from: 'reader'})).resolves.toBe('opened');
  expect(bridge.nativePromise).toHaveBeenCalledExactlyOnceWith('LemmaLife', 'browserOpen', {url: paper.url});
});

it.each(['sign_in_required', 'state_changed'])('retries %s on the next activation without retrying on render', async error => {
  const bridge = fakeBrowserHost();
  bridge.capabilities.mockResolvedValueOnce({ok: false, error});
  expect(await platformPort.life.supports('browserPeek')).toBe(false);
  for (let render = 0; render < 3; render++) expect(browserPeekCapabilitySnapshot()).toBe(false);
  await Promise.resolve();
  expect(bridge.capabilities).toHaveBeenCalledTimes(1);
  expect(await platformPort.life.supports('browserPeek')).toBe(true);
  expect(browserPeekCapabilitySnapshot()).toBe(true);
  expect(bridge.capabilities).toHaveBeenCalledTimes(2);
});

it.each(['ready', 'disabled', 'owner-changed'])('buffers a one-shot restored state until discovery is %s', async outcome => {
  const bridge = fakeBrowserHost();
  let finish!: (reply: unknown) => void;
  bridge.capabilities.mockReturnValueOnce(new Promise(resolve => {finish = resolve;}));
  const add = vi.fn(() => true);
  await act(async () => root.render(<TutorBrowserContext draft="Existing draft" limit={5000} disabled={false} onAdd={add}/>));
  await act(async () => emit('browserPeekState', paper));
  expect(host.textContent).not.toContain('Send page to tutor');
  expect(bridge.nativePromise).not.toHaveBeenCalled();
  if (outcome === 'owner-changed') await act(async () => publishAuth({id: 'different-fixture-owner'}));
  await act(async () => finish({ok: true, bridgeVersion: 4, enabled: true,
    capabilities: {miniBrowser: {available: outcome !== 'disabled', permission: 'not-needed'}}}));
  expect(host.textContent?.includes('Send page to tutor')).toBe(outcome === 'ready');
  expect(bridge.nativePromise).not.toHaveBeenCalled();
  expect(add).not.toHaveBeenCalled();
});

it('preserves A24’s shown-false/null-tab reply without inventing a tab', async () => {
  const bridge = fakeBrowserHost();
  bridge.nativePromise.mockResolvedValueOnce({ok: true, shown: false, tabId: null});
  await expect(platformPort.life.browserPeek({url: paper.url!, mode: 'dock', from: 'reader'})).resolves.toEqual({shown: false, tabId: null});
});

it('starts a review from a native Send to tutor tap without requiring an earlier composer tap', async () => {
  const bridge = fakeBrowserHost();
  const add = vi.fn(() => true);
  await act(async () => root.render(<TutorBrowserContext draft="Existing draft" limit={5000} disabled={false} onAdd={add}/>));
  await act(async () => emit('browserPeekState', paper));
  expect(bridge.nativePromise).not.toHaveBeenCalled();
  bridge.nativePromise.mockResolvedValueOnce({ok: true, title: paper.title, url: paper.url});
  await act(async () => emit('browserPeekContextReady', {destination: 'tutor'}));
  expect(bridge.nativePromise).toHaveBeenCalledExactlyOnceWith('LemmaLife', 'browserPeekContext', {});
  expect(host.querySelector('dialog[open] dd')?.textContent).toBe(paper.title);
  expect(add).not.toHaveBeenCalled();
});
