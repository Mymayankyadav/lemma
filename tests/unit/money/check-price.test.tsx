// @vitest-environment-options {"url":"https://localhost/lemma/"}
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { publishAuth } from '../../../src/data/authBoundary';
import { setMoneyApiForTests } from '../../../src/data/money';
import { createDemoMoneyApi } from '../../../src/data/money/demo';
import { buildMoneyPersona, moneyId } from '../../../src/data/money/persona';
import MoneyPage from '../../../src/features/money/Page';
import {readDecisionQuestion} from '../../../src/features/money/decisionQuestion';
import { clearToasts, ToastHost } from '../../../src/ui/Toast';

const owner = 'price-check-fixture-owner';
const wishName = 'Gel pens & blue #2';
const decisionName = 'Desk lamp / warm';
const storePayee = 'Fixture Books';
const supplyName = 'Oat milk + vanilla';
const symbol = 'FIXTURE-B';
const decisionId = moneyId(801);
const planId = moneyId(802);

function snapshotFixture(shoppingTitle: string, supplyLabel: string) {
  const snapshot = buildMoneyPersona();
  snapshot.mode = 'live';
  snapshot.payees = [{ id: moneyId(803), version: 1, label: 'Fixture payee', source: 'saved' }];
  snapshot.wishlist = [{ id: moneyId(804), version: 1, title: `${wishName} ₹8,765 · ${storePayee}`, amountMinor: 876_500,
    checkOn: '2026-11-30', addedOn: '2026-11-28', status: 'waiting' }];
  snapshot.decisions = [{ id: decisionId, version: 1, title: `${decisionName} · ${storePayee}`, kind: 'purchase', code: 'D-PRICE', status: 'chosen',
    verdict: 'buy', summary: 'Decision for Fixture payee with a ₹98,765 balance', amountMinor: 123_400, currency: 'INR',
    asOf: snapshot.asOf, expiresAt: snapshot.asOf, watermark: snapshot.watermark, grade: 'reported', chosenKey: 'buy',
    facts: [], options: [], rules: [], assumptions: [], questions: [], evidenceIds: [] }];
  snapshot.supplies[0].label = supplyLabel;
  snapshot.shoppingList = [{ id: moneyId(805), version: 1, title: shoppingTitle, supplyId: snapshot.supplies[0].id,
    status: 'needed', quantity: '79', neededOn: '2026-11-30' }];
  snapshot.investPlans = [{ id: planId, version: 1, status: 'accepted', kind: 'rebalance', watermark: snapshot.watermark,
    createdAt: snapshot.asOf, legs: [
      { symbol: 'FIXTURE-A', exchange: 'NSE', side: 'SELL', quantity: 8, priceMinor: 443_210 },
      { symbol, exchange: 'BSE', side: 'BUY', quantity: 17, priceMinor: 532_100 },
    ] }];
  return snapshot;
}

let unmount: (() => Promise<void>) | undefined;
beforeEach(() => {
  window.localStorage.clear();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  publishAuth({ id: owner });
});
afterEach(async () => {
  await unmount?.();
  unmount = undefined;
  setMoneyApiForTests();
  clearToasts();
  publishAuth(null);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/lemma/');
});

