import { describe, expect, it, vi } from 'vitest';
import { buildMoneyPersona, emptyMoneySnapshot } from '../../../src/data/money/persona';
import { defaultLayout, enabledWidgets, moveWidget, readLayout, saveLayout, toggleWidget, undoLayout, widgetIds,
  type Layout } from '../../../src/data/money/workspace';
import { amountText, widgetCard } from '../../../src/features/money/workspace/widgets';

function device() {
  const values = new Map<string, string>();
  return { values, getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
    removeItem: (key: string) => { values.delete(key); } };
}
const defaults = () => defaultLayout(buildMoneyPersona(), widgetIds);
describe('Money home layout', () => {
  it('selects populated views in order, leaves an empty owner empty, and substitutes the next enabled question', () => {
    const snapshot = buildMoneyPersona();
    expect(defaults().order).toEqual(['available', 'spending', 'inventory']);
    expect(defaultLayout(emptyMoneySnapshot('demo'), widgetIds).order).toEqual([]);
    snapshot.supplies = [];
    expect(defaultLayout(snapshot, widgetIds).order).toEqual(['available', 'spending', 'investments']);
    expect(defaultLayout(snapshot, enabledWidgets(false, true)).order).toEqual(['available', 'spending', 'bills']);
    snapshot.entries = []; snapshot.obligations = []; snapshot.holdings = [];
    expect(defaultLayout(snapshot, widgetIds).order).toEqual(['available', 'accounts']);
  });
  it('selects a real deposit account with Investments off, but never an inaccessible holding on its own', () => {
    const snapshot = buildMoneyPersona(), enabled = enabledWidgets(false, false);
    expect(snapshot.holdings.some(holding => holding.kind === 'fd')).toBe(true);
    expect(defaultLayout(snapshot, enabled).order).toEqual(['available', 'spending', 'bills']);
    snapshot.accounts.push({ ...snapshot.accounts[0], id: 'fixed', kind: 'fd', liquidity: 'locked', includeInAvailable: false });
    expect(defaultLayout(snapshot, enabled).order).toEqual(['available', 'spending', 'deposits']);
    expect(widgetCard(snapshot, 'deposits', false)).toMatchObject({ value: '1 deposit', to: '/money/accounts' });
  });
  it('moves only enabled instances, keeps the ends disabled and never changes the opening layout on cancel', () => {
    const initial: Layout = { ...defaults(), order: [...widgetIds] };
    const enabled = enabledWidgets(false, false);
    const next = moveWidget(initial, 'spending', 1, enabled);
    expect(next.order).toEqual(['available', 'deposits', 'inventory', 'investments', 'spending', 'bills', 'accounts']);
    expect(moveWidget(initial, 'available', -1, enabled)).toBe(initial);
    expect(moveWidget(initial, 'accounts', 1, enabled)).toBe(initial);
    expect(moveWidget(initial, 'inventory', -1, enabled)).toBe(initial);
    expect(initial.order).toEqual(widgetIds);
    expect(moveWidget(next, 'spending', -1, enabled)).toEqual(initial);
  });
  it('stores no financial fields and restores a removed widget with its settings offline', () => {
    const d = device(), first = readLayout('one', defaults(), d);
    const removed = toggleWidget({ ...first.layout, display: { inventory: 'compact' } }, 'inventory');
    const saved = saveLayout('one', first, removed, d);
    expect(JSON.parse(saved.raw!)).toEqual({ version: 1, revision: 1, order: ['available', 'spending'], display: { inventory: 'compact' } });
    const restored = toggleWidget(readLayout('one', defaults(), d).layout, 'inventory');
    expect(restored.order).toEqual(defaults().order);
    expect(restored.display.inventory).toBe('compact');
    expect(readLayout('two', defaults(), d).layout).toEqual(defaults());
    expect(readLayout('one', defaults(), device()).layout).toEqual(defaults());
    expect(readLayout(null, defaults(), d).writable).toBe(false);
    expect(() => saveLayout('one', saved, { ...restored, amountMinor: 1200 } as Layout, d)).toThrow();
  });
  it('permits a deliberately empty layout, restores the previous revision and refuses a stale undo', () => {
    const d = device(), initial = readLayout('one', defaults(), d);
    const empty = saveLayout('one', initial, { ...initial.layout, order: [] }, d);
    expect(readLayout('one', defaults(), d).layout.order).toEqual([]);
    const reset = saveLayout('one', empty, defaults(), d);
    expect(reset.layout.revision).toBe(2);
    expect(() => saveLayout('one', initial, defaults(), d)).toThrow();
    expect(() => undoLayout('one', empty, initial, d)).toThrow();
    undoLayout('one', reset, empty, d);
    expect(readLayout('one', defaults(), d)).toEqual(empty);
    undoLayout('one', empty, initial, d);
    expect(d.values.size).toBe(0);
  });
  it.each(['{', 'null', JSON.stringify({ ...defaults(), version: 2 }), JSON.stringify({ ...defaults(), order: ['accounts', 'accounts'] }),
    JSON.stringify({ ...defaults(), display: { available: 'private' } })])('preserves an unreadable version %s', raw => {
    const d = device();
    d.setItem('lemma.money.layout.one', raw);
    const state = readLayout('one', defaults(), d);
    expect(state.layout).toEqual(defaults());
    expect(() => saveLayout('one', state, defaults(), d)).toThrow();
    expect([...d.values.values()]).toEqual([raw]);
  });
  it('keeps the prior layout when device storage is unavailable', () => {
    const d = device();
    const denied = { ...d, getItem() { throw Error('unavailable'); } };
    expect(readLayout('one', defaults(), denied)).toMatchObject({ writable: false, layout: defaults() });
    const state = readLayout('one', defaults(), d);
    expect(() => saveLayout('one', state, defaults(), { ...d, setItem() { throw Error('quota'); } })).toThrow();
    expect(d.values.size).toBe(0);
  });
});

