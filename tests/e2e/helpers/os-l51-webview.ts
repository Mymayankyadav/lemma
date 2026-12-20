import {test as base, type Page} from '@playwright/test';

export async function withOsL51WebView(page: Page, baseURL: string | undefined, use: (origin: string) => Promise<void>) {
  if (!baseURL) throw new Error('The fixture requires the Playwright web server');
  const origin = 'https://localhost';
  // Keep the real platform port's trusted-origin check active.
  await page.route(`${origin}/lemma/**`, async route => {
    const {pathname, search} = new URL(route.request().url());
    const response = await route.fetch({url: new URL(pathname + search, baseURL).href, maxRetries: 1});
    await route.fulfill({response});
  });
  try {
    await use(origin);
  } finally {
    // Keep the request context alive until every forwarded response has been fulfilled.
    await page.unrouteAll({behavior: 'wait'});
  }
}

export const test = base.extend<{webViewOrigin: string}>({
  webViewOrigin: ({page, baseURL}, use) => withOsL51WebView(page, baseURL, use),
});
