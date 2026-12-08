import {vi} from 'vitest';

const methods = ['lifeCapabilities', 'browserOpen', 'browserPeek', 'browserPeekSet', 'browserPeekClose', 'browserPeekContext', 'browserSettingsOpen'];

export function fakeBrowserHost(options: {methods?: string[]; platform?: string; miniEnabled?: boolean} = {}) {
  const platform = options.platform ?? 'android';
  const advertised = [...(options.methods ?? methods)];
  if (advertised.includes('browserPeek') && !advertised.includes('lifeCapabilities')) advertised.push('lifeCapabilities');
  const headers = [{name: 'LemmaLife', methods: advertised.map(name =>
    name === 'addListener' || name === 'removeListener' ? {name} : {name, rtype: 'promise'})}];
  const capabilities = vi.fn(async (): Promise<unknown> => ({ok: true, bridgeVersion: 4, enabled: true,
    capabilities: {miniBrowser: {available: options.miniEnabled ?? true, permission: 'not-needed'}}}));
  const nativePromise = vi.fn(async (_plugin: string, method: string, _options: unknown): Promise<unknown> => {
    if (method === 'browserPeek') return {ok: true, shown: true, tabId: 'tab-1'};
    if (method === 'browserPeekContext') return {ok: false, error: 'consent_required'};
    return {ok: true};
  });
  const nativeCallback = vi.fn();
  vi.stubGlobal('androidBridge', {postMessage: vi.fn()});
  vi.stubGlobal('Capacitor', {
    getPlatform: () => platform, isNativePlatform: () => platform !== 'web', PluginHeaders: headers,
    nativePromise: (plugin: string, method: string, args: unknown) => method === 'lifeCapabilities' ? capabilities() : nativePromise(plugin, method, args), nativeCallback,
  });
  return {
    nativePromise, nativeCallback, capabilities, headers,
    emitBrowserPeekState: (payload: unknown) => window.dispatchEvent(new CustomEvent('browserPeekState', {detail: payload})),
  };
}
