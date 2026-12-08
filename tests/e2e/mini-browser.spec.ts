import {expect, test, type Page} from '@playwright/test';

type MiniHost = {
  calls: {method: string; options: unknown}[];
  dock: (layout: 'dock-bottom' | 'dock-side' | 'none') => void;
};
type MiniWindow = Window & {__miniHost: MiniHost};

async function fakeNativeHost(page: Page) {
  // Serve the built app at the actual trusted Capacitor origin. No bridge
  // security guard is disabled to make the fixture work.
  await page.route('https://localhost/**', async route => {
    const url = new URL(route.request().url());
    const response = await route.fetch({url: 'http://localhost:4173' + url.pathname + url.search});
    await route.fulfill({response});
  });
  await page.addInitScript(() => {
    const listeners = new Map<string, (state: unknown) => void>();
    const calls: {method: string; options: unknown}[] = [];
    let next = 0;
    let state: Record<string, unknown> | null = null;
    const publish = () => {for (const listener of listeners.values()) listener(state ?? {mode: 'none', tabId: ''});};
    Object.assign(window, {
      androidBridge: {postMessage: () => undefined},
      Capacitor: {
        isNativePlatform: () => true, getPlatform: () => 'android',
        PluginHeaders: [{name: 'LemmaLife', methods: [
          ...['browserOpen', 'browserPeek', 'browserPeekSet', 'browserPeekClose', 'browserPeekContext', 'browserSettingsOpen'].map(name => ({name, rtype: 'promise'})),
          {name: 'addListener'}, {name: 'removeListener'},
        ]}],
        nativePromise: async (_plugin: string, method: string, options: Record<string, unknown>) => {
          calls.push({method, options});
          if (method === 'browserPeek') {
            state = {mode: options.mode, tabId: 'fixture-tab', title: 'Reference page', url: options.url, loading: false, claude: 'none'};
            publish(); return {shown: true, tabId: 'fixture-tab'};
          }
          if (method === 'browserPeekContext') return {title: 'Reference page', url: 'https://arxiv.org/', selection: 'A selected phrase'};
          return {ok: true};
        },
        nativeCallback: (_plugin: string, method: string, options: {eventName?: string; callbackId?: string}, callback?: (data: unknown) => void) => {
          if (method === 'removeListener') {listeners.delete(options.callbackId ?? ''); return '';}
          const id = 'listener-' + ++next;
          if (options.eventName === 'browserPeekState' && callback) {listeners.set(id, callback); if (state) queueMicrotask(() => callback(state));}
          return id;
        },
      },
      __miniHost: {
        calls,
        dock: (layout: 'dock-bottom' | 'dock-side' | 'none') => {
          document.documentElement.style.setProperty('--lemma-peek', layout);
          state = layout === 'none' ? null : {mode: 'dock', tabId: 'fixture-tab', title: 'Reference page', url: 'https://arxiv.org/', loading: false, claude: 'none'};
          publish();
        },
      },
    });
  });
}

test('OS-L48: a 390×844 native workspace keeps focused work usable through dock, keyboard strip, and restore', async ({page}) => {
  await page.setViewportSize({width: 390, height: 844});
  await fakeNativeHost(page);
  await page.goto('https://localhost/lemma/?demo=1&flags=v7Shell,v6Shell,miniBrowser,browserLinks#/');
  const shell = page.locator('.v7-shell');
  await expect(shell).toBeVisible();
  await page.getByRole('navigation', {name: 'Page actions'}).getByRole('button', {name: 'Search', exact: true}).click();
  const search = page.getByRole('dialog', {name: 'Search', exact: true});
  const input = search.getByRole('combobox', {name: 'Search', exact: true});
  await input.fill('arxiv.org');
  await input.press('Alt+Enter');
  await expect.poll(() => page.evaluate(() => (window as MiniWindow).__miniHost.calls.filter(call => call.method === 'browserPeek'))).toEqual([
    {method: 'browserPeek', options: {url: 'https://arxiv.org/', mode: 'float', from: 'search'}},
  ]);

  await page.evaluate(() => (window as MiniWindow).__miniHost.dock('dock-bottom'));
  await page.setViewportSize({width: 390, height: 422});
  await expect(shell).toHaveAttribute('data-lemma-peek', 'dock-bottom');
  await expect(input).toBeFocused();
  await expect(input).toHaveValue('arxiv.org');
  await expect(input).toBeInViewport({ratio: 1});
  await input.fill('topology');
  // The native browser collapses to its strip while the workspace keyboard is open.
  await page.setViewportSize({width: 390, height: 600});
  await expect(input).toBeFocused();
  await expect(input).toHaveValue('topology');
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  expect(await input.evaluate(node => {
    const rect = node.getBoundingClientRect();
    return rect.top >= 0 && rect.bottom <= innerHeight && rect.right <= innerWidth;
  })).toBe(true);
  expect(await page.evaluate(() => (window as MiniWindow).__miniHost.calls.some(call => call.method === 'browserPeekContext'))).toBe(false);

  await page.evaluate(() => (window as MiniWindow).__miniHost.dock('none'));
  await page.setViewportSize({width: 390, height: 844});
  await expect(shell).not.toHaveAttribute('data-lemma-peek');
  await expect(input).toBeFocused();
  await expect(input).toHaveValue('topology');
});
