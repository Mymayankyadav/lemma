import {act} from 'react';
import {createRoot, type Root} from 'react-dom/client';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {MemoryRouter, useLocation, useNavigate} from 'react-router';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {changeIntegration, readIntegrations} from '../../../src/data/life/integrations';
import LifeIntegrations, {LifeIntegrationGrants} from '../../../src/features/settings/v7/LifeIntegrations';
import {SnackbarProvider} from '../../../src/ui/v8';

vi.mock('../../../src/flags', () => ({isFlagOn: (flag: string) => flag === 'v8Look' || flag === 'life'}));

let host: HTMLDivElement, root: Root, cache: QueryClient;

beforeEach(async () => {
  Object.assign(globalThis, {IS_REACT_ACT_ENVIRONMENT: true});
  sessionStorage.clear();localStorage.clear();window.history.replaceState({}, '', '/lemma/?demo=1');
  await changeIntegration(true, 'github', 'connect', {login: 'lemma-studies'}, false);
  host = document.createElement('div');document.body.append(host);root = createRoot(host);
  cache = new QueryClient({defaultOptions: {queries: {retry: false, gcTime: 0}}});
});
afterEach(async () => {await act(async () => root.unmount());cache.clear();host.remove();sessionStorage.clear();localStorage.clear();});

const integration = async () => (await readIntegrations(true)).find(row => row.provider === 'github');
const namedButton = (label: string) => [...host.querySelectorAll('button')].find(button => button.textContent === label);

function NavigationProbe() {
  const location = useLocation(), navigate = useNavigate();
  return <><output data-testid="test-url">{location.search}</output><button onClick={() => navigate(-1)}>Browser back</button></>;
}

async function render(page: 'settings' | 'security', provider = 'github') {
  await act(async () => root.render(<MemoryRouter initialEntries={['/settings', `/settings?section=integrations${provider ? `&provider=${provider}` : ''}`]}>
    <NavigationProbe/>
    <QueryClientProvider client={cache}><SnackbarProvider>
      {page === 'settings' ? <LifeIntegrations/> : <LifeIntegrationGrants/>}
    </SnackbarProvider></QueryClientProvider>
  </MemoryRouter>));
}

function expectConsentFields() {
  expect([...host.querySelectorAll('.consent-details dt')].map(term => term.textContent)).toEqual(['Can read', 'Can propose', 'Cannot', 'Expires', 'Revoke']);
}

describe('OS-L56 data integrations', () => {
  it('auto-saves an edited public source with Undo and links to Security for revocation', async () => {
    await render('settings');
    const input = () => host.querySelector<HTMLInputElement>('[data-setting-id="integration-github-config"] input');
    await expect.poll(() => input()?.value).toBe('lemma-studies');
    expectConsentFields();
    expect(namedButton('Stop following GitHub')).toBeUndefined();
    expect([...host.querySelectorAll('a')].some(link => link.href.includes('view=connections#life-integration-grants'))).toBe(true);
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input(), 'new-lemma-studies');
      input()!.dispatchEvent(new Event('input', {bubbles: true}));
      input()!.dispatchEvent(new FocusEvent('focusout', {bubbles: true}));
    });
    await expect.poll(async () => (await integration())?.config.login).toBe('new-lemma-studies');
    await expect.poll(() => namedButton('Undo')).toBeDefined();
    await act(async () => namedButton('Undo')!.click());
    await expect.poll(async () => (await integration())?.config.login).toBe('lemma-studies');
    expect(input()?.value).toBe('lemma-studies');
  });

  it('stops and restores a public-source grant through the Security console', async () => {
    await render('security');
    await expect.poll(() => namedButton('Stop following GitHub')).toBeDefined();
    await act(async () => namedButton('Stop following GitHub')!.click());
    await expect.poll(async () => (await integration())?.status).toBe('disconnected');
    await expect.poll(() => namedButton('Undo')).toBeDefined();
    await act(async () => namedButton('Undo')!.click());
    await expect.poll(async () => (await integration())?.status).toBe('ready');
    expect((await integration())?.config).toEqual({login: 'lemma-studies'});
  });

  it('shows the same five consent fields before Gmail approval and lets the owner deny', async () => {
    await render('settings', 'gmail');
    await expect.poll(() => namedButton('Review Gmail access')).toBeDefined();
    await act(async () => namedButton('Review Gmail access')!.click());
    expectConsentFields();
    expect(namedButton('Allow read-only')).toBeDefined();
    await act(async () => namedButton('Deny')!.click());
    expect(namedButton('Allow read-only')).toBeUndefined();
    expect((await readIntegrations(true)).find(row => row.provider === 'gmail')?.status).toBe('needs_auth');
  });

  it('shows each provider’s current status and keeps Integrations in history while viewing Gmail consent', async () => {
    await render('settings', '');
    const row = (name: string) => host.querySelector(`[data-setting-id="integration-${name}"]`);
    await expect.poll(() => row('github')?.textContent).toContain('Connected');
    expect(row('gmail')?.textContent).toContain('Sign in again');
    expect(row('youtube')?.textContent).toContain('Disconnected');
    await act(async () => row('gmail')?.querySelector('button')?.click());
    expect(host.querySelector('[data-testid="test-url"]')?.textContent).toContain('provider=gmail');
    await act(async () => namedButton('Review Gmail access')?.click());
    expect(host.querySelector('[data-testid="test-url"]')?.textContent).toContain('consent=1');
    await act(async () => namedButton('Browser back')?.click());
    expect(host.querySelector('[data-testid="test-url"]')?.textContent).toBe('?section=integrations');
    expect(row('gmail')?.textContent).toContain('Sign in again');
  });
});
