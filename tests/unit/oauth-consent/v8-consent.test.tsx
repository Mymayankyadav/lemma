import {act, type ReactNode} from 'react';
import {createRoot} from 'react-dom/client';
import {afterEach, beforeEach, expect, test, vi} from 'vitest';
import {ConsentForm} from '../../../src/features/oauth-consent/ConsentForm';
import ConsentPage from '../../../src/features/oauth-consent/Page';
import {ConsentPreparationError, lifeScopes, type ConsentRequest} from '../../../src/features/oauth-consent/consent';

const {getUser, getAuthorizationDetails, signInWithOAuth} = vi.hoisted(() => ({
  getUser: vi.fn(), getAuthorizationDetails: vi.fn(), signInWithOAuth: vi.fn(),
}));
vi.mock('../../../src/data/live/client', () => ({liveClient: () => ({auth: {getUser, signInWithOAuth, oauth: {getAuthorizationDetails}}})}));
vi.mock('../../../src/flags', () => ({isFlagOn: (name: string) => name === 'v8Look'}));

const request = {
  authorization_id: 'test-authorization-123456', client: {id: 'oauth-client', name: 'Chat client'},
  redirect_uri: 'https://connector.invalid/return', scope: 'email profile',
  user: {id: 'test-owner', email: 'owner@example.invalid'},
} satisfies ConsentRequest;

let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  window.history.replaceState(null, '', '/');
  vi.unstubAllGlobals();
});

const render = (element: ReactNode) => act(async () => root.render(element));
const buttons = () => Array.from(host.querySelectorAll('button'));
const button = (name: string) => buttons().find(row => row.textContent === name)!;
const headings = () => [...host.querySelectorAll('dt')].map(row => row.textContent);

test('v8 shows the common disclosure and submits the same read-only scope IDs', async () => {
  const decide = vi.fn(async () => {});
  await render(<ConsentForm request={request} scopes={lifeScopes} decide={decide} v8/>);
  expect(headings()).toEqual(['Signed in as', 'Returns to', 'Requested sign-in scopes', 'Can read', 'Can propose', 'Cannot', 'Expires', 'Revoke']);
  expect(host.textContent).toContain('email, profile');
  expect(button('Allow selected access')).toBeDefined();
  expect(host.querySelector('a')?.getAttribute('href')).toContain('#/settings?section=security&view=connections');
  const choose = (name: string) => [...host.querySelectorAll('label')].find(row => row.textContent === name)!.querySelector('input')!;
  expect(choose('Connect to Lemma Browser').checked).toBe(true);
  await act(async () => choose('Connect to Lemma Browser').click());
  expect(button('Allow sign-in')).toBeDefined();
  await act(async () => choose('Read life context').click());
  await act(async () => choose('Look up information').click());
  expect(host.textContent).toContain('Read life context · 24 hours');
  expect(host.textContent).toContain('Look up information · 15 minutes');
  await act(async () => button('Allow read-only').click());
  expect(decide).toHaveBeenCalledExactlyOnceWith(['life.context.read', 'life.lookup']);
});

test('the default Browser selection discloses its page reads before approval without duplicating the permission', async () => {
  const decide = vi.fn(async () => {});
  await render(<ConsentForm request={request} scopes={lifeScopes} decide={decide} v8/>);
  const readDetails = () => [...host.querySelectorAll('.consent-details dt')]
    .find(row => row.textContent === 'Can read')!.nextElementSibling!;
  const browser = [...host.querySelectorAll('label')].find(row => row.textContent === 'Connect to Lemma Browser')!.querySelector('input')!;
  expect(host.querySelectorAll('input[type="checkbox"]')).toHaveLength(lifeScopes.length);
  expect(browser.checked).toBe(true);
  expect(readDetails().querySelectorAll('input:checked')).toHaveLength(0);
  expect(readDetails().textContent).toContain('Browser pages permitted by your site rules during an approved Drive session while you are present.');
  await act(async () => browser.click());
  expect(readDetails().textContent).not.toContain('Browser pages permitted');
  expect(button('Allow sign-in')).toBeDefined();
  await act(async () => browser.click());
  expect(readDetails().textContent).toContain('Browser pages permitted');
  await act(async () => button('Allow selected access').click());
  expect(decide).toHaveBeenCalledExactlyOnceWith(['life.browser']);
});

test('Denial sends no scopes and a preparation failure preserves the decision options', async () => {
  const decide = vi.fn().mockRejectedValueOnce(new ConsentPreparationError('Could not prepare scopes')).mockResolvedValueOnce(undefined);
  await render(<ConsentForm request={request} scopes={lifeScopes} decide={decide} v8/>);
  await act(async () => button('Allow selected access').click());
  expect(host.querySelector('[role="alert"]')?.textContent).toContain("Couldn't finish this decision");
  expect(button('Deny').disabled).toBe(false);
  await act(async () => button('Deny').click());
  expect(decide.mock.calls).toEqual([[['life.browser']], [null]]);
});

test('the existing consent form keeps its scope labels and actions with v8 off', async () => {
  const decide = vi.fn(async () => {});
  await render(<ConsentForm request={request} scopes={lifeScopes} decide={decide}/>);
  expect(headings()).toEqual(['Signed in as', 'Returns to', 'Requested sign-in scopes']);
  expect(host.textContent).toContain('Choose what this app can use without asking each time. Each permission expires.');
  await act(async () => button('Allow access').click());
  expect(decide).toHaveBeenCalledExactlyOnceWith(['life.browser']);
});

test('a v8 authorization is reviewable only after its verified request loads', async () => {
  window.history.replaceState(null, '', `/?authorization_id=${request.authorization_id}`);
  getUser.mockResolvedValue({data: {user: request.user}});
  let reply: (value: {data: ConsentRequest}) => void = () => {};
  getAuthorizationDetails.mockReturnValue(new Promise(resolve => {reply = resolve;}));
  await render(<ConsentPage/>);
  expect(host.querySelector('[role="status"]')?.textContent).toContain('Checking the authorization request');
  expect(button('Deny')).toBeUndefined();
  await act(async () => reply({data: request}));
  expect(headings().slice(-5)).toEqual(['Can read', 'Can propose', 'Cannot', 'Expires', 'Revoke']);
  expect(button('Deny')).toBeDefined();
});

test('invalid and failed v8 requests provide a recovery link without offering approval', async () => {
  window.history.replaceState(null, '', '/?authorization_id=short');
  await render(<ConsentPage key="invalid"/>);
  expect(getUser).not.toHaveBeenCalled();
  expect(host.querySelector('[role="alert"]')?.textContent).toContain('Return to the app and start again');
  expect(host.querySelector('a')?.getAttribute('href')).toContain('#/connections');
  expect(button('Deny')).toBeUndefined();

  window.history.replaceState(null, '', `/?authorization_id=${request.authorization_id}`);
  getUser.mockResolvedValue({data: {user: request.user}});
  getAuthorizationDetails.mockRejectedValue(new Error('No connection'));
  await render(<ConsentPage key="failed"/>);
  expect(host.querySelector('[role="alert"]')?.textContent).toContain('Return to the app and start again');
  expect(button('Allow selected access')).toBeUndefined();
});
