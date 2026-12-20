import { describe, expect, it } from 'vitest';
import { moneySheetReturnPath, v8MoneyRedirect } from '../../../src/features/money/v8Routes';

describe('OS-L53 kept Money links', () => {
  it.each([
    ['/money/overview', '/money'], ['/money/outlook', '/money'], ['/money/cash-outlook', '/money'],
    ['/money/forecast', '/money'], ['/money/forecast/chart', '/money'], ['/money/spend/forecast', '/money'],
    ['/money/review', '/money/to-review'], ['/money/to-check', '/money/to-review'],
    ['/money/inbox', '/money/to-review'], ['/money/proposals', '/money/to-review'], ['/money/spend/review', '/money/to-review'],
    ['/money/spend/bills', '/money/bills'], ['/money/spend/envelopes', '/money/budgets'], ['/money/spend/rules', '/money/rules'],
    ['/money/imports', '/money/import'], ['/money/accounts/new/preview', '/money/accounts'],
    ['/money/log/preview', '/money/spend'], ['/money/log/created', '/money/spend'],
    ['/money/invest/add/preview', '/money/invest'], ['/money/supplies/add/preview', '/money/supplies'],
    ['/money/receipt/preview', '/money/spend'], ['/money/import/preview/duplicates', '/money/import'],
    ['/money/invest/import/preview', '/money/invest/import'], ['/money/invest/kite/preview', '/money/invest/kite'],
    ['/money/connections/preview', '/money/connections'], ['/money/spend/e/entry-id/replace/preview', '/money/spend/e/entry-id'],
    ['/money/spend/e/entry-id/corrected', '/money/spend/e/entry-id'], ['/money/import/batch-id/committed', '/money/import/batch-id'],
  ])('redirects %s to its real destination', (from, to) => {
    expect(v8MoneyRedirect(from)).toEqual({ to });
    expect(v8MoneyRedirect(`${from}/`)).toEqual({ to });
  });

  it.each(['/money/inbox/123', '/money/proposals/123', '/money/proposals/123/approval-preview', '/money/proposals/123/reviewed'])('keeps the requested review item in navigation state: %s', path => {
    expect(v8MoneyRedirect(path)).toEqual({ to: '/money/to-review', state: { reviewId: '123' } });
  });

  it('OS-F10J gives Forecast its own page only with v12 enabled', () => {
    expect(v8MoneyRedirect('/money/forecast', true)).toBeNull();
    for (const path of ['/money/outlook', '/money/cash-outlook', '/money/forecast/chart', '/money/spend/forecast']) {
      expect(v8MoneyRedirect(path, true)).toEqual({ to: '/money/forecast' });
      expect(v8MoneyRedirect(path)).toEqual({ to: '/money' });
    }
  });

  it('leaves canonical pages alone and refuses external overlay returns', () => {
    for (const path of ['/money', '/money/to-review', '/money/log', '/money/spend', '/money/import/a']) expect(v8MoneyRedirect(path)).toBeNull();
    for (const path of ['//example.com', 'https://example.com', '/money?amount=500', '/money/log', undefined]) expect(moneySheetReturnPath(path)).toBe('/money/spend');
    expect(moneySheetReturnPath('/money/bills')).toBe('/money/bills');
    expect(moneySheetReturnPath('/')).toBe('/');
  });
});
