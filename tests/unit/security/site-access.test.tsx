// @vitest-environment-options {"url":"https://localhost/lemma/"}
import {act} from 'react';
import {createRoot} from 'react-dom/client';
import {MemoryRouter} from 'react-router';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {expect, test, vi} from 'vitest';
import type {SiteAccessEntry, SiteAccessRevokeArguments} from '../../../src/contracts';
import {authGeneration, publishAuth} from '../../../src/data/authBoundary';
import {SiteRules} from '../../../src/features/security/rules/SiteRules';
import {readPhoneSiteAccess} from '../../../src/features/security/rules/siteAccessPhone';

const rpc = vi.hoisted(() => vi.fn());
vi.mock('../../../src/features/security/data', () => ({securityRpc: rpc}));

const installed: SiteAccessEntry = {
  origin: 'https://catalogue.invalid:8443', source: 'installed', level: 'everyday', duration: 'installed',
  since: '2026-12-06T12:30:00Z', grant_id: null, status: 'active',
};

function buttonByText(host: ParentNode, text: string) {
  return Array.from(host.querySelectorAll('button')).find(button => button.textContent === text);
}

function untilRendered(assertion: () => void) {
  return vi.waitFor(async () => {
    await act(async () => {});
    assertion();
  });
}

test('Android Site access rejects a function offered as the Capacitor bridge', async () => {
  const owner = 'site-access-owner';
  const nativePromise = vi.fn(async () => ({ok: true, owner_id: owner, sites: [installed]}));
  vi.stubGlobal('androidBridge', {postMessage: vi.fn()});
  vi.stubGlobal('Capacitor', Object.assign(() => {}, {
    isNativePlatform: () => true, getPlatform: () => 'android', nativePromise,
    PluginHeaders: [{name: 'LemmaLife', methods: [{name: 'siteAccessList', rtype: 'promise'}]}],
  }));
  try {
    await expect(readPhoneSiteAccess(owner)).resolves.toBeNull();
    expect(nativePromise).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
  }
});