function mountMoney({ enabled = true, peek = true, platform = 'android', question = '', wishTitle = '', shoppingTitle = '', supplyLabel = supplyName, v8 = false } = {}) {
  const flags = `money,moneySupplies,moneyInvest,moneyExecute,${enabled ? 'miniBrowser' : '-miniBrowser'},${v8 ? 'v8Look' : '-v8Look'}`;
  window.history.replaceState(null, '', `/lemma/?demo=0&flags=${flags}`);
  const native = vi.fn(async (_plugin: string, method: string, _options: { url: string }): Promise<unknown> =>
    method === 'browserPeek' ? { shown: true, tabId: 'test-tab' } : { ok: true });
  vi.stubGlobal('androidBridge', { postMessage: vi.fn() });
  vi.stubGlobal('Capacitor', {
    isNativePlatform: () => platform !== 'web', getPlatform: () => platform,
    nativePromise: (plugin: string, method: string, options: {url: string}) => method === 'lifeCapabilities'
      ? Promise.resolve({ok: true, bridgeVersion: 4, enabled: true, capabilities: {miniBrowser: {available: peek, permission: 'not-needed'}}})
      : native(plugin, method, options),
    PluginHeaders: [{ name: 'LemmaLife', methods: [
      { name: 'browserOpen', rtype: 'promise' }, ...(peek ? [{ name: 'browserPeek', rtype: 'promise' }, {name: 'lifeCapabilities', rtype: 'promise'}] : []),
    ] }],
  });
  const snapshot = snapshotFixture(shoppingTitle, supplyLabel);
  if (wishTitle) snapshot.wishlist[0].title = wishTitle;
  if (question) {
    const parsed = readDecisionQuestion(question, 'purchase', snapshot.categories, '2026-12-09');
    const title = [parsed.title, parsed.store].filter(Boolean).join(' · ').slice(0, 200);
    snapshot.decisions[0].title = title;
    snapshot.wishlist[0].title = title;
  }
  const moneyCommand = vi.fn();
  const kitePlanDecision = vi.fn();
  setMoneyApiForTests({ ...createDemoMoneyApi(), mode: 'live', snapshot: async () => snapshot,
    command: moneyCommand, kitePlanDecision, executionStatus: async () => null });
  const query = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  query.setQueryData(['money', owner, 'snapshot'], snapshot);
  const container = document.createElement('div');
  document.body.append(container);
  const root = createRoot(container);
  unmount = async () => { await act(async () => root.unmount()); query.clear(); container.remove(); };
  const visit = async (path: string) => {
    await act(async () => root.render(<QueryClientProvider client={query}>
      <MemoryRouter key={path} initialEntries={[path]}><MoneyPage/><ToastHost/></MemoryRouter>
    </QueryClientProvider>));
    await flushQueryNotifications();
  };
  const findButton = (label: string) => [...container.querySelectorAll('button')].find(button => button.textContent?.trim() === label);
  const switchFor = (label: string) => [...container.querySelectorAll('label')].find(node => node.textContent?.trim() === label)
    ?.querySelector<HTMLInputElement>('[role="switch"]');
  return { container, native, moneyCommand, kitePlanDecision, visit, findButton, switchFor };
}

const click = async (node: HTMLElement | undefined | null) => {
  expect(node).toBeTruthy();
  await act(async () => node!.click());
};
const flushQueryNotifications = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });

const lookupInput = (container: HTMLElement) => container.querySelector<HTMLInputElement>('input[name="lookupItem"]');
async function enterItemName(container: HTMLElement, name: string) {
  const input = lookupInput(container);
  expect(input).toBeTruthy();
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, name);
    input!.dispatchEvent(new Event('input', {bubbles: true}));
  });
}

async function searchByItemName({container, findButton, native}: ReturnType<typeof mountMoney>, name: string, site = 'Google Search') {
  await click(findButton('Check price'));
  expect(lookupInput(container)?.value).toBe('');
  expect(findButton(site)?.disabled).toBe(true);
  expect(native).not.toHaveBeenCalled();
  await enterItemName(container, name);
  expect(native).not.toHaveBeenCalled();
  await click(findButton(site));
}

const surfaces = [
  { label: 'wishlist', path: '/money/wishlist', row: wishName, name: wishName, original: 'Check again', needsName: true, slot: 'wishlist' },
  { label: 'purchase decision', path: `/money/d/${decisionId}`, name: decisionName, original: 'Check with today’s evidence', needsName: true, slot: 'decision' },
  { label: 'shopping list', path: '/money/supplies/list', row: supplyName, name: supplyName, original: 'Mark bought', needsName: true, slot: 'shopping-list' },
  { label: 'Kite basket', path: `/money/invest/plans/${planId}/basket`, name: symbol, original: 'Check affordability and orders', slot: 'kite-basket' },
];

