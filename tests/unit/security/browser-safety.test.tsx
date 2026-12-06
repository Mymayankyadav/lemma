import {act} from 'react';
import {createRoot, type Root} from 'react-dom/client';
import {MemoryRouter} from 'react-router';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {afterEach, beforeEach, expect, test, vi} from 'vitest';
import {publishAuth} from '../../../src/data/authBoundary';
import {SecurityCentre, securityHref} from '../../../src/features/security/SecurityCentre';
import {emptySnapshot, type AuditLine} from '../../../src/features/security/data';
import {browserSafetyTarget, type RuleChange, type RuleSnapshot} from '../../../src/features/security/rules/model';

const {rpc, invoke} = vi.hoisted(() => ({rpc: vi.fn(), invoke: vi.fn()}));
const owner = 'owner-browser-safety';
const site = 'https://catalogue.invalid';
vi.mock('../../../src/data/live/client', () => ({liveClient: () => ({rpc, functions: {invoke}})}));
vi.mock('../../../src/data/mode', () => ({getMode: () => 'live'}));
vi.mock('../../../src/features/money/appLock', () => ({hasMoneyWebPin: () => false}));

let host: HTMLDivElement;
let root: Root;
let cache: QueryClient;
let previousActEnvironment: unknown;

beforeEach(() => {
  previousActEnvironment = Reflect.get(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  cache = new QueryClient({defaultOptions: {queries: {retry: false}, mutations: {retry: false}}});
  publishAuth({id: owner});
});

afterEach(async () => {
  await act(async () => root.unmount());
  cache.clear();
  host.remove();
  publishAuth(null);
  rpc.mockReset();
  invoke.mockReset();
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', previousActEnvironment);
});

function queryResponse(data: unknown) {
  const result = Promise.resolve({data, error: null});
  return Object.assign(result, {abortSignal: () => result});
}

function fixture(data: RuleSnapshot, activity: AuditLine[] = []) {
  rpc.mockImplementation((name: string, args: {p_expected_owner: string; p_change?: RuleChange}) => {
    expect(args.p_expected_owner).toBe(owner);
    if (name === 'life_security_overview') return queryResponse(emptySnapshot);
    if (name === 'life_site_rules_snapshot') return queryResponse(structuredClone(data));
    if (name === 'life_security_audit') return queryResponse(activity);
    expect(name).toBe('life_site_rule_tighten');
    const change = args.p_change!;
    expect(change).toMatchObject({decision: 'blocked', revision: data.revision, scope: 'permanent', sessionId: null});
    if (change.target === browserSafetyTarget) {
      expect(change.targetKind).toBe('group');
      const setting = change.action === 'secret.fill.code' ? 'smsCodes' : 'passwordFill';
      data.browserSafety![setting] = false;
    } else {
      const choice = data.targets.find(target => target.target === change.target)!.permanent.find(row => row.action === change.action)!;
      choice.decision = 'blocked';
      choice.unsigned = true;
    }
    data.revision = (Number.parseInt(data.revision.slice(0, 1), 16) + 1).toString(16).repeat(64);
    return queryResponse({applied: true});
  });
}

function snapshot(): RuleSnapshot {
  return {
    revision: 'a'.repeat(64), defaultsRevision: 'd'.repeat(64), sessionId: null, sessionRevision: null,
    browserSafety: {smsCodes: true, passwordFill: true},
    targets: [{kind: 'site', target: site, label: 'Catalogue', session: [], permanent: [
      {action: 'order', decision: 'passkey', unsigned: false},
      {action: 'send', decision: 'passkey', unsigned: false},
      {action: 'account.create', decision: 'passkey', unsigned: false},
      {action: 'account.change', decision: 'passkey', unsigned: false},
      {action: 'delete', decision: 'passkey', unsigned: false},
      {action: 'secret.fill.password', decision: 'passkey', unsigned: false},
    ]}],
  };
}

async function render(view: string, key = 'initial') {
  await act(async () => root.render(<QueryClientProvider client={cache}>
    <MemoryRouter key={key} initialEntries={[securityHref + '&view=' + view]}><SecurityCentre/></MemoryRouter>
  </QueryClientProvider>));
}

async function waitFor(assertion: () => void) {
  await vi.waitFor(async () => {
    await act(async () => {});
    assertion();
  }, {interval: 10});
}

function input(name: string, parent: ParentNode = host) {
  const match = Array.from(parent.querySelectorAll('input')).find(control => control.labels?.[0]?.textContent === name);
  expect(match, name).toBeDefined();
  return match!;
}

test('Browser safety shows the four levels and fixed UPI payment, saves both switches, and locks web re-enabling', async () => {
  fixture(snapshot());
  await render('browser-safety');
  await waitFor(() => expect(input('Codes from SMS').checked && input('Password fill').checked).toBe(true));
  const permissions = host.querySelector('section[aria-labelledby="life-browser-levels-title"]')!;
  expect(Array.from(permissions.querySelectorAll('li strong'), title => title.textContent)).toEqual([
    'Read and browse', 'Fill forms and add to cart', 'Sign in or submit a form', 'Order, send, delete or manage accounts',
    'Pay in your UPI app',
  ]);
  expect(permissions.querySelector('li:last-child')?.textContent).toContain('Claude pauses at checkout.');
  expect(permissions.querySelector('li:last-child input, li:last-child button')).toBeNull();
  expect(permissions.textContent).toContain('Passkey');

  await act(async () => input('Codes from SMS').click());
  await waitFor(() => expect(input('Codes from SMS')).toMatchObject({checked: false, disabled: true}));
  await act(async () => input('Password fill').click());
  await waitFor(() => expect(input('Password fill')).toMatchObject({checked: false, disabled: true}));
  await act(async () => { await cache.resetQueries(); });
  await render('browser-safety', 'returned');
  await waitFor(() => expect(input('Codes from SMS')).toMatchObject({checked: false, disabled: true}));
  expect(input('Password fill')).toMatchObject({checked: false, disabled: true});
  expect(rpc.mock.calls.filter(([name]) => name === 'life_site_rule_tighten').map(([, args]) => args.p_change.action))
    .toEqual(['secret.fill.code', 'secret.fill.password']);
  expect(invoke).not.toHaveBeenCalled();
});

test('password fill site list saves a per-site block independently of the global switch', async () => {
  fixture(snapshot());
  await render('browser-safety');
  await waitFor(() => expect(host.querySelector('summary')?.textContent).toBe('Password fill sites (1)'));
  await act(async () => host.querySelector('summary')!.click());
  expect(input('catalogue.invalid')).toMatchObject({checked: true, disabled: false});
  await act(async () => input('catalogue.invalid').click());
  await waitFor(() => expect(input('catalogue.invalid')).toMatchObject({checked: false, disabled: true}));
  expect(input('Password fill').checked).toBe(true);
  expect(rpc).toHaveBeenCalledWith('life_site_rule_tighten', {
    p_expected_owner: owner, p_change: {targetKind: 'site', target: site, action: 'secret.fill.password',
      decision: 'blocked', scope: 'permanent', sessionId: null, revision: 'a'.repeat(64)},
  });
});

test('the site rule editor restricts risky actions to Passkey or Block and persists web tightening only', async () => {
  fixture(snapshot());
  await render('rules');
  await waitFor(() => expect(host.querySelector('select')).not.toBeNull());
  const rule = (name: string) => Array.from(host.querySelectorAll('fieldset')).find(field => field.querySelector('legend')?.textContent?.startsWith(name))!;
  for (const name of ['Place orders', 'Send messages', 'Create accounts', 'Change accounts', 'Delete or cancel']) {
    const field = rule(name);
    expect(Array.from(field.querySelectorAll('input'), radio => radio.labels?.[0]?.textContent)).toEqual(['Block', 'Passkey']);
    expect(input('Passkey', field).checked).toBe(true);
  }
  const pay = Array.from(host.querySelectorAll('.life-site-rule-fixed')).find(row => row.querySelector('strong')?.textContent === 'Pay');
  expect(pay?.textContent).toContain('In your UPI app');
  expect(pay?.querySelector('input')).toBeNull();
  await act(async () => input('Block', rule('Place orders')).click());
  await waitFor(() => expect(input('Passkey', rule('Place orders'))).toMatchObject({checked: false, disabled: true}));
  expect(input('Block', rule('Place orders')).checked).toBe(true);
  expect(rule('Place orders').textContent).toContain('Unsigned on this device');
  expect(invoke).not.toHaveBeenCalled();
});

test('What it saw renders the four redacted event names and exact sites with time', async () => {
  const time = '2026-12-05T14:15:00.000Z';
  const details = {at: time, client: null, session: 'fixture', tool: 'browser_act', operation: 'secure_fill', outcome: 'filled'};
  const events = [
    ['code_filled', 'Code filled'], ['password_filled', 'Password filled'],
    ['approved_with_passkey', 'Approved with passkey'], ['paid_in_upi_app', 'Paid in your UPI app (you)'],
  ] as const;
  const activity = events.map(([event], i) => ({...details, id: String(i), event, origin: `https://fixture-${i}.invalid`,
    value: 'unrendered-fixture-value'}));
  fixture(snapshot(), [...activity, {...details, id: 'waiting', operation: 'click', outcome: 'your_turn_payment'},
    {...details, id: 'malformed', event: 'code_filled', origin: 'https://fixture.invalid/hidden-fixture-value'}]);
  await render('audit');
  await waitFor(() => expect(host.querySelectorAll('ol li')).toHaveLength(6));

  for (const [i, [, title]] of events.entries()) {
    const lines = Array.from(host.querySelectorAll('ol li')).filter(line => line.querySelector('strong')?.textContent === title);
    expect(lines).toHaveLength(1);
    expect(lines[0].textContent).toContain(`fixture-${i}.invalid`);
    expect(lines[0].querySelector('time')?.dateTime).toBe(time);
  }
  expect(host.textContent).toContain('Your turn in your UPI app');
  expect(host.textContent).not.toContain('unrendered-fixture-value');
  expect(host.textContent).not.toContain('hidden-fixture-value');
});
