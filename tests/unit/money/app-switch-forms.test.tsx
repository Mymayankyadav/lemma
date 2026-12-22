import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { publishAuth } from '../../../src/data/authBoundary';
import { buildMoneyPersona } from '../../../src/data/money/persona';
import { MoneyPrivacyProvider, useMoneyPrivacy } from '../../../src/features/money/components';
import { CheckTerms } from '../../../src/features/money/terms/CheckTerms';
import { MoneyWidgetChoices } from '../../../src/features/money/workspace/MoneyWidgetChoices';

vi.mock('../../../src/flags', () => ({ isFlagOn: () => true }));
let host: HTMLDivElement, root: ReturnType<typeof createRoot>, client: QueryClient;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  publishAuth({ id: 'owner-one' });
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  document.body.append(host = document.createElement('div')); root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount()); host.remove(); client.clear();
  publishAuth(null); sessionStorage.clear(); localStorage.clear(); vi.unstubAllGlobals();
});
const show = (view: ReactNode) => act(async () => root.render(<QueryClientProvider client={client}><MemoryRouter>
  <MoneyPrivacyProvider blur={false}>{view}</MoneyPrivacyProvider></MemoryRouter></QueryClientProvider>));
const button = (name: string) => [...document.querySelectorAll('button')].find(b => b.textContent?.trim() === name);
const tap = (name: string) => act(async () => button(name)!.click());
const field = (label: string) => [...document.querySelectorAll('label')].find(l => l.textContent?.startsWith(label))!
  .control as HTMLInputElement | HTMLSelectElement;
const fill = (label: string, value: string) => act(async () => {
  const input = field(label);
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value')!.set!.call(input, value);
  input.dispatchEvent(new Event(input instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
});
async function switchApp() {
  await act(async () => {
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await act(async () => {
    Reflect.deleteProperty(document, 'visibilityState');
    document.dispatchEvent(new Event('visibilitychange'));
  });
}
/** What the owner can see. A hidden form keeps its values but shows none of them. */
const visible = () => {
  const copy = document.body.cloneNode(true) as HTMLElement;
  copy.querySelectorAll('[hidden]').forEach(node => node.remove());
  return copy.textContent;
};

it('keeps the typed bank terms while the owner looks up the rate in another app and after a cancelled preview', async () => {
  const snapshot = buildMoneyPersona(), account = snapshot.accounts[0];
  await show(<CheckTerms snapshot={snapshot} account={account}/>);
  await tap('Check terms');
  await act(async () => { await vi.waitFor(() => expect(button('Add product terms')).toBeTruthy()); });
  await tap('Add product terms');
  const typed = { Issuer: 'River', Product: 'Personal savings', 'Yearly rate (%)': '3.5', 'Source page': '3',
    'Document date': '2026-06-01', Retrieved: '2026-06-02', 'Effective from': '2026-06-01', 'Rate basis': 'marginal' };
  for (const [label, value] of Object.entries(typed)) await fill(label, value);
  const kept = () => Object.fromEntries(Object.keys(typed).map(label => [label, field(label).value]));
  await switchApp();
  expect(visible()).not.toMatch(/Issuer|Yearly rate|Account terms/);
  await tap('Show interest terms');
  expect(visible()).toContain('Yearly rate');
  expect(kept()).toEqual(typed);

  await tap('Preview terms');
  expect(visible()).toContain('Review change'); expect(visible()).not.toContain('Source page');
  await switchApp();
  expect(visible()).not.toMatch(/Review change|3\.5%/);
  await tap('Show interest terms');
  await tap('Cancel');
  expect(visible()).toContain('Preview terms');
  expect(kept()).toEqual(typed);
});

function Choices() {
  const { hidden, reveal } = useMoneyPrivacy();
  return <><button onClick={reveal}>Show amounts</button><MoneyWidgetChoices entry="money" masked={hidden}/></>;
}
it('keeps a typed view request and its settings across an app switch', async () => {
  await show(<Choices/>);
  await fill('Describe it in your words', 'Daily limit widget');
  expect(visible()).toContain('₹40 left of ₹200');
  await switchApp();
  expect(field('Describe it in your words').value).toBe('Daily limit widget');
  expect(visible()).toContain('Amount hidden'); expect(visible()).not.toContain('₹40 left');
  await tap('Show amounts');
  await tap('Edit widget');
  await fill('Daily display target in rupees', '250');
  await switchApp();
  expect(visible()).toContain('Show amounts before changing this view.');
  expect(visible()).not.toMatch(/target in rupees|Add to Money/);
  await tap('Show amounts');
  expect(field('Daily display target in rupees').value).toBe('250');
  await tap('Add to Money');
  await act(async () => { await vi.waitFor(() => expect(visible()).toContain('Added to Money')); });
});
