import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {act, type ReactNode} from 'react';
import {createRoot} from 'react-dom/client';
import {MemoryRouter} from 'react-router';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import type {MoneySnapshot} from '../../../src/data/money/contract';
import {buildMoneyPersona} from '../../../src/data/money/persona';
import {moneyFact} from '../../../src/data/money/value';
import {AnswerOverview} from '../../../src/features/money/AnswerOverview';
import {MoneyPrivacyProvider} from '../../../src/features/money/components';
import {V8Entries} from '../../../src/features/money/V8Entries';
import {SnackbarProvider} from '../../../src/ui/v8';

let dispose: (() => Promise<void>) | undefined;
let previousUrl: string;

beforeEach(() => {
  previousUrl = window.location.href;
  window.history.replaceState(null, '', '/?demo=1&flags=money,v8Look');
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
});

afterEach(async () => {
  await dispose?.();
  dispose = undefined;
  window.history.replaceState(null, '', previousUrl);
  vi.unstubAllGlobals();
});

async function mount(children: ReactNode) {
  const client = new QueryClient();
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  dispose = async () => {
    await act(async () => root.unmount());
    client.clear();
    host.remove();
  };
  await act(async () => root.render(<QueryClientProvider client={client}><MemoryRouter>
    <SnackbarProvider><MoneyPrivacyProvider blur={false}>{children}</MoneyPrivacyProvider></SnackbarProvider>
  </MemoryRouter></QueryClientProvider>));
  return host;
}

function button(scope: ParentNode, label: string) {
  const control = [...scope.querySelectorAll<HTMLButtonElement>('button')]
    .find(row => row.textContent?.trim() === label || row.getAttribute('aria-label') === label);
  expect(control, `Button: ${label}`).toBeDefined();
  return control!;
}

async function click(control: HTMLElement) {
  await act(async () => control.click());
}

async function search(host: HTMLElement, text: string) {
  const field = host.querySelector<HTMLInputElement>('input[aria-label="Search entries"]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, text);
    field.dispatchEvent(new Event('input', {bubbles: true}));
  });
}

function periodChip(host: HTMLElement) {
  return host.querySelector<HTMLButtonElement>('[aria-label="Entry filters"] button')!;
}

function expectPeriod(fromOn: string, toOn: string, preset?: 'This month' | 'Last month') {
  const sheet = document.querySelector('dialog')!;
  expect(sheet).not.toBeNull();
  expect(sheet.querySelector<HTMLInputElement>('input[name="fromOn"]')?.value).toBe(fromOn);
  expect(sheet.querySelector<HTMLInputElement>('input[name="toOn"]')?.value).toBe(toOn);
  expect(button(sheet, 'This month').getAttribute('aria-pressed')).toBe(String(preset === 'This month'));
  expect(button(sheet, 'Last month').getAttribute('aria-pressed')).toBe(String(preset === 'Last month'));
  return sheet;
}

