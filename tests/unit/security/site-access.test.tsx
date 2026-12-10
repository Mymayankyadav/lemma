// @vitest-environment-options {"url":"https://localhost/lemma/"}
import {act} from 'react';
import {createRoot} from 'react-dom/client';
import {MemoryRouter} from 'react-router';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {expect, test, vi} from 'vitest';
import type {SiteAccessEntry, SiteAccessRevokeArguments} from '../../../src/contracts';
import {authGeneration, publishAuth} from '../../../src/data/authBoundary';
import {SiteAccess} from '../../../src/features/security/rules/SiteAccess';
import {SiteRules} from '../../../src/features/security/rules/SiteRules';
import {readPhoneSiteAccess} from '../../../src/features/security/rules/siteAccessPhone';
import {revokeSiteAccessInWorker} from '../../../src/features/security/rules/siteAccessRevocation';
import type {RevocationWorkerContext, SiteRevocationOperation} from '../../../src/features/security/revocationWorkerMessage';
import {revokeUndoWindow} from '../../../src/features/security/useDeferredRevocations';
import {SnackbarProvider} from '../../../src/ui/v8/Snackbar';

const rpc = vi.hoisted(() => vi.fn());
vi.mock('../../../src/features/security/data', () => ({securityRpc: rpc}));

const installed: SiteAccessEntry = {
  origin: 'https://catalogue.invalid:8443', source: 'installed', level: 'everyday', duration: 'installed',
  since: '2026-12-06T12:30:00Z', grant_id: null, status: 'active',
};

const granted: SiteAccessEntry = {...installed, source: 'granted', duration: 'session', grant_id: 'exact-grant'};

function workerSiteFixture(current: SiteAccessEntry) {
  const abortSignal = vi.fn();
  const sessionIsCurrent = vi.fn(async () => true);
  const rpc = vi.fn((name: string) => ({abortSignal: async (signal: AbortSignal) => {
    abortSignal(signal);
    return {data: name === 'life_site_access_list' ? {sites: [current]} : {operation_id: 'accepted-fixture', status: 'revoking'},
      error: null};
  }}));
  const context: RevocationWorkerContext = {db: {rpc} as unknown as RevocationWorkerContext['db'],
    ownerId: 'worker-site-owner', signal: new AbortController().signal, sessionIsCurrent};
  return {rpc, abortSignal, context};
}

test.each([
  {from: 'web' as const, site: granted, target: {kind: 'grant', grant_id: granted.grant_id}},
  {from: 'ipad' as const, site: installed, target: {kind: 'installed', origin: installed.origin}},
])('the $from worker rechecks and revokes only the exact site target as the pinned owner', async ({from, site, target}) => {
  const {rpc, abortSignal, context} = workerSiteFixture({...site});
  await expect(revokeSiteAccessInWorker({kind: 'site-access', site, from}, context)).resolves.toBe('revoked');
  expect(rpc.mock.calls).toEqual([
    ['life_site_access_list', {p_expected_owner: context.ownerId}],
    ['life_site_access_revoke', {p_expected_owner: context.ownerId, p_target: target, p_from: from}],
  ]);
  expect(abortSignal.mock.calls).toEqual([[context.signal], [context.signal]]);
});

test('the worker drops the site revoke if its verified session or the displayed grant changed', async () => {
  const operation: SiteRevocationOperation = {kind: 'site-access', site: granted, from: 'web'};
  const stale = workerSiteFixture({...granted, grant_id: 'replacement-grant'});
  await expect(revokeSiteAccessInWorker(operation, stale.context)).resolves.toBe('changed');
  expect(stale.rpc).toHaveBeenCalledTimes(1);

  const signedOut = workerSiteFixture(granted);
  signedOut.context.sessionIsCurrent = async () => false;
  await expect(revokeSiteAccessInWorker(operation, signedOut.context)).resolves.toBe('changed');
  expect(signedOut.rpc).toHaveBeenCalledTimes(1);
});

function buttonByText(host: ParentNode, text: string) {
  return Array.from(host.querySelectorAll('button')).find(button => button.textContent === text);
}

function untilRendered(assertion: () => void) {
  return vi.waitFor(async () => {
    await act(async () => {});
    assertion();
  });
}

function buttonByName(host: ParentNode, label: string) {
  return Array.from(host.querySelectorAll('button')).find(button => button.getAttribute('aria-label') === label);
}

