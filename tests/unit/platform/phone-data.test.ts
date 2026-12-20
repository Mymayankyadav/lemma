// @vitest-environment-options {"url":"https://localhost/lemma/"}
import {afterEach, beforeEach, expect, test, vi} from 'vitest';

// OS-L61: Phone data is offered only by an Android host that can open it and reports a phone data source (A29).
type Method = {name: string; rtype?: string};
const promiseMethod = (name: string): Method => ({name, rtype: 'promise'});
const capability = (available: boolean) => ({available, permission: available ? 'granted' : 'not-needed'});
const capabilities = (sources: {health?: boolean; usage?: boolean; imap?: boolean}) => ({
  ok: true, bridgeVersion: 4, enabled: true,
  capabilities: {browser: capability(true), miniBrowser: capability(false), health: capability(!!sources.health),
    usage: capability(!!sources.usage), imap: capability(!!sources.imap)},
});

function host(lifeMethods: string[]) {
  const nativePromise = vi.fn<(plugin: string, method: string, options: unknown) => Promise<unknown>>();
  vi.stubGlobal('Capacitor', {
    isNativePlatform: () => true,
    getPlatform: () => 'android',
    PluginHeaders: [{name: 'LemmaNative', methods: []}, {name: 'LemmaLife', methods: lifeMethods.map(promiseMethod)}],
    Plugins: {},
    nativePromise,
  });
  vi.stubGlobal('androidBridge', {postMessage: vi.fn()});
  return nativePromise;
}

beforeEach(() => {
  vi.resetModules();
  localStorage.clear();
  window.history.replaceState(null, '', '/lemma/');
});
afterEach(() => {
  window.history.replaceState(null, '', '/lemma/');
  vi.unstubAllGlobals();
});

test('the Canary, which reports a phone data source, can open Phone data', async () => {
  const nativePromise = host(['lifeCapabilities', 'phoneDataOpen']);
  nativePromise.mockResolvedValueOnce(capabilities({imap: true}));
  const {phoneDataAvailable} = await import('../../../src/platform/port');
  await expect(phoneDataAvailable()).resolves.toBe(true);
  await expect(phoneDataAvailable()).resolves.toBe(true);
  expect(nativePromise.mock.calls).toEqual([['LemmaLife', 'lifeCapabilities', {}]]);
});

test('the community app, an older Canary and the web do not offer it', async () => {
  let nativePromise = host(['lifeCapabilities', 'phoneDataOpen']);
  nativePromise.mockResolvedValue(capabilities({}));
  let port = await import('../../../src/platform/port');
  await expect(port.phoneDataAvailable()).resolves.toBe(false);

  vi.resetModules();
  nativePromise = host(['lifeCapabilities', 'healthStatus']);
  port = await import('../../../src/platform/port');
  await expect(port.phoneDataAvailable()).resolves.toBe(false);
  expect(nativePromise).not.toHaveBeenCalled();

  vi.resetModules();
  vi.unstubAllGlobals();
  port = await import('../../../src/platform/port');
  await expect(port.phoneDataAvailable()).resolves.toBe(false);
});

test('a refused or malformed reply is not kept, so a later visit asks again', async () => {
  const nativePromise = host(['lifeCapabilities', 'phoneDataOpen']);
  nativePromise.mockResolvedValueOnce({ok: false, error: 'state_changed'})
    .mockResolvedValueOnce({ok: true, capabilities: {imap: {available: 'yes'}}})
    .mockRejectedValueOnce(new Error('bridge gone'))
    .mockResolvedValueOnce(capabilities({health: true}));
  const {phoneDataAvailable} = await import('../../../src/platform/port');
  await expect(phoneDataAvailable()).resolves.toBe(false);
  await expect(phoneDataAvailable()).resolves.toBe(false);
  await expect(phoneDataAvailable()).resolves.toBe(false);
  await expect(phoneDataAvailable()).resolves.toBe(true);
  expect(nativePromise).toHaveBeenCalledTimes(4);
});

test('the entry follows the phoneDataEntry flag, on with Beta testing', async () => {
  const nativePromise = host(['lifeCapabilities', 'phoneDataOpen']);
  nativePromise.mockResolvedValue(capabilities({usage: true}));
  let entry = await import('../../../src/platform/phoneData');
  await expect(entry.phoneDataEntryAvailable()).resolves.toBe(false);
  expect(nativePromise).not.toHaveBeenCalled();

  vi.resetModules();
  window.history.replaceState(null, '', '/lemma/?flags=phoneDataEntry');
  entry = await import('../../../src/platform/phoneData');
  await expect(entry.phoneDataEntryAvailable()).resolves.toBe(true);

  const {resolveFlags} = await import('../../../src/flags');
  expect(resolveFlags({allowOverrides: false, betaTesting: true}).phoneDataEntry).toBe(true);
  expect(resolveFlags({allowOverrides: false, betaTesting: false}).phoneDataEntry).toBe(false);
});

test('opening calls the host once and maps its reply', async () => {
  const nativePromise = host(['lifeCapabilities', 'phoneDataOpen']);
  nativePromise.mockResolvedValueOnce({ok: true}).mockResolvedValueOnce({ok: false, error: 'unavailable'})
    .mockRejectedValueOnce(new Error('bridge gone'));
  const {openPhoneData} = await import('../../../src/platform/phoneData');
  await expect(openPhoneData()).resolves.toBe('opened');
  await expect(openPhoneData()).resolves.toBe('failed');
  await expect(openPhoneData()).resolves.toBe('failed');
  expect(nativePromise.mock.calls).toEqual([
    ['LemmaLife', 'phoneDataOpen', {}], ['LemmaLife', 'phoneDataOpen', {}], ['LemmaLife', 'phoneDataOpen', {}],
  ]);
});