describe.each([
  { layout: 'legacy', flag: 'on', enabled: true, v8: false },
  { layout: 'legacy', flag: 'off', enabled: false, v8: false },
  { layout: 'v8', flag: 'on', enabled: true, v8: true },
  { layout: 'v8', flag: 'off', enabled: false, v8: true },
])('Check price in $layout Money with the flag $flag', ({ enabled, v8 }) => {
  it.each(surfaces)('checks the $label entry point', async ({ path, row, name, original, needsName, slot }) => {
    const money = mountMoney({ enabled, v8 });
    const { container, native, moneyCommand, kitePlanDecision, visit, findButton, switchFor } = money;
    await visit('/money/settings');
    expect(Boolean(switchFor('Google Search'))).toBe(enabled);
    if (enabled) await click(switchFor('Google Search'));
    await visit(path);
    if (row) {
      const item = [...container.querySelectorAll<HTMLButtonElement>('button.money-row-action, button.v8-list-main')]
        .find(button => button.querySelector('.money-row-title, .v8-list-title')?.textContent?.startsWith(row));
      await click(item);
    }
    await vi.waitFor(async () => {
      await flushQueryNotifications();
      expect(findButton(original)).toBeDefined();
    });
    const checkNamedPrice = (item: string) => container.querySelector<HTMLButtonElement>(`button[aria-label="Check price for ${item}"]`);
    const basket = slot === 'kite-basket';
    if (basket) {
      const basketItems = container.querySelector('[aria-label="Basket items"]');
      if (v8) expect(basketItems?.textContent).toContain('Holding');
      expect(checkNamedPrice(symbol)).toBeNull();
      expect(container.textContent).not.toContain(symbol);
      expect(native).not.toHaveBeenCalled();
      await click(findButton('Show amounts'));
      await click(findButton('Show on this screen only'));
      if (v8 || enabled) expect(container.textContent).toContain(symbol);
      expect(Boolean(checkNamedPrice('FIXTURE-A'))).toBe(enabled);
    }
    const action = needsName ? findButton('Check price') : checkNamedPrice(name);
    expect(Boolean(action)).toBe(enabled);
    if (v8) {
      expect(container.querySelector(`[data-money-check-price-slot="${slot}"]`)).toBeTruthy();
      if (enabled && !basket) expect(action?.closest(`[data-money-check-price-slot="${slot}"]`)).toBeTruthy();
    }
    if (!enabled) expect(findButton('Check price')).toBeUndefined();
    expect(native).not.toHaveBeenCalled();
    if (enabled) {
      if (needsName) await searchByItemName(money, name);
      else {
        await click(action);
        expect(lookupInput(container)).toBeNull();
      }
      expect(native).toHaveBeenCalledExactlyOnceWith('LemmaLife', 'browserPeek', {
        url: expect.any(String), mode: 'float', from: 'money',
      });
      const url = new URL(native.mock.calls[0][2].url);
      expect(url.origin + url.pathname).toBe('https://www.google.com/search');
      expect([...url.searchParams]).toEqual([['q', name]]);
      expect(url.hash).toBe('');
      expect(url.username + url.password).toBe('');
    }
    expect(moneyCommand).not.toHaveBeenCalled();
    expect(kitePlanDecision).not.toHaveBeenCalled();
  });
});

it('lets the Owner choose a destination when multiple shopping sites are selected', async () => {
  const { container, native, visit, findButton, switchFor } = mountMoney();
  await visit('/money/settings');
  await click(switchFor('Amazon India'));
  await click(switchFor('Flipkart'));
  await visit(`/money/d/${decisionId}`);
  await click(findButton('Check price'));
  expect(findButton('Amazon India')?.disabled).toBe(true);
  expect(findButton('Flipkart')?.disabled).toBe(true);
  expect(findButton('Google Search')).toBeUndefined();
  expect(native).not.toHaveBeenCalled();
  await enterItemName(container, decisionName);
  expect(native).not.toHaveBeenCalled();
  await click(findButton('Flipkart'));
  expect(native).toHaveBeenCalledExactlyOnceWith('LemmaLife', 'browserPeek', {
    url: 'https://www.flipkart.com/search?q=Desk+lamp+%2F+warm', from: 'money', mode: 'float',
  });
});