describe('Money home text', () => {
  it('distinguishes a missing figure, a recorded zero and a shortfall', () => {
    expect(widgetCard(emptyMoneySnapshot('demo'), 'available', false)).toMatchObject({ value: 'Add an account', to: '/money/accounts/new' });
    expect(widgetCard(emptyMoneySnapshot('demo'), 'spending', false).value).toBe('Check inputs');
    expect(amountText(null)).toBe('Check inputs');
    expect(amountText(0)).toBe('₹0');
    expect(amountText(-18_600)).toBe('Shortfall ₹186');
  });
  it('passes no values, counts, dates or private labels to hidden cards, including accessible descriptions', () => {
    const snapshot = buildMoneyPersona();
    for (const id of widgetIds) {
      const card = widgetCard(snapshot, id, true);
      expect(['Check inputs', 'Amount hidden']).toContain(card.value);
      expect(card.stamp).toBeUndefined();
      expect(JSON.stringify(card)).not.toMatch(/₹|HDFC|ICICI|\d/);
    }
  });
  it('keeps older observations dated and links each card to its own source', () => {
    const snapshot = buildMoneyPersona();
    snapshot.supplies[0].observedOn = '2026-10-17';
    expect(widgetCard(snapshot, 'inventory', false)).toMatchObject({ to: '/money/supplies', stale: true, stamp: expect.stringMatching(/^as of .*17 Oct/) });
    expect(widgetCard(snapshot, 'spending', false).to).toBe('/money/spend');
  });
});

it('renders the privacy boundary and lets keyboard-accessible controls cancel, save and undo', async () => {
  const { act, createElement: el } = await import('react');
  const { createRoot } = await import('react-dom/client');
  const { MemoryRouter } = await import('react-router');
  const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query');
  const { Workspace } = await import('../../../src/features/money/workspace/Workspace');
  const { MoneyPrivacyProvider } = await import('../../../src/features/money/components');
  const previous = window.location.href;
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host), client = new QueryClient();
  const snapshot = buildMoneyPersona();
  const key = 'lemma.money.layout.demo%3Adefault';
  const button = (name: string) => Array.from(host.querySelectorAll('button')).find(node =>
    (node.getAttribute('aria-label') ?? node.textContent) === name)!;
  const click = async (name: string) => { await act(async () => button(name).click()); };
  const order = () => Array.from(host.querySelectorAll('[data-widget]'), el => el.getAttribute('data-widget'));
  const ui = () => el(QueryClientProvider, { client }, el(MemoryRouter, {}, el(MoneyPrivacyProvider, {
    blur: true, children: el(Workspace, { snapshot, invest: true, supplies: true, reviewLabel: 'To check' }),
  })));
  const last = sessionStorage.getItem('lemma.demo');
  try {
    window.history.replaceState(null, '', '/?demo=1&flags=money,moneyWorkspace,moneyInvest,moneySupplies,v8Look,v12Look');
    await act(async () => root.render(ui()));
    expect(order()).toEqual(['available', 'spending', 'inventory']);
    expect(host.querySelector('.mw-grid')?.outerHTML).not.toMatch(/₹|HDFC|ICICI/);
    expect(host.querySelectorAll('[data-widget] strong')).toHaveLength(3);
    await click('Edit');
    expect(button('Move up Available this week').disabled).toBe(true);
    expect(button('Move down Inventory').disabled).toBe(true);
    await click('Move up Inventory');
    await click('Cancel');
    expect(order()).toEqual(['available', 'spending', 'inventory']);
    expect(localStorage.getItem(key)).toBeNull();
    await click('Edit');
    await click('Remove Spending');
    await click('Save layout');
    expect(order()).toEqual(['available', 'inventory']);
    expect(JSON.parse(localStorage.getItem(key)!)).toMatchObject({ revision: 1, order: ['available', 'inventory'] });
    await click('Undo');
    expect(order()).toEqual(['available', 'spending', 'inventory']);
    expect(localStorage.getItem(key)).toBeNull();
  } finally {
    await act(async () => root.unmount());
    client.clear();
    vi.unstubAllGlobals();
    host.remove();
    window.history.replaceState(null, '', previous);
    localStorage.removeItem(key);
    if (last === null) sessionStorage.removeItem('lemma.demo');
    else sessionStorage.setItem('lemma.demo', last);
  }
});