describe('BUG2104 saved Overview confidence', () => {
  it.each([90, 95, 99] as const)('identifies the saved %i percent spending limit', async certainty => {
    const snapshot = buildMoneyPersona();
    snapshot.settings.certainty = certainty;
    const bound = snapshot.forecast!.safeToSpend.find(row => row.certainty === certainty)!;
    snapshot.safeToSpend = moneyFact(bound.amountMinor, snapshot.asOf, 'estimated');
    const host = await mount(<AnswerOverview snapshot={snapshot} invest supplies proposals/>);
    expect(host.querySelector('.money-answer-ceiling')?.textContent).toContain(`Saved · ${certainty}% confidence`);
  });

  it('keeps the saved Careful limit explicitly labelled while Strict is previewed', async () => {
    const snapshot = buildMoneyPersona();
    const host = await mount(<AnswerOverview snapshot={snapshot} invest supplies proposals/>);
    const ceiling = host.querySelector('.money-answer-ceiling')!;
    expect(ceiling.textContent).toContain('₹3,300');
    const strict = host.querySelector<HTMLInputElement>('input[aria-label="Strict 99%"]')!;
    await click(strict);
    expect(strict.checked).toBe(true);
    expect(host.querySelector('.money-answer-chart .money-chip')?.textContent).toBe('99% · Strict');
    expect(strict.closest('label')?.textContent).toContain('₹0');
    expect(ceiling.textContent).toContain('₹3,300');
    expect(ceiling.textContent).toContain('Saved · 95% confidence');
    expect(ceiling.textContent).not.toContain('99%');
    expect(snapshot.settings.certainty).toBe(95);
  });

  it.each([
    ['simple forecast', (snapshot: MoneySnapshot) => { snapshot.forecast!.engine = 'simple'; }],
    ['stale forecast', (snapshot: MoneySnapshot) => { snapshot.forecast!.grade = 'stale'; }],
    ['missing allowance', (snapshot: MoneySnapshot) => { snapshot.safeToSpend = moneyFact(0, snapshot.asOf, 'missing'); }],
    ['a different saved bound', (snapshot: MoneySnapshot) => { snapshot.settings.certainty = 99; }],
    ['conservative fallback', (snapshot: MoneySnapshot) => {
      snapshot.safeToSpend!.cashBreakdown = {startOn: '2026-11-28', minimumOn: '2026-11-30', startingMinor: 1_720_000,
        scheduledMinor: 300_000, essentialsMinor: 190_000, incomeMinor: 0, uncoveredMinor: 0, minimumMinor: 1_230_000};
    }],
  ] as const)('does not assign advanced confidence to %s', async (_name, change) => {
    const snapshot = buildMoneyPersona();
    change(snapshot);
    const host = await mount(<AnswerOverview snapshot={snapshot} invest supplies proposals/>);
    expect(host.querySelector('.money-answer-ceiling')?.textContent).not.toContain('confidence');
  });
});

describe('BUG2104 Entries search period', () => {
  it.each([
    ['over 500 last week', '2026-11-16', '2026-11-22', undefined],
    ['spent last month', '2026-10-01', '2026-10-31', 'Last month'],
    ['food in November', '2026-11-01', '2026-11-28', 'This month'],
    ['chai', '2026-11-01', '2026-11-28', 'This month'],
  ] as const)('opens the dates and preset that match %s', async (text, fromOn, toOn, preset) => {
    const host = await mount(<V8Entries snapshot={buildMoneyPersona()}/>);
    await search(host, text);
    await click(periodChip(host));
    expectPeriod(fromOn, toOn, preset);
  });

  it('cancels without changing the search and restores this month after clearing it', async () => {
    const host = await mount(<V8Entries snapshot={buildMoneyPersona()}/>);
    await search(host, 'over 500 last week');
    expect(host.querySelector('.money-dense-days')?.textContent).toContain('Notebooks');
    expect(host.querySelector('.money-dense-days')?.textContent).not.toContain('Chai');
    await click(periodChip(host));
    await click(button(expectPeriod('2026-11-16', '2026-11-22'), 'Cancel'));
    expect(host.querySelector<HTMLInputElement>('input[aria-label="Search entries"]')?.value).toBe('over 500 last week');
    await click(button(host, 'Clear search'));
    expect(periodChip(host).textContent).toBe('This month');
    expect(host.querySelector('.money-dense-days')?.textContent).toContain('Chai');
    await click(periodChip(host));
    expectPeriod('2026-11-01', '2026-11-28', 'This month');
  });

  it('keeps an explicit date selection when the search also contains dates', async () => {
    const host = await mount(<V8Entries snapshot={buildMoneyPersona()}
      contextState={{moneyEntryRange: {fromOn: '2026-11-17', toOn: '2026-11-20'}}}/>);
    await search(host, 'over 500 last week');
    await click(periodChip(host));
    expectPeriod('2026-11-17', '2026-11-20');
  });

  it('updates the preset highlight to match the dates being edited', async () => {
    const host = await mount(<V8Entries snapshot={buildMoneyPersona()}/>);
    await click(periodChip(host));
    const sheet = expectPeriod('2026-11-01', '2026-11-28', 'This month');
    const from = [...sheet.querySelectorAll('fieldset')].find(row => row.querySelector('legend')?.textContent === 'From')!;
    await click(button(from, 'Today'));
    expectPeriod('2026-11-28', '2026-11-28');
    await click(button(sheet, 'Cancel'));
    expect(periodChip(host).textContent).toBe('This month');
  });
});