const tick = (milliseconds: number) => act(async () => {await vi.advanceTimersByTimeAsync(milliseconds);});

async function withV8SiteAccess(owner: string, check: (host: HTMLDivElement) => Promise<void>) {
  const url = window.location.href;
  window.history.replaceState(null, '', '/lemma/?flags=v8Look');
  const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.useFakeTimers();
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  const cache = new QueryClient({defaultOptions: {queries: {retry: false}, mutations: {retry: false}}});
  try {
    publishAuth({id: owner});
    await act(async () => root.render(<QueryClientProvider client={cache}><MemoryRouter><SnackbarProvider>
      <SiteAccess generation={authGeneration()} demo={false}/>
    </SnackbarProvider></MemoryRouter></QueryClientProvider>));
    await tick(1);
    await check(host);
  } finally {
    await act(async () => root.unmount());
    cache.clear();
    host.remove();
    publishAuth(null);
    vi.useRealTimers();
    vi.unstubAllGlobals();
    visibility.mockRestore();
    window.history.replaceState(null, '', url);
  }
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

test('v8 website Site access cancels before dispatch, drops a changed grant and otherwise revokes the exact target after a fresh read', async () => {
  const grant: SiteAccessEntry = {...installed, source: 'granted', duration: 'session', grant_id: 'original-grant'};
  let site: SiteAccessEntry | null = grant;
  rpc.mockImplementation(async (name: string) => {
    if (name === 'life_site_access_list') return {sites: site ? [site] : []};
    if (name === 'life_site_access_revoke') {
      site = null;
      return {operation_id: 'site-revocation', status: 'revoked'};
    }
    throw new Error('Unexpected security RPC ' + name);
  });
  await withV8SiteAccess('site-access-owner', async host => {
    const clickRevoke = () => act(async () => buttonByName(host, `Revoke ${grant.origin}`)!.click());
    const revokeCalls = () => rpc.mock.calls.filter(([name]) => name === 'life_site_access_revoke');

    await clickRevoke();
    expect(host.querySelector('article [role="status"]')?.textContent).toBe('Revoking…');
    expect(host.querySelector('dialog')).toBeNull();
    expect(buttonByText(host, 'Undo')).toBeDefined();
    await tick(revokeUndoWindow - 1);
    expect(revokeCalls()).toEqual([]);
    await act(async () => buttonByName(host, `Undo revoke ${grant.origin}`)!.click());
    await tick(2);
    expect(buttonByName(host, `Revoke ${grant.origin}`)).toBeDefined();
    expect(revokeCalls()).toEqual([]);

    await clickRevoke();
    site = {...grant, level: 'read-only'};
    await tick(revokeUndoWindow + 1);
    expect(host.textContent).toContain('Site access changed.');
    expect(revokeCalls()).toEqual([]);

    await clickRevoke();
    await tick(revokeUndoWindow + 2);
    expect(revokeCalls()).toEqual([['life_site_access_revoke',
      {p_target: {kind: 'grant', grant_id: grant.grant_id}, p_from: 'web'}]]);
    const revokeIndex = rpc.mock.calls.findIndex(([name]) => name === 'life_site_access_revoke');
    expect(rpc.mock.calls[revokeIndex - 1]?.[0]).toBe('life_site_access_list');
    expect(host.textContent).toContain('No sites have AI access.');
    expect(buttonByText(host, 'Undo')).toBeUndefined();
    expect(rpc.mock.calls.every(([name]) => ['life_site_access_list', 'life_site_access_revoke'].includes(name))).toBe(true);
  });
});

test('v8 Site access displays a failed revoke without replacing another site’s Undo', async () => {
  const other = {...installed, origin: 'https://library.example.invalid'};
  rpc.mockImplementation(async (name: string) => {
    if (name === 'life_site_access_list') return {sites: [installed, other]};
    if (name === 'life_site_access_revoke') throw new Error('Fixture request failed');
    throw new Error('Unexpected security RPC ' + name);
  });

  await withV8SiteAccess('site-access-owner', async host => {
    await act(async () => buttonByName(host, `Revoke ${installed.origin}`)!.click());
    await tick(1_000);
    await act(async () => buttonByName(host, `Revoke ${other.origin}`)!.click());
    await tick(revokeUndoWindow - 1_000 + 1);

    const first = [...host.querySelectorAll('article')].find(row => row.dataset.settingId === `site-access-${installed.origin}`)!;
    expect(first.querySelector('[role="alert"]')?.textContent).toContain('Could not confirm site revocation');
    expect(buttonByName(host, `Undo revoke ${other.origin}`)).toBeDefined();
    expect(buttonByText(host.querySelector('.v8-snackbar')!, 'Undo')).toBeDefined();
    await act(async () => buttonByName(host, `Undo revoke ${other.origin}`)!.click());
  });
});

test('v8 Android Site access waits for the signed result and retries the accepted operation on the phone', async () => {
  const owner = 'v8-site-access-owner';
  const operationId = '90000000-0000-4000-8000-000000000008';
  let queued = false;
  let applied = false;
  let signedAck = false;
  const apply = vi.fn().mockReturnValueOnce({ok: true, owner_id: 'wrong-owner'}).mockImplementation(() => {
    applied = true;
    return {ok: true, owner_id: owner};
  });
  const nativePromise = vi.fn(async (_plugin: string, method: string, args: unknown) => {
    if (method === 'siteAccessList') return {ok: true, owner_id: owner, sites: applied ? [] : [installed]};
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
    if (name === 'life_site_access_list') return {sites: queued && !signedAck ? [{...installed, status: 'revoking'}] : []};
    if (name === 'life_site_access_revoke') {
      queued = true;
      return {operation_id: operationId, status: 'revoking'};
    }
    throw new Error('Unexpected security RPC ' + name);
  });
  await withV8SiteAccess(owner, async host => {
    await act(async () => buttonByName(host, `Revoke ${installed.origin}`)!.click());
    expect(queued).toBe(false);
    await tick(revokeUndoWindow + 2);
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('You can retry');
    expect(queued).toBe(true);
    expect(applied).toBe(false);
    await act(async () => buttonByText(host, 'Retry phone revocation')!.click());
    await tick(2);
    expect(applied).toBe(true);
    expect(host.querySelector('article [role="status"]')?.textContent).toBe('Revoking…');
    expect(rpc.mock.calls.filter(([name]) => name === 'life_site_access_revoke')).toEqual([['life_site_access_revoke',
      {p_target: {kind: 'installed', origin: installed.origin}, p_from: 'phone'}]]);
    expect(apply.mock.calls).toEqual(Array.from({length: 2}, () => [{operation_id: operationId,
      target: {kind: 'installed', origin: installed.origin}, revoked_from: 'phone', expected_owner: owner}]));
    signedAck = true;
    await tick(revokeUndoWindow + 2);
    expect(host.textContent).toContain('No sites have AI access.');
  });
});

test('Android can revoke a local site when the initial Core inventory is unavailable', async () => {
  const owner = 'local-inventory-owner';
  const operation_id = '90000000-0000-4000-8000-000000000008';
  const nativePromise = vi.fn(async (_plugin: string, method: string) =>
    method === 'siteAccessList' ? {ok: true, owner_id: owner, sites: [installed]} : {ok: true, owner_id: owner});
  vi.stubGlobal('androidBridge', {postMessage: vi.fn()});
  vi.stubGlobal('Capacitor', {
    isNativePlatform: () => true, getPlatform: () => 'android', nativePromise,
    PluginHeaders: [{name: 'LemmaLife', methods: [
      {name: 'siteAccessList', rtype: 'promise'}, {name: 'siteAccessRevoke', rtype: 'promise'},
    ]}],
  });
  rpc.mockImplementation(async (name: string) => {
    if (name === 'life_site_access_list') throw new Error('Core inventory unavailable');
    if (name === 'life_site_access_revoke') return {status: 'revoking', operation_id};
    throw new Error(name);
  });
  await withV8SiteAccess(owner, async host => {
    const revoke = buttonByName(host, 'Revoke ' + installed.origin);
    expect(revoke).toBeDefined();
    await act(async () => revoke!.click());
    await tick(revokeUndoWindow + 1);
    const target = {kind: 'installed', origin: installed.origin};
    expect(rpc).toHaveBeenCalledWith('life_site_access_revoke', {p_from: 'phone', p_target: target});
    expect(nativePromise).toHaveBeenCalledWith('LemmaLife', 'siteAccessRevoke', {expected_owner: owner, operation_id, target, revoked_from: 'phone'});
    await tick(5_001);
    expect(host.textContent).toContain('Revoking…');
    expect(buttonByName(host, 'Revoke ' + installed.origin)).toBeUndefined();
  });
});
