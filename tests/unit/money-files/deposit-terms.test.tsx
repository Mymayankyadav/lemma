import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { publishAuth } from '../../../src/data/authBoundary';
import { getMoneyApi } from '../../../src/data/money';
import type { MoneySnapshot } from '../../../src/data/money/contract';
import { weeklyCash } from '../../../src/data/money/workspace-projections';
import type { TermVersion } from '../../../src/data/money/terms';
import { AccountDetail } from '../../../src/features/money/Accounts';
import { MoneyPrivacyProvider } from '../../../src/features/money/components';
import { ExplanationPage } from '../../../src/features/money/workspace/Explanations';
import recorded from './fixtures/live-deposits.json';

// Recorded from the live RPCs for accounts added in the app; tests/mcp/sql/os-l106-deposit-terms.mjs keeps its shape current.
const server = vi.hoisted(() => ({ accrual: {} as unknown, terms: [] as TermVersion[], commands: [] as Record<string, unknown>[] }));
vi.mock('../../../src/flags', () => ({ isFlagOn: () => true }));
vi.mock('../../../src/data/mode', async original => ({ ...await original<object>(), getMode: () => 'live' }));
vi.mock('../../../src/data/money/session', () => ({ getMoneyOwnerSession: async () => ({ owner: 'owner-one', sessionId: 'session',
  assertCurrent: () => {}, client: { rpc: async (name: string, args: Record<string, unknown>) => {
    if (name === 'money_snapshot') return { data: recorded.snapshot };
    if (name === 'money_accrual_inputs') return { data: server.accrual };
    if (name === 'money_terms_export') return { data: server.terms.filter(v => !args.p_account || v.accountId === args.p_account) };
    if (name === 'money_terms_approve') {
      server.terms.push({ id: String(args.p_id), accountId: String(args.p_account), revision: Number(args.p_previous) + 1,
        approvedAt: recorded.snapshot.asOf, rule: args.p_rule as TermVersion['rule'] });
      return { data: Number(args.p_previous) + 1 };
    }
    if (name === 'money_command') {
      server.commands.push(args.p as Record<string, unknown>); server.accrual = recorded.saved;
      return { data: { status: 'applied', changed: [] } };
    }
    return { data: null };
  } } }) }));

const day = recorded.inputs.asOfOn, opened = recorded.inputs.accounts[0].openedOn;
const saved = recorded.saved.accounts.find(row => row.terms)!, { startedOn, maturityOn, principalMinor, compounding, dayCount } = saved.terms!;
let host: HTMLDivElement, root: ReturnType<typeof createRoot>, client: QueryClient, snapshot: MoneySnapshot;
beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.useFakeTimers({ now: new Date(recorded.snapshot.asOf), toFake: ['Date'] });
  publishAuth({ id: 'owner-one' });
  server.accrual = recorded.inputs; server.terms = []; server.commands = [];
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  document.body.append(host = document.createElement('div')); root = createRoot(host);
  snapshot = await getMoneyApi().snapshot();
});
afterEach(async () => {
  await act(async () => root.unmount()); host.remove(); client.clear();
  publishAuth(null); vi.useRealTimers(); vi.unstubAllGlobals();
});
const show = (view: ReactNode) => act(async () => root.render(<QueryClientProvider client={client}><MemoryRouter>
  <MoneyPrivacyProvider blur={false}>{view}</MoneyPrivacyProvider></MemoryRouter></QueryClientProvider>));
