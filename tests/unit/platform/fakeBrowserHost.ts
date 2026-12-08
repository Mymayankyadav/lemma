import {vi} from 'vitest';

const methods = ['browserOpen', 'browserPeek', 'browserPeekSet', 'browserPeekClose', 'browserPeekContext', 'browserSettingsOpen',
  'addListener', 'removeListener'];

export function fakeBrowserHost(options: {methods?: string[]; platform?: string} = {}) {
  const platform = options.platform ?? 'android';
  const headers = [{name: 'LemmaLife', methods: (options.methods ?? methods).map(name =>
    name === 'addListener' || name === 'removeListener' ? {name} : {name, rtype: 'promise'})}];
  const nativePromise = vi.fn(async (_plugin: string, method: string, _options: unknown): Promise<unknown> => {
    if (method === 'browserOpen') return {ok: true};
    if (method === 'browserPeek') return {shown: true, tabId: 'tab-1'};
  });
  let sequence = 0;
  const listeners = new Map<string, (payload: unknown) => void>();
  const nativeCallback = vi.fn((_plugin: string, method: string, payload: {eventName: string; callbackId?: string},
    accept?: (payload: unknown) => void) => {
    const id = String(++sequence);
    if (payload.eventName === 'browserPeekState') {
      if (method === 'addListener' && accept) listeners.set(id, accept);
      if (method === 'removeListener' && payload.callbackId) listeners.delete(payload.callbackId);
    }
    return id;
  });
  vi.stubGlobal('androidBridge', {postMessage: vi.fn()});
  vi.stubGlobal('Capacitor', {
    getPlatform: () => platform, isNativePlatform: () => platform !== 'web', PluginHeaders: headers, nativePromise, nativeCallback,
  });
  return {
    nativePromise, nativeCallback, headers,
    emitBrowserPeekState: (payload: unknown) => [...listeners.values()].forEach(accept => accept(payload)),
  };
}
