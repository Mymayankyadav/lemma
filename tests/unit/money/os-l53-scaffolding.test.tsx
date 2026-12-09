import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {act} from 'react';
import {createRoot} from 'react-dom/client';
import {renderToStaticMarkup} from 'react-dom/server';
import {MemoryRouter} from 'react-router';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import MoneyPage from '../../../src/features/money/Page';
import * as moneyLock from '../../../src/features/money/appLock';
import {setMoneyApiForTests} from '../../../src/data/money';
import {createDemoMoneyApi} from '../../../src/data/money/demo';
import {emptyMoneySnapshot, MONEY_PERSONA_AS_OF} from '../../../src/data/money/persona';
import type {MoneySnapshot} from '../../../src/data/money/contract';
import {demoMoneyStorage, moneyScreenFixture, moneyScreenGroups, reviewPath, scaffolding} from '../../fixtures/os-f6-money';

const screens = [
  ['money-overview', '/money', 'overview'],
  ['money-review', reviewPath, 'review'],
  ['money-log', '/money/log', 'overview'],
  ...Object.values(moneyScreenGroups).flat(),
] as const;

let oldLocation: string;
let oldDemo: string | null;

beforeEach(() => {
  oldLocation = window.location.href;
  oldDemo = sessionStorage.getItem('lemma.demo');
  window.history.replaceState(null, '', '/?demo=1&flags=v8Look,money,moneySupplies,moneyInvest,moneyChat,moneyAdvanced');
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
});

afterEach(() => {
  setMoneyApiForTests();
  window.history.replaceState(null, '', oldLocation);
  if (oldDemo === null) sessionStorage.removeItem('lemma.demo');
  else sessionStorage.setItem('lemma.demo', oldDemo);
  vi.unstubAllGlobals();
});

function mountMoney(path: string, snapshot: MoneySnapshot) {
  const storage = new Map([[demoMoneyStorage, JSON.stringify({state: snapshot})]]);
  setMoneyApiForTests(createDemoMoneyApi({storage: {
    getItem: key => storage.get(key) ?? null,
    setItem: (key, value) => { storage.set(key, value); },
  }}));
  const client = new QueryClient({defaultOptions: {queries: {retry: false}}});
  client.setQueryData(['money', 'demo:default', 'snapshot'], snapshot);
  return {
    client,
    page: <QueryClientProvider client={client}><MemoryRouter initialEntries={[path]}><MoneyPage/></MemoryRouter></QueryClientProvider>,
  };
}

function expectProductCopy(host: ParentNode, view: string) {
  const main = host.querySelector('main.money-page');
  expect(main?.getAttribute('data-view')).toBe(view);
  expect(main?.querySelector('header h1')?.textContent?.trim()).toBeTruthy();
  const texts = Array.from(host.querySelectorAll('main.money-page, dialog[open]')).flatMap(surface => {
    const textNodes = document.createTreeWalker(surface, NodeFilter.SHOW_TEXT);
    const content: string[] = [];
    for (let node = textNodes.nextNode(); node; node = textNodes.nextNode()) content.push(node.textContent ?? '');
    return [...content, ...Array.from(surface.querySelectorAll('[aria-label], [title]')).flatMap(element =>
      [element.getAttribute('aria-label') ?? '', element.getAttribute('title') ?? ''])];
  });
  expect(texts.filter(copy => scaffolding.test(copy))).toEqual([]);
}

describe('OS-L53 Money product copy', () => {
  it.each(screens)('renders %s without design scaffolding in initial and settled markup', async (_, path, view) => {
    const {client, page} = mountMoney(path, moneyScreenFixture());
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    try {
      const initial = document.createElement('template');
      // The server lock snapshot is intentionally locked. This render audits the product copy after unlock.
      const lock = vi.spyOn(moneyLock, 'useMoneyLocked').mockReturnValue(false);
      try { initial.innerHTML = renderToStaticMarkup(page); }
      finally { lock.mockRestore(); }
      expectProductCopy(initial.content, view);
      await act(async () => root.render(page));
      await act(async () => {
        await vi.waitFor(() => expect(client.isFetching()).toBe(0));
      });
      expectProductCopy(host, view);
      if (path === '/money/log') expect(host.querySelector('dialog[open]')?.textContent).toContain('Log money');
    } finally {
      await act(async () => root.unmount());
      client.clear();
      host.remove();
    }
  });

  it.each([['/money', 'overview'], ['/money/import', 'import'], ['/money/invest/rebalance', 'invest'],
    ['/money/invest/import', 'invest-import'], [reviewPath, 'review']])('keeps first-use %s free of design scaffolding', async (path, view) => {
    const {client, page} = mountMoney(path, emptyMoneySnapshot('demo', MONEY_PERSONA_AS_OF));
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    try {
      await act(async () => root.render(page));
      await act(async () => {
        await vi.waitFor(() => expect(client.isFetching()).toBe(0));
      });
      expectProductCopy(host, view);
    } finally {
      await act(async () => root.unmount());
      client.clear();
      host.remove();
    }
  });
});