it('requires a destination selected by the current Owner', async () => {
  const { container, native, visit, findButton, switchFor } = mountMoney();
  await visit('/money/settings');
  await click(switchFor('Amazon India'));
  await visit(`/money/d/${decisionId}`);
  await click(findButton('Check price'));
  await enterItemName(container, decisionName);
  await act(async () => publishAuth({ id: 'another-fixture-owner' }));
  expect(lookupInput(container)).toBeNull();
  await visit('/money/settings');
  await vi.waitFor(async () => {
    await flushQueryNotifications();
    expect(switchFor('Amazon India')?.checked).toBe(false);
  });
  await visit(`/money/d/${decisionId}`);
  await click(findButton('Check price'));
  const settings = [...container.querySelectorAll('a')].find(link => link.textContent === 'Choose shopping sites');
  expect(settings?.getAttribute('href')).toBe('/money/settings');
  expect(native).not.toHaveBeenCalled();
});

it('uses the full native browser when the host only supports browserOpen', async () => {
  const money = mountMoney({ peek: false });
  const { native, visit, switchFor } = money;
  await visit('/money/settings');
  await click(switchFor('Amazon India'));
  await visit(`/money/d/${decisionId}`);
  await searchByItemName(money, decisionName, 'Amazon India');
  expect(native).toHaveBeenCalledExactlyOnceWith('LemmaLife', 'browserOpen', {
    url: 'https://www.amazon.in/s?k=Desk+lamp+%2F+warm',
  });
});

it('reports a refused browser launch without trying the legacy browser or opening a web window', async () => {
  const money = mountMoney();
  const { container, native, visit, findButton, switchFor } = money;
  const webOpen = vi.spyOn(window, 'open');
  native.mockResolvedValueOnce({ ok: false, error: 'policy_denied' });
  await visit('/money/settings');
  await click(switchFor('Amazon India'));
  await visit(`/money/d/${decisionId}`);
  await searchByItemName(money, decisionName, 'Amazon India');
  expect(native).toHaveBeenCalledTimes(1);
  expect(native.mock.calls[0][1]).toBe('browserPeek');
  expect(webOpen).not.toHaveBeenCalled();
  expect(container.textContent).toContain('Could not open the browser');
  expect(findButton('Check price')?.disabled).toBe(false);
});

it.each(['web', 'ios'])('leaves the %s Money screens unchanged', async platform => {
  const { native, visit, findButton, switchFor } = mountMoney({ platform });
  await visit('/money/settings');
  expect(switchFor('Google Search')).toBeUndefined();
  await visit(`/money/d/${decisionId}`);
  expect(findButton('Check price')).toBeUndefined();
  expect(native).not.toHaveBeenCalled();
});


it.each(surfaces.slice(0, 2))('never includes the separate store/payee saved in a $label title', async ({path, row, name}) => {
  const money = mountMoney();
  const {container, native, visit, switchFor} = money;
  await visit('/money/settings'); await click(switchFor('Google Search')); await visit(path);
  if (row) await click([...container.querySelectorAll<HTMLButtonElement>('button.money-row-action')]
    .find(button => button.querySelector('.money-row-title')?.textContent?.startsWith(row)));
  await searchByItemName(money, name);
  expect(native).toHaveBeenCalledTimes(1);
  const url = new URL(native.mock.calls[0][2].url);
  expect([...url.searchParams]).toEqual([['q', name]]);
  expect(decodeURIComponent(url.href)).not.toContain(storePayee);
  expect(url.search).not.toContain('8765');
});