test('Android Site access binds bridge results to the owner, retries one operation and waits for the signed Core result', async () => {
  const owner = 'site-access-owner';
  const previousOwner = 'previous-owner';
  const command: SiteAccessRevokeArguments = {
    operation_id: '90000000-0000-4000-8000-000000000007',
    target: {kind: 'installed', origin: installed.origin},
    revoked_from: 'phone',
  };
  let queued = false;
  let signedAck = false;
  let appliedOnPhone = false;
  let listOwner = previousOwner;
  let holdLocalList = false;
  let completeLocalList: ((result: unknown) => void) | undefined;
  const apply = vi.fn().mockReturnValueOnce({ok: true, owner_id: previousOwner}).mockImplementation(() => {
    appliedOnPhone = true;
    return {ok: true, owner_id: owner};
  });
  const nativePromise = vi.fn(async (_plugin: string, method: string, args: unknown) => {
    if (method === 'siteAccessList') {
      if (holdLocalList) return new Promise(resolve => {completeLocalList = resolve;});
      return {ok: true, owner_id: listOwner, sites: appliedOnPhone ? [] : [installed]};
    }
    expect(method).toBe('siteAccessRevoke');
    expect(queued).toBe(true);
    return apply(args);
  });
  vi.stubGlobal('androidBridge', {postMessage: vi.fn()});
  vi.stubGlobal('Capacitor', {
    isNativePlatform: () => true, getPlatform: () => 'android', nativePromise,
    PluginHeaders: [{name: 'LemmaLife', methods: [
      {name: 'siteAccessList', rtype: 'promise'}, {name: 'siteAccessRevoke', rtype: 'promise'},
    ]}],
  });
  rpc.mockImplementation(async (name: string) => {
    if (name === 'life_site_rules_snapshot') return {revision: 'test', defaultsRevision: null, sessionId: null, sessionRevision: null, targets: []};
    if (name === 'life_site_access_list') return {sites: queued && !signedAck ? [{...installed, status: 'revoking'}] : []};
    if (name === 'life_site_access_revoke') {
      queued = true;
      return {operation_id: command.operation_id, status: 'revoking'};
    }
    throw new Error('Unexpected security RPC ' + name);
  });

  const host = document.createElement('div');
  const root = createRoot(host);
  const cache = new QueryClient({defaultOptions: {queries: {retry: false}, mutations: {retry: false}}});
  const previousActEnvironment = Reflect.get(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
  try {
    document.body.append(host);
    publishAuth({id: owner});
    const generation = authGeneration();
    const queryKey = ['life-site-access', generation, false] as const;
    await act(async () => root.render(<QueryClientProvider client={cache}><MemoryRouter>
      <SiteRules generation={generation} demo={false} back="/settings?section=security"/>
    </MemoryRouter></QueryClientProvider>));
    await act(async () => buttonByText(host, 'Site access')!.click());
    await untilRendered(() => expect(host.textContent).toContain('No sites have AI access.'));
    expect(host.textContent).not.toContain(installed.origin);
    listOwner = owner;
    await act(async () => {await cache.invalidateQueries({queryKey});});
    await untilRendered(() => expect(buttonByText(host, 'Revoke')).toBeDefined());
    expect(host.textContent).toContain(installed.origin);
    expect(nativePromise).toHaveBeenCalledWith('LemmaLife', 'siteAccessList', {expected_owner: owner});
    await act(async () => buttonByText(host, 'Revoke')!.click());
    expect(apply).not.toHaveBeenCalled();
    expect(rpc.mock.calls.some(([name]) => name === 'life_site_access_revoke')).toBe(false);

    await act(async () => buttonByText(host, 'Confirm revoke')!.click());
    await untilRendered(() => expect(host.querySelector('[role="alert"]')?.textContent).toContain('You can retry'));
    expect(appliedOnPhone).toBe(false);
    expect(host.querySelector('[role="status"]')?.textContent).toBe('Revoking…');
    await act(async () => buttonByText(host, 'Confirm revoke')!.click());
    await untilRendered(() => {
      expect(appliedOnPhone).toBe(true);
      expect(host.querySelector('dialog[open]')).toBeNull();
      expect(host.querySelector('[role="status"]')?.textContent).toBe('Revoking…');
    });
    expect(rpc.mock.calls.filter(([name]) => name === 'life_site_access_revoke')).toEqual([
      ['life_site_access_revoke', {p_target: command.target, p_from: 'phone'}],
      ['life_site_access_revoke', {p_target: command.target, p_from: 'phone'}],
    ]);
    expect(nativePromise.mock.calls.filter(([, method]) => method === 'siteAccessRevoke')).toEqual([
      ['LemmaLife', 'siteAccessRevoke', {...command, expected_owner: owner}],
      ['LemmaLife', 'siteAccessRevoke', {...command, expected_owner: owner}],
    ]);

    const localReads = () => nativePromise.mock.calls.filter(([, method]) => method === 'siteAccessList').length;
    const beforeAck = localReads();
    signedAck = true;
    await act(async () => {await cache.invalidateQueries({queryKey});});
    await untilRendered(() => expect(host.textContent).toContain('No sites have AI access.'));
    expect(host.textContent).not.toContain(installed.origin);
    expect(localReads()).toBeGreaterThan(beforeAck);

    holdLocalList = true;
    let refresh: Promise<void>;
    await act(async () => {refresh = cache.invalidateQueries({queryKey});});
    await vi.waitFor(() => expect(completeLocalList).toBeDefined());
    await act(async () => {
      publishAuth({id: 'next-owner'});
      completeLocalList!({ok: true, owner_id: owner, sites: [installed]});
      await refresh;
    });
    await untilRendered(() => expect(host.textContent).toContain('Could not load site access.'));
    expect(host.textContent).not.toContain(installed.origin);
  } finally {
    await act(async () => root.unmount());
    cache.clear();
    host.remove();
    publishAuth(null);
    vi.unstubAllGlobals();
    Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', previousActEnvironment);
  }
});
