// @vitest-environment-options {"url":"https://localhost/lemma/"}
import {afterEach, expect, it, vi} from 'vitest';
import {fakeBrowserHost} from './fakeBrowserHost';

afterEach(() => {vi.unstubAllGlobals(); vi.restoreAllMocks();});

it('refreshes observed capabilities when the real native adapter sets or clears its session', async () => {
  const bridge = fakeBrowserHost();
  bridge.headers.push({name: 'LemmaNative', methods: ['setSession', 'clearSession'].map(name => ({name, rtype: 'promise'}))});
  Object.assign(window.Capacitor!, {Plugins: {}});
  bridge.capabilities.mockResolvedValueOnce({ok: false, error: 'sign_in_required'});
  const {platformPort, browserPeekCapabilitySnapshot, subscribeBrowserPeekCapability} = await import('../../../src/platform/port');
  const stop = subscribeBrowserPeekCapability(vi.fn());
  try {
    expect(await platformPort.life.supports('browserPeek')).toBe(false);
    const native = await platformPort.native();
    await native.setSession({url: 'https://fixture.invalid', key: 'fixture-key', accessToken: 'fixture-token', expiresAt: 1234});
    await vi.waitFor(() => expect(browserPeekCapabilitySnapshot()).toBe(true));
    expect(bridge.capabilities).toHaveBeenCalledTimes(2);
    bridge.capabilities.mockResolvedValueOnce({ok: false, error: 'sign_in_required'});
    await native.clearSession();
    await vi.waitFor(() => expect(browserPeekCapabilitySnapshot()).toBe(false));
    expect(bridge.capabilities).toHaveBeenCalledTimes(3);
    expect(bridge.nativePromise.mock.calls.map(([plugin, method]) => [plugin, method])).toEqual([
      ['LemmaNative', 'setSession'], ['LemmaNative', 'clearSession'],
    ]);
  } finally {stop();}
});
