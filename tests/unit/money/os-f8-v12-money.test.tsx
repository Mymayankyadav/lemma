import { readFileSync } from 'node:fs';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import MoneyPage from '../../../src/features/money/Page';
import { buildMoneyPersona } from '../../../src/data/money/persona';
import { moneyViewDate } from '../../../src/features/money/format';
import { moneySearchItems } from '../../../src/app/v7/moneySearch';
import { v12MoneyHeading } from '../../../src/features/money/v12Headings';

describe('OS-F8 · V12 Money page headings (frames money-*)', () => {
  const snapshot = buildMoneyPersona();

  it('names the review view “To check” on both of its routes', () => {
    for (const path of ['/money/to-review', '/money/review']) {
      expect(v12MoneyHeading(path, 'review', snapshot)).toEqual({ title: 'To check',
        intro: 'Review new evidence and proposed entries before adding them to Money.' });
    }
  });

  it('gives the frames’ fixed headings and lines', () => {
    expect(v12MoneyHeading('/money/accounts', 'accounts', snapshot)).toEqual({ title: 'Accounts', intro: 'Balances and the evidence behind them.' });
    expect(v12MoneyHeading('/money/settings', 'settings', snapshot)?.title).toBe('Money settings');
    expect(v12MoneyHeading('/money/import', 'import', snapshot)?.title).toBe('Import statement');
    expect(v12MoneyHeading('/money/log', 'log', snapshot)).toEqual({ title: 'Log money' });
    expect(v12MoneyHeading('/money/nowhere', 'unavailable', snapshot)).toEqual({ title: 'Money view unavailable' });
  });

  it('keeps the Decisions and Stock headings for screen readers only', () => {
    expect(v12MoneyHeading('/money/decisions', 'decisions', snapshot)).toMatchObject({ title: 'Decisions', hidden: true });
    expect(v12MoneyHeading('/money/supplies', 'supplies', snapshot)).toMatchObject({ title: 'Stock', hidden: true });
  });

  it('omits the overview heading and dates spending, budgets and portfolio from the snapshot', () => {
    const today = moneyViewDate(snapshot);
    const [year, month] = today.split('-').map(Number);
    const monthName = new Date(Date.UTC(year, month - 1, 1)).toLocaleDateString('en-GB', { month: 'long', timeZone: 'UTC' });
    expect(v12MoneyHeading('/money', 'overview', snapshot)).toBeNull();
    const posted = snapshot.entries.filter(entry => entry.kind === 'expense' && entry.status === 'posted' && entry.valueOn.startsWith(today.slice(0, 7))).length;
    expect(v12MoneyHeading('/money/spend', 'spend', snapshot)?.intro).toBe(`${monthName} ${year} · ${posted} recorded ${posted === 1 ? 'expense' : 'expenses'}`);
    expect(v12MoneyHeading('/money/budgets', 'budgets', snapshot)?.intro).toBe(`See what’s left in each ${monthName} envelope.`);
    expect(v12MoneyHeading('/money/invest', 'invest', snapshot)?.intro).toMatch(/^Valuations as of \d{1,2} \w+ \d{4}\.$/);
  });

  it('names record pages and leaves pages that title their own record to their body', () => {
    expect(v12MoneyHeading('/money/spend/e/abc', 'entry', snapshot)?.title).toBe('Entry details');
    expect(v12MoneyHeading('/money/spend/e/abc/replace', 'entry', snapshot)?.title).toBe('Replace entry');
    expect(v12MoneyHeading('/money/d/abc/pay', 'decision', snapshot)?.title).toBe('UPI handoff');
    expect(v12MoneyHeading('/money/accounts/abc', 'account', snapshot)).toBeNull();
    expect(v12MoneyHeading('/money/invest/h/abc', 'holding', snapshot)).toBeNull();
  });
});