describe.each([
  {price: 'for 2k or 3k', title: 'desk lamp or 3k'},
  {price: 'for ₹2000–3000', title: 'desk lamp for –3000'},
  {price: 'for ₹2000−3000', title: 'desk lamp for −3000'},
  {price: 'for 2000–3000', title: 'desk lamp –3000'},
  {price: 'for 2000 to 3000', title: 'desk lamp to 3000'},
  {price: 'for 2000 up to 3000', title: 'desk lamp up to 3000'},
  {price: 'for 2000 upto 3000', title: 'desk lamp upto 3000'},
  {price: 'for 2000 / 3000', title: 'desk lamp / 3000'},
  {price: 'for 2000 ~ 3000', title: 'desk lamp ~ 3000'},
  {price: 'for 2000 through 3000', title: 'desk lamp through 3000'},
  {price: 'for 2000 thru 3000', title: 'desk lamp thru 3000'},
  {price: 'for २००० से ३०००', title: 'desk lamp से 3000'},
  {price: 'between ₹2000 and 3000', title: 'desk lamp between and 3000'},
  {price: 'between 2000 and ₹3000', title: 'desk lamp between 2000 and', amount: '3000'},
  {price: 'between 2,000 and ₹3,000', title: 'desk lamp between 2', store: '000 and from Fixture Books', amount: '3000'},
  {price: 'between ₹2k and 3k', title: 'desk lamp between and 3k'},
  {price: 'for ₹2000 till 3000', title: 'desk lamp for till 3000'},
  {price: 'for ₹2000 / 3000 each', title: 'desk lamp for / 3000 each'},
  {price: 'for ₹2000 with a budget of 3000', title: 'desk lamp for with a budget of 3000'},
  {price: 'for ₹2000 with a 3000 budget', title: 'desk lamp for with a 3000 budget'},
  {price: 'for ₹2000 plus 300 shipping', title: 'desk lamp for plus 300 shipping'},
  {price: 'for ₹2000 plus 300 in shipping', title: 'desk lamp for plus 300 in shipping'},
  {price: 'for ₹2000 with shipping 300', title: 'desk lamp for with shipping 300'},
  {price: 'for ₹2000 and 300 tax', title: 'desk lamp for and 300 tax'},
])('Check price after capture with $price', ({price, title, store = 'Fixture Books', amount = '2000'}) => {
  it.each(['purchase decision', 'wishlist'])('keeps prices out of a capture-created %s lookup', async surface => {
    const question = `Should I buy a desk lamp ${price} from Fixture Books?`;
    const parsed = readDecisionQuestion(question, 'purchase', [], '2026-12-09');
    expect(parsed).toMatchObject({title, store, amount});
    const money = mountMoney({question});
    const {container, native, visit, switchFor} = money;
    await visit('/money/settings'); await click(switchFor('Google Search'));
    await visit(surface === 'wishlist' ? '/money/wishlist' : `/money/d/${decisionId}`);
    if (surface === 'wishlist') await click([...container.querySelectorAll<HTMLButtonElement>('button.money-row-action')]
      .find(button => button.querySelector('.money-row-title')?.textContent?.startsWith('desk lamp')));
    await searchByItemName(money, 'desk lamp');
    expect(native).toHaveBeenCalledTimes(1);
    expect([...new URL(native.mock.calls[0][2].url).searchParams]).toEqual([['q', 'desk lamp']]);
  });
});

it.each([
  '₹2000–3000', '₹2k–3k', '₹2k', '₹2000 to 3000', 'for 2000 to 3000', 'between 2000 and 3000', 'between ₹2000 and ₹3000',
  'between ₹2k and 3k',
])('keeps a saved %s price out of a wishlist lookup', async price => {
  const money = mountMoney({wishTitle: `desk lamp ${price} · Fixture Books`});
  const {container, native, visit, switchFor} = money;
  await visit('/money/settings'); await click(switchFor('Google Search')); await visit('/money/wishlist');
  await click([...container.querySelectorAll<HTMLButtonElement>('button.money-row-action')]
    .find(button => button.querySelector('.money-row-title')?.textContent?.startsWith('desk lamp')));
  await searchByItemName(money, 'desk lamp');
  expect(native).toHaveBeenCalledTimes(1);
  expect([...new URL(native.mock.calls[0][2].url).searchParams]).toEqual([['q', 'desk lamp']]);
});