it('counts the bills on the Money page that the 50 listed ones leave out', async () => {
  const { act, createElement: el } = await import('react');
  const { createRoot } = await import('react-dom/client');
  const { MemoryRouter } = await import('react-router');
  const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query');
  const { Workspace } = await import('../../../src/features/money/workspace/Workspace');
  const { MoneyPrivacyProvider } = await import('../../../src/features/money/components');
  const { publishAuth } = await import('../../../src/data/authBoundary');
  const { moneySessionKey } = await import('../../../src/data/money/session');
  const { normalizeMoneySnapshot } = await import('../../../src/data/money/api');
  const { moneyViewDate } = await import('../../../src/features/money/format');
  const { default: recorded } = await import('./fixtures/live-snapshot.json');
  const row = (n: number) => ({ id: 'bill-' + n, version: 1, label: 'Internet', kind: 'subscription', amount_minor: 4_000, due_on: '2026-12-24',
    account_id: null, series_id: null, entry_id: null, status: 'scheduled', autopay: false, grade: 'confirmed' });
  // Without the deposit, Bills is one of the three views the page opens with.
  const accounts = recorded.accounts.filter(account => account.kind === 'bank');
  const read = (count: number) => normalizeMoneySnapshot({ ...recorded, accounts, obligations: Array.from({ length: count }, (_, n) => row(n)) });
  const snapshot = read(50);
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host), client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  try {
    publishAuth({ id: 'owner-one' });
    client.setQueryData(['money', moneySessionKey(), 'bill-commitments', moneyViewDate(snapshot)], { obligations: read(63).obligations, series: [] });
    await act(async () => root.render(el(QueryClientProvider, { client }, el(MemoryRouter, {}, el(MoneyPrivacyProvider, {
      blur: false, children: el(Workspace, { snapshot, invest: false, supplies: false, reviewLabel: 'To check' }),
    })))));
    expect(host.querySelector('[data-widget="bills"] strong')?.textContent).toBe('63 scheduled');
  } finally {
    await act(async () => root.unmount());
    client.clear();
    host.remove();
    publishAuth(null);
    vi.unstubAllGlobals();
  }
});

it('keeps the original overview and Stock without the V12 look, and one Show amounts on Accounts', async () => {
  const { act, createElement: el } = await import('react');
  const { createRoot } = await import('react-dom/client');
  const { MemoryRouter } = await import('react-router');
  const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query');
  const { default: MoneyPage } = await import('../../../src/features/money/Page');
  const previous = window.location.href, last = sessionStorage.getItem('lemma.demo');
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  async function visit(path: string, look: string, check: (host: HTMLElement) => void) {
    window.history.replaceState(null, '', '/?demo=1&flags=v7Shell,money,moneyWorkspace,moneyTerms,moneyInvest,moneySupplies,' + look);
    const host = document.body.appendChild(document.createElement('div'));
    const root = createRoot(host), client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    client.setQueryData(['money', 'demo:default', 'snapshot'], buildMoneyPersona());
    try {
      await act(async () => root.render(el(QueryClientProvider, { client }, el(MemoryRouter, { initialEntries: [path] }, el(MoneyPage)))));
      check(host);
    } finally {
      await act(async () => root.unmount());
      client.clear();
      host.remove();
    }
  }
  const view = (host: HTMLElement) => host.querySelector('main.money-page')?.getAttribute('data-view');
  const shows = (host: HTMLElement) => Array.from(host.querySelectorAll('button')).filter(node =>
    (node.getAttribute('aria-label') ?? node.textContent) === 'Show amounts');
  try {
    await visit('/money', 'v8Look,v12Look', host => expect(view(host)).toBe('workspace'));
    for (const look of ['v8Look,-v12Look', '-v8Look,v12Look']) {
      await visit('/money', look, host => expect(view(host)).toBe('overview'));
      await visit('/money/supplies', look, host => expect(host.querySelector('main')?.textContent).not.toContain('Inventory'));
    }
    for (const look of ['v8Look,v12Look', 'v8Look,-v12Look']) {
      await visit('/money/accounts', look, host => {
        expect(host.textContent).toContain('Show account terms');
        expect(shows(host)).toHaveLength(1);
      });
    }
  } finally {
    vi.unstubAllGlobals();
    window.history.replaceState(null, '', previous);
    if (last === null) sessionStorage.removeItem('lemma.demo');
    else sessionStorage.setItem('lemma.demo', last);
  }
});
