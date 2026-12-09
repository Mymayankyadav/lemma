import type {Page} from '@playwright/test';

export type BrowserCall = {method: string; options: Record<string, unknown>};
export type BrowserOutcome = 'opened' | 'unsupported' | 'failed';
export type BrowserFixture = {
  open?: BrowserOutcome;
  newTab?: 'available' | 'unsupported';
  tabCount?: number;
  sessions?: 'active' | 'unsupported';
};
export type BrowserTabs = {count: number; selected: string};

/** Shared with the adapter regression test; keep this function self-contained for addInitScript. */
export function installOsL51AndroidBrowser(fixture: BrowserOutcome | BrowserFixture) {
  const config: BrowserFixture = typeof fixture === 'string' ? {open: fixture} : fixture;
  localStorage.setItem('lemma.android.welcomeSeen', 'true');
  const calls: BrowserCall[] = [];
  const tabs = {count: config.tabCount ?? 1, selected: 'https://example.org/selected'};
  const methods = ['browserOpen'];
  if (config.newTab) methods.push('browserNewTab');
  if (config.sessions) methods.push('browserSessions');
  Object.assign(window, {osL51BrowserCalls: calls, osL51BrowserTabs: tabs, androidBridge: {postMessage() {}}});
  Object.assign(window, {Capacitor: {
    isNativePlatform: () => true,
    getPlatform: () => 'android',
    PluginHeaders: [{name: 'LemmaLife', methods: methods.map(name => ({name, rtype: 'promise'}))}],
    nativePromise: async (_plugin: string, method: string, options: Record<string, unknown>) => {
      calls.push({method, options});
      if (method === 'browserNewTab' && config.newTab === 'available') {
        if (tabs.count >= 24) return {ok: false, error: 'tab_limit'};
        tabs.count++;
        tabs.selected = 'about:blank';
        return {ok: true};
      }
      if (method === 'browserSessions' && config.sessions === 'active') {
        return {ok: true, sessions: [{id: 'bound-watch', kind: 'watch', state: 'active', task: 'Read',
          endsAt: new Date(Date.now() + 60_000).toISOString()}]};
      }
      if (method !== 'browserOpen' || config.open === 'unsupported') return {ok: false, error: 'unsupported'};
      if (config.open === 'failed') return {ok: false, error: 'policy_denied'};
      if (typeof options.url === 'string') tabs.selected = options.url;
      return {ok: true};
    },
  }});
}
export async function serveOsL51WebView(page: Page, baseURL: string | undefined) {
  if (!baseURL) throw new Error('The fixture requires the Playwright web server');
  const origin = 'https://localhost';
  // Keep the real platform port's trusted-origin check active.
  await page.route(`${origin}/lemma/**`, async route => {
    const {pathname, search} = new URL(route.request().url());
    const response = await route.fetch({url: new URL(pathname + search, baseURL).href, maxRetries: 1});
    await route.fulfill({response});
  });
  return origin;
}