it.each([
  'USB-C to 3.5mm adapter X-3000', 'Label printer with 300 shipping labels',
  'Case for 3D printer', 'Adapter for 3.5mm jack', 'Cover for 13-inch MacBook Air',
])('retains the chosen item name %s', async item => {
  const money = mountMoney({wishTitle: item});
  const {container, native, visit, switchFor} = money;
  await visit('/money/settings'); await click(switchFor('Google Search')); await visit('/money/wishlist');
  await click([...container.querySelectorAll<HTMLButtonElement>('button.money-row-action')]
    .find(button => button.querySelector('.money-row-title')?.textContent === item));
  await searchByItemName(money, item);
  expect(native).toHaveBeenCalledTimes(1);
  expect([...new URL(native.mock.calls[0][2].url).searchParams]).toEqual([['q', item]]);
});

it('requires the Owner’s item name when a shopping title differs from its tracked supply', async () => {
  const shoppingTitle = `${supplyName} ₹800 from ${storePayee}`;
  const money = mountMoney({shoppingTitle});
  const {container, native, visit, switchFor} = money;
  await visit('/money/settings'); await click(switchFor('Google Search')); await visit('/money/supplies/list');
  await click([...container.querySelectorAll<HTMLButtonElement>('button.money-row-action')]
    .find(button => button.querySelector('.money-row-title')?.textContent === shoppingTitle));
  await searchByItemName(money, 'Plain oat milk');
  expect(native).toHaveBeenCalledExactlyOnceWith('LemmaLife', 'browserPeek', {
    url: 'https://www.google.com/search?q=Plain+oat+milk', mode: 'float', from: 'money',
  });
});

describe.each([false, true])('tracked supply lookup with v8=%s', v8 => {
 it.each([
   {label: 'Gel pens ₹120', masked: true},
   {label: 'Gel pens from Fixture payee with 300 in shipping', masked: false},
 ])('keeps the saved label "$label" out of the search', async ({label, masked}) => {
  const money = mountMoney({shoppingTitle: label, supplyLabel: label, v8});
  const {container, native, visit, switchFor} = money;
  await visit('/money/settings');
  await click(switchFor('Google Search'));
  await visit('/money/supplies/list');
  const row = [...container.querySelectorAll<HTMLButtonElement>('button.money-row-action, button.v8-list-main')]
    .find(button => button.querySelector('.money-row-title, .v8-list-title')?.textContent?.startsWith('Gel pens'));
  if (v8 && masked) expect(row?.textContent).toContain('hidden amount');
  await click(row);
  expect(money.findButton('Check price')?.getAttribute('aria-label')).toBe('Check price');
  await searchByItemName(money, 'Gel pens');
  expect(native).toHaveBeenCalledExactlyOnceWith('LemmaLife', 'browserPeek', {
    url: 'https://www.google.com/search?q=Gel+pens', mode: 'float', from: 'money',
  });
 });
});

it('requires a fresh nonblank item name after closing the price lookup', async () => {
  const {container, native, visit, findButton, switchFor} = mountMoney();
  await visit('/money/settings'); await click(switchFor('Google Search')); await visit(`/money/d/${decisionId}`);
  await click(findButton('Check price'));
  await enterItemName(container, '  ');
  expect(findButton('Google Search')?.disabled).toBe(true);
  await enterItemName(container, decisionName);
  expect(findButton('Google Search')?.disabled).toBe(false);
  await click(lookupInput(container)?.closest('dialog')?.querySelector<HTMLButtonElement>('button[aria-label="Close"]'));
  expect(lookupInput(container)).toBeNull();
  await click(findButton('Check price'));
  expect(lookupInput(container)?.value).toBe('');
  expect(findButton('Google Search')?.disabled).toBe(true);
  expect(native).not.toHaveBeenCalled();
});
