/** Kept links from the former Money screen families. Never carry Money text in a URL. */
export type MoneyRedirect = { to: string; state?: { reviewId: string } };

const destinations: Readonly<Record<string, string>> = {
  '/money/overview': '/money',
  '/money/outlook': '/money',
  '/money/cash-outlook': '/money',
  '/money/forecast': '/money',
  '/money/forecast/chart': '/money',
  '/money/spend/forecast': '/money',
  '/money/review': '/money/to-review',
  '/money/to-check': '/money/to-review',
  '/money/inbox': '/money/to-review',
  '/money/proposals': '/money/to-review',
  '/money/spend/review': '/money/to-review',
  '/money/spend/bills': '/money/bills',
  '/money/spend/envelopes': '/money/budgets',
  '/money/spend/rules': '/money/rules',
  '/money/imports': '/money/import',
  '/money/accounts/new/preview': '/money/accounts',
  '/money/log/preview': '/money/spend',
  '/money/log/created': '/money/spend',
  '/money/invest/add/preview': '/money/invest',
  '/money/supplies/add/preview': '/money/supplies',
  '/money/receipt/preview': '/money/spend',
  '/money/import/preview': '/money/import',
  '/money/import/preview/duplicates': '/money/import',
  '/money/invest/import/preview': '/money/invest/import',
  '/money/invest/kite/preview': '/money/invest/kite',
  '/money/connections/preview': '/money/connections',
};

export function v8MoneyRedirect(pathname: string, areaPages = false): MoneyRedirect | null {
  const path = pathname.replace(/\/$/, '');
  if (areaPages && path === '/money/forecast') return null;
  if (areaPages && ['/money/forecast/chart', '/money/spend/forecast', '/money/outlook', '/money/cash-outlook'].includes(path)) return { to: '/money/forecast' };
  const to = destinations[path];
  if (to) return { to };
  const proposal = /^\/money\/(?:inbox|proposals)\/([^/]+)(?:\/(?:approval-preview|reviewed|preview))?$/.exec(path);
  if (proposal) return { to: '/money/to-review', state: { reviewId: proposal[1] } };
  const correction = /^\/money\/spend\/e\/([^/]+)\/(?:replace\/preview|corrected)$/.exec(path);
  if (correction) return { to: `/money/spend/e/${correction[1]}` };
  const statement = /^\/money\/import\/([^/]+)\/(?:commit|committed|duplicates)$/.exec(path);
  if (statement) return { to: `/money/import/${statement[1]}` };
  // Retired fixture and confirmation suffixes cannot become product pages.
  const retired = /\/(?:sample|fixture|preview|created|reviewed|corrected)$/.exec(path);
  if (retired) return { to: '/money' };
  return null;
}

/** Only a known in-app path can be an overlay's return destination. */
export function moneySheetReturnPath(value: unknown, fallback = '/money/spend'): string {
  return typeof value === 'string' && /^\/(?!\/)[a-z0-9/_-]*$/i.test(value) && value !== '/money/log' ? value : fallback;
}
