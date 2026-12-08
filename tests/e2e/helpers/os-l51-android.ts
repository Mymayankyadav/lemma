export type BrowserCall = {method: string; options: Record<string, unknown>};
export type BrowserOutcome = 'opened' | 'unsupported' | 'failed';

/** Shared with the adapter regression test; keep this function self-contained for addInitScript. */
export function installOsL51AndroidBrowser(outcome: BrowserOutcome) {
  localStorage.setItem('lemma.android.welcomeSeen', 'true');
  const calls: BrowserCall[] = [];
  Object.assign(window, {osL51BrowserCalls: calls, androidBridge: {postMessage() {}}});
  Object.assign(window, {Capacitor: {
    isNativePlatform: () => true,
    getPlatform: () => 'android',
    PluginHeaders: [{name: 'LemmaLife', methods: [{name: 'browserOpen', rtype: 'promise'}]}],
    nativePromise: async (_plugin: string, method: string, options: Record<string, unknown>) => {
      calls.push({method, options});
      return outcome === 'opened' ? {ok: true} : {ok: false, error: outcome === 'unsupported' ? 'unsupported' : 'policy_denied'};
    },
  }});
}