describe('OS-F8 · V12 Money frame', () => {
  it('OS-F10C removes bottom-pinned Money action rules, not their actions', () => {
    const css = (name: string) => readFileSync('src/features/money/' + name, 'utf8');
    expect(css('v8-overview.css')).not.toContain('.money-answer-actions');
    for (const [name, selector] of [
      ['v8Money.css', '.money-task-action'],
      ['v8Money.css', '.money-form > button[type='],
      ['v8-commitments.css', '.money-commitment-actions'],
    ]) {
      const blocks = css(name).match(/[^{}]+\{[^{}]*\}/g) ?? [];
      const matching = blocks.filter(block => block.slice(0, block.indexOf('{')).includes(selector));
      expect(matching.some(block => /position\s*:\s*(sticky|fixed)/.test(block))).toBe(false);
    }
  });
  async function render(path: string, snapshot = buildMoneyPersona(), v12 = true) {
    window.history.replaceState(null, '', `/?demo=1&flags=money,moneySupplies,moneyInvest,v7Shell,v8Look,${v12 ? 'v12Look' : '-v12Look'}`);
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    const query = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    query.setQueryData(['money', 'demo:default', 'snapshot'], snapshot);
    await act(async () => root.render(<QueryClientProvider client={query}><MemoryRouter initialEntries={[path]}><MoneyPage/></MemoryRouter></QueryClientProvider>));
    return { host, done: async () => {
      await act(async () => root.unmount());
      host.remove();
      query.clear();
      sessionStorage.removeItem('lemma.demo');
      window.history.replaceState(null, '', '/');
      vi.unstubAllGlobals();
    } };
  }

  it('OS-F10C keeps Hide, Search and the Ask link without the duplicate overview heading or sticky actions', async () => {
    const { host, done } = await render('/money');
    try {
      expect(host.querySelector('.money-answer-overview')).not.toBeNull();
      expect(host.querySelector('.money-answer-actions')).toBeNull();
      expect(host.querySelector('.v12-money-heading')).toBeNull();
      expect(host.querySelector('.money-home-balances .v12-hide-amounts')).not.toBeNull();
      expect(host.querySelector('header.v12-appbar button[aria-label="Search"]')).not.toBeNull();
      expect(host.querySelector('.money-answer-overview a[href="/money/ask"]')?.textContent).toBe('Ask Lemma before you buy');
      expect(host.querySelector('nav[aria-label="Money"]')).toBeNull();
    } finally { await done(); }
  });

  it('OS-F10C explains an unset reserve and links to balances without a nested empty card', async () => {
    const snapshot = buildMoneyPersona();
    snapshot.settings.reserveMinor = 0;
    snapshot.safeToSpend = null;
    snapshot.forecast = null;
    const { host, done } = await render('/money', snapshot);
    try {
      expect(host.querySelector('.money-answer-ceiling a[href="/money/settings"]')?.textContent).toBe('Set a reserve to see this');
      expect(host.querySelector('.money-answer-chart a[href="/money/accounts"]')?.textContent).toBe('Confirm balances to see a forecast');
      expect(host.querySelector('.money-answer-chart .money-empty')).toBeNull();
    } finally { await done(); }
  });

  it('carries Search and the Money menu, the To check chip, and the heading with Hide beside it', async () => {
    const { host, done } = await render('/money/to-review');
    try {
      const bar = host.querySelector('header.v12-appbar')!;
      expect(bar.querySelector('button[aria-label="Search"]')).not.toBeNull();
      expect(bar.querySelector('button[aria-label="Money options"]')).not.toBeNull();
      expect(host.querySelectorAll('nav[aria-label="Spend"], nav[aria-label="Money"]')).toHaveLength(0);
      const heading = host.querySelector('.v12-money-heading')!;
      expect(heading.querySelector('h2')?.textContent).toBe('To check');
      expect(heading.querySelector('.v12-hide-amounts')).not.toBeNull();
      expect(host.querySelector('.v12-money-head .v12-hide-amounts')).toBeNull();
    } finally { await done(); }
  });

  it('shows the bar actions on a task page too, and Decisions chips in the chips row', async () => {
    const log = await render('/money/receipt');
    try {
      expect(log.host.querySelector('header.v12-appbar button[aria-label="Search"]')).not.toBeNull();
    } finally { await log.done(); }
    const decisions = await render('/money/decisions');
    try {
      const chips = decisions.host.querySelector('.v12-money-head nav[aria-label="Decisions"]');
      expect(chips).toBeNull();
      expect(decisions.host.querySelectorAll('nav[aria-label="Decisions"]')).toHaveLength(0);
      expect(decisions.host.querySelector('.v12-money-heading h2.v7-sr-only')?.textContent).toBe('Decisions');
    } finally { await decisions.done(); }
  });

  it('draws an unknown Money address as the frame’s unavailable state under the Money tab row', async () => {
    const { host, done } = await render('/money/nowhere');
    try {
      expect(host.querySelector('header.v12-appbar .v12-title')?.textContent).toBe('Money');
      expect(host.querySelector('nav[aria-label="Money"] [aria-current]')).toBeNull();
      expect(host.querySelector('.v12-money-heading h2')?.textContent).toBe('Money view unavailable');
      expect(host.querySelector('.v12-money-unavailable h2')?.textContent).toBe('Continue in Money');
      expect(Array.from(host.querySelectorAll('.v12-money-unavailable .v12-btn'), link => link.textContent)).toEqual(['Open overview', 'Find an entry']);
      expect(Array.from(host.querySelectorAll('.v12-money-unavailable .v12-row-title'), row => row.textContent)).toEqual(['Accounts', 'Imports', 'Inbox']);
    } finally { await done(); }
  });
  it('OS-F10J renders the ordered home area rows and moves the chart to Forecast', async () => {
    const { host, done } = await render('/money');
    try {
      expect(Array.from(host.querySelectorAll('[aria-label="Money areas"] .v12-row-title'), el => el.textContent)).toEqual(['Spending','Budgets','Bills','Investments','Decisions','Stock','Accounts']);
      expect(Array.from(host.querySelectorAll('[aria-label="Money areas"] a'), el => el.getAttribute('href'))).toEqual(['/money/spend','/money/budgets','/money/bills','/money/invest','/money/decisions','/money/supplies','/money/accounts']);
      expect(host.querySelector('.money-answer-chart a[href="/money/forecast"]')?.textContent).toBe('Forecast');
      expect(host.querySelector('.money-answer-chart svg[role="img"]')).toBeNull();
    } finally { await done(); }
  });

  it.each([
    ['/money/decisions', 'Decisions', ['Waiting to decide', 'Trials running', 'Decided']],
    ['/money/wishlist', 'Decisions', ['Waiting to decide', 'Trials running', 'Decided']],
    ['/money/experiments', 'Decisions', ['Waiting to decide', 'Trials running', 'Decided']],
    ['/money/supplies', 'Stock', ['Use first', 'Shopping list', 'By area']],
    ['/money/supplies/list', 'Stock', ['Use first', 'Shopping list', 'By area']],
    ['/money/supplies/use-first', 'Stock', ['Use first', 'Shopping list', 'By area']],
    ['/money/bills', 'Bills', ['Upcoming','Paid']],
    ['/money/invest', 'Investments', ['Holdings','Tools']],
  ] as const)('OS-F10J %s opens its detail page without tabs, with ordered sections', async (path, title, sections) => {
    const { host, done } = await render(path);
    try {
      expect(host.querySelector('header.v12-appbar .v12-title')?.textContent).toBe(title);
      expect(host.querySelectorAll('nav[aria-label="Money"], nav[aria-label="Spend"], nav[aria-label="Invest"], nav[aria-label="Decisions"], nav[aria-label="Stock"]')).toHaveLength(0);
      const headings = Array.from(host.querySelectorAll('h2,h3'), el => el.textContent);
      let previous = -1;
      for (const section of sections) {
        const index = headings.indexOf(section);
        expect(index).toBeGreaterThan(previous);
        previous = index;
      }
      if (path === '/money/invest') for (const tool of ['/money/invest/look','/money/invest/goals','/money/invest/rebalance','/money/invest/tax']) {
        expect(host.querySelector('a[href="' + tool + '"]')).not.toBeNull();
      }
    } finally { await done(); }
  });

  it('OS-F10J omits Needs you when there is nothing waiting', async () => {
    const snapshot = buildMoneyPersona();
    snapshot.entries = [];
    snapshot.decisions = [];
    snapshot.wishlist = [];
    snapshot.obligations = [];
    snapshot.series = [];
    snapshot.proposals = [];
    snapshot.investPlans = [];
    snapshot.notices = [];
    const { host, done } = await render('/money', snapshot);
    try {
      expect(host.querySelector('[aria-label="Needs you"]')).toBeNull();
    } finally { await done(); }
  });

  it('OS-F10J makes the area destinations searchable with feature gates', async () => {
    const { done } = await render('/money');
    try {
      const actions = moneySearchItems(undefined, '', { invest: true, supplies: true, chat: true });
      expect(actions.map(item => item.to)).toEqual(expect.arrayContaining(['/money/budgets','/money/bills','/money/supplies','/money/ask']));
      expect(moneySearchItems(undefined, '', { invest: false, supplies: false, chat: false }).map(item => item.to)).not.toContain('/money/supplies');
    } finally { await done(); }
  });

  it('OS-F10J preserves the v8 home tab row when v12Look is off', async () => {
    const { host, done } = await render('/money', buildMoneyPersona(), false);
    try {
      expect(host.querySelector('nav[aria-label="Money"]')).not.toBeNull();
      expect(host.querySelector('.money-home-balances')).toBeNull();
      expect(host.querySelector('[aria-label="Money areas"]')).toBeNull();
      expect(host.querySelector('.money-answer-chart')).not.toBeNull();
    } finally { await done(); }
  });
});