const button = (name: string) => [...document.querySelectorAll('button')].find(b => b.textContent?.trim() === name);
const tap = (name: string) => act(async () => button(name)!.click());
const choose = (label: string) => act(async () => [...document.querySelectorAll('label')].find(l => l.textContent?.trim() === label)!.click());
const visible = () => {
  const copy = document.body.cloneNode(true) as HTMLElement;
  copy.querySelectorAll('[hidden]').forEach(node => node.remove());
  return copy.textContent;
};
const see = (text: string) => act(async () => { await vi.waitFor(() => expect(visible()).toContain(text)); });
const fill = (values: Record<string, string>) => act(async () => {
  for (const [label, value] of Object.entries(values)) {
    const input = [...document.querySelectorAll('label')].find(l => l.textContent === label)!.control as HTMLInputElement;
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event(input instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
  }
});
async function open(kind: 'fd' | 'rd' | 'bank') {
  await show(<AccountDetail account={snapshot.accounts.find(row => row.kind === kind)!} snapshot={snapshot}/>);
  await tap('Check terms');
  await act(async () => { await vi.waitFor(() => expect(button('Add product terms')).toBeTruthy()); });
}
async function preview(issuer = 'Lake Bank', rate = '7.3') {
  await tap(button('Revise terms') ? 'Revise terms' : 'Add product terms');
  await fill({ Issuer: issuer, Product: 'Term deposit', 'Yearly rate (%)': rate, 'Source page': '3', 'Document date': opened, Retrieved: opened, 'Effective from': opened });
  await tap('Preview terms');
}
async function approve() { await tap('Review change'); await tap('Approve terms'); await see('Terms approved.'); }

it.each([['fd', '₹55.00', '₹5.00'], ['rd', '₹6.60', '₹0.60'], ['bank', '₹22.00', '₹2.00']] as const)(
  'estimates interest for a real %s account with the eligible balance the form suggests', async (kind, total, daily) => {
    await open(kind); await preview(); await approve();
    await see('Estimated interest · ' + total);
    expect(visible()).toContain('Estimated outstanding · ' + total);
    expect(visible()).toContain('Estimated per day · ' + daily);
    expect(server.terms[0].rule.eligibility).toBe(kind === 'fd' ? 'principal' : 'closing');
    expect(visible()).not.toContain('Check inputs');
  });
it.each(['a movement list that stops early', 'a balance the movements do not explain'])('never takes a principal from %s', async reason => {
  const accrual = structuredClone(recorded.inputs), row = accrual.accounts.find(item => item.kind === 'fd')!;
  if (reason.startsWith('a movement')) row.movementsComplete = false; else row.balanceMinor += 100;
  server.accrual = accrual;
  await open('fd'); await preview(); await approve();
  await see('Estimated interest · Check inputs');
  expect(visible()).toContain('Unknown');
});
it('records the dates of a deposit and shows its next maturity', async () => {
  const deposits = <ExplanationPage id="deposits" snapshot={snapshot} cash={weeklyCash(snapshot, day, [], false)} invest={true}/>;
  await open('fd'); await preview(); await approve();
  await show(deposits); await see('Estimated ₹55');
  expect(visible()).toContain('Next maturity · Check inputs');
  await show(null);
  await show(<AccountDetail account={snapshot.accounts.find(row => row.kind === 'fd')!} snapshot={snapshot}/>);
  await tap('Check terms'); await see('Estimated interest · ₹55.00');
  await tap('Add deposit dates');
  const value = (label: string) => ([...document.querySelectorAll('label')].find(l => l.textContent === label)!.control as HTMLInputElement).value;
  expect([value('Deposit start date'), value('Deposit principal (₹)'), value('Annual interest rate (%)'), value('Day count')])
    .toEqual([opened, '25000', '7.3', 'actual_365']);
  await fill({ 'Maturity date': opened }); await tap('Save deposit dates');
  expect(visible()).toContain('Enter dated deposit terms'); expect(server.commands).toEqual([]);
  await fill({ 'Maturity date': maturityOn }); await tap('Save deposit dates');
  await see('Edit deposit dates');
  expect(visible()).toMatch(/Maturity \S+ 12 Dec 2027/);
  expect(server.commands).toMatchObject([{ resource: 'money_interest_rules', operation: 'create', expectedVersion: 0,
    patch: { accountId: saved.id, annualRate: '0.073', startedOn, maturityOn, principalMinor, compounding, dayCount } }]);
  await see('Estimated interest · ₹55.00');
  await show(deposits); await see('355 days until the next maturity.');
  expect(visible()).not.toContain('Next maturity · Check inputs');
  expect(visible()).toContain('Estimated ₹55');
});
it('asks before a second source replaces the first, and lists both when the owner keeps them', async () => {
  await open('bank'); await preview('River Bank', '3.65'); await approve(); await see('Estimated interest · ₹11.00');
  await preview('Another source', '7.3');
  expect(visible()).toContain('Does this source replace River Bank · Term deposit?');
  expect(button('Review change')!.disabled).toBe(true);
  expect(visible()).not.toContain('Estimated before');
  await choose('No, keep both');
  expect(visible()).toContain('after Check inputs');
  await approve(); await see('Two sources disagree');
  expect(server.terms.map(v => v.rule.replaces)).toEqual([[], []]);
  expect(visible()).toContain('Conflict'); expect(visible()).toContain('River Bank'); expect(visible()).toContain('Another source');
  expect(visible()).toContain('Estimated interest · Check inputs');
  // The same document settles it later, once the owner says that it replaces the other.
  await preview('Another source', '7.3');
  await choose('No, keep both');
  expect(visible()).toContain('Both sources are already recorded.');
  await choose('Yes, replace it');
  await approve(); await see('Estimated interest · ₹22.00');
  expect(server.terms[2].rule.replaces).toEqual(server.terms.slice(0, 2).map(v => v.id));
  // A renewal of one source asks nothing.
  await preview('another  SOURCE', '3.65');
  expect(visible()).not.toContain('Does this source replace');
  await approve(); await see('Estimated interest · ₹11.00');
});
