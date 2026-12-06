import {act} from 'react';
import {createRoot} from 'react-dom/client';
import {MemoryRouter} from 'react-router';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {expect, test, vi} from 'vitest';
import {authGeneration, publishAuth} from '../../../src/data/authBoundary';
import {SiteRules} from '../../../src/features/security/rules/SiteRules';
import type {RuleDecision, RuleSnapshot} from '../../../src/features/security/rules/model';
import {platformPort} from '../../../src/platform/port';

const {rpc, invoke} = vi.hoisted(() => ({rpc: vi.fn(), invoke: vi.fn()}));
vi.mock('../../../src/features/security/data', () => ({securityRpc: rpc}));
vi.mock('../../../src/data/live/client', () => ({liveClient: () => ({functions: {invoke}})}));

const owner = 'rules-owner';
const origin = 'https://new-site.invalid';
const revision = 'a'.repeat(64);
const readRow = (host: HTMLElement) => Array.from(host.querySelectorAll('fieldset'))
  .find(row => row.querySelector('legend')?.textContent?.startsWith('Read a page'));

async function withEditor(check: (host: HTMLElement, cache: QueryClient) => Promise<void>) {
  const host = document.createElement('div');
  const root = createRoot(host);
  const cache = new QueryClient({defaultOptions: {queries: {retry: false}, mutations: {retry: false}}});
  const priorActEnvironment = Reflect.get(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
  try {
    document.body.append(host);
    publishAuth({id: owner});
    const generation = authGeneration();
    await act(async () => root.render(<QueryClientProvider client={cache}><MemoryRouter>
      <SiteRules generation={generation} demo={false} back="/settings?section=security"/>
    </MemoryRouter></QueryClientProvider>));
    await act(async () => {await vi.waitFor(() => expect(cache.getQueryState(['life-site-rules', generation, false])?.status).toBe('success'));});
    await check(host, cache);
  } finally {
    await act(async () => root.unmount());
    cache.clear();
    host.remove();
    publishAuth(null);
    Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', priorActEnvironment);
  }
}

test('web can explicitly block a new site action that still follows the phone default', async () => {
  let rule: RuleSnapshot['targets'][number] = {kind: 'site', target: origin, label: 'New site', session: [],
    permanent: [{action: 'read', decision: null, unsigned: false}]};
  rpc.mockImplementation(async (name: string) => {
    if (name === 'life_site_rules_snapshot') return {
      revision, defaultsRevision: null, sessionId: null, sessionRevision: null, targets: [rule],
    };
    if (name !== 'life_site_rule_tighten') throw new Error('Unexpected Life RPC');
    rule = {...rule, permanent: [{action: 'read', decision: 'blocked', unsigned: true}]};
    return {applied: true};
  });
  await withEditor(async (host, cache) => {
    const options = Array.from(readRow(host)!.querySelectorAll('input'));
    const [block, ask, session, allow] = options;
    expect(readRow(host)?.textContent).toContain('Phone default');
    expect(options.every(option => !option.checked)).toBe(true);
    expect(block.disabled).toBe(false);
    expect([ask, session, allow].every(option => option.disabled)).toBe(true);
    await act(async () => {
      block.click();
      await vi.waitFor(() => expect(cache.isMutating()).toBe(0));
    });
    expect(rpc).toHaveBeenCalledWith('life_site_rule_tighten', {p_change: {
      targetKind: 'site', target: origin, action: 'read', scope: 'permanent', decision: 'blocked', revision, sessionId: null,
    }});
    expect(readRow(host)?.querySelector('input:checked')).toBe(block);
    expect(readRow(host)?.textContent).toContain('Unsigned on this device');
    expect(invoke).not.toHaveBeenCalled();
  });
});

test('the Android editor tightens a phone default and shows it only in the matching session', async () => {
  let sessionId = '99000000-0000-4000-8000-000000000001';
  const sessionRevision = 'e'.repeat(64);
  let nativeDecision: RuleDecision = 'session-only';
  rpc.mockImplementation(async (name: string): Promise<RuleSnapshot> => {
    if (name !== 'life_site_rules_snapshot') throw new Error('Unexpected Life RPC');
    const choice = {action: 'read', decision: null, unsigned: false} as const;
    return {revision, defaultsRevision: 'd'.repeat(64), sessionId, sessionRevision,
      targets: [{kind: 'site', target: origin, label: 'New site', session: [choice], permanent: [choice]}]};
  });
  vi.stubGlobal('Capacitor', {isNativePlatform: () => true, getPlatform: () => 'android'});
  const supports = vi.spyOn(platformPort.life, 'supports').mockReturnValue(true);
  const rulesGet = vi.spyOn(platformPort.life, 'rulesGet').mockImplementation(async () => ({ok: true, rules: [
    {target: 'new-site.invalid', actionClass: 'read', decision: nativeDecision, source: 'session', signedHere: true},
    {target: 'new-site.invalid', actionClass: 'read', decision: 'blocked', source: 'site', signedHere: false},
  ]}));
  const rulesSet = vi.spyOn(platformPort.life, 'rulesSet').mockImplementation(async ({changes: [edit]}) => {
    if (edit.scope !== 'session' || edit.decision !== 'ask-every-time' || nativeDecision !== 'session-only') {
      return {ok: false, error: 'unexpected edit'};
    }
    nativeDecision = edit.decision;
    return {ok: true, applied: 1, changes: [edit]};
  });
  try {
    await withEditor(async (host, cache) => {
      const buttons = Array.from(host.querySelectorAll('button'));
      const saved = buttons.find(button => button.textContent === 'Saved rules')!;
      const session = buttons.find(button => button.textContent === 'Rules for this session')!;
      await act(async () => session.click());
      expect(readRow(host)?.textContent).toContain('Phone default');
      const ask = readRow(host)!.querySelectorAll('input')[1];
      expect(ask.disabled).toBe(false);
      await act(async () => {
        ask.click();
        await vi.waitFor(() => expect(cache.getMutationCache().getAll()[0]?.state.status).toBe('success'));
      });
      expect(rulesSet).toHaveBeenCalledExactlyOnceWith({changes: [
        {target: 'new-site.invalid', actionClass: 'read', decision: 'ask-every-time', scope: 'session'},
      ]});
      expect(nativeDecision).toBe('ask-every-time');
      expect(readRow(host)?.querySelector('input:checked')).toBe(ask);
      expect(readRow(host)?.textContent).toContain('On this phone');

      await act(async () => saved.click());
      expect(readRow(host)?.querySelector('input:checked')).toBeNull();
      expect(readRow(host)?.textContent).toContain('Phone default');
      await act(async () => session.click());
      expect(readRow(host)?.querySelector('input:checked')).toBe(ask);

      sessionId = '99000000-0000-4000-8000-000000000002';
      await act(async () => cache.invalidateQueries({queryKey: ['life-site-rules', authGeneration(), false]}));
      expect(readRow(host)?.querySelector('input:checked')).toBeNull();
      expect(readRow(host)?.textContent).toContain('Phone default');
      expect(rpc.mock.calls.every(([name]) => name === 'life_site_rules_snapshot')).toBe(true);
      expect(invoke).not.toHaveBeenCalled();
    });
  } finally {
    rulesSet.mockRestore();
    rulesGet.mockRestore();
    supports.mockRestore();
    vi.unstubAllGlobals();
  }
});

test('the Android editor restores a saved rule and retries its proof after a transport failure', async () => {
  const issued = Math.floor(Date.now() / 1000);
  const defaultsRevision = 'd'.repeat(64);
  const statement = ['org.lemma.browser.rules/policy-edit/v1', 'b'.repeat(64), owner, 'fixture-phone', revision,
    defaultsRevision, 'site', origin, 'read', 'permanent', 'blocked', 'session-only', issued, issued + 300, ''].join('\n');
  const signature = 'MAYCAQECAQE=';
  let nativeDecision: RuleDecision = 'blocked';
  let saved = false;
  rpc.mockImplementation(async (name: string): Promise<RuleSnapshot> => {
    if (name !== 'life_site_rules_snapshot') throw new Error('Unexpected Life RPC');
    return {revision: saved ? 'c'.repeat(64) : revision, defaultsRevision,
      sessionId: '99000000-0000-4000-8000-000000000001', sessionRevision: 'e'.repeat(64),
      targets: [{kind: 'site', target: origin, label: 'New site',
        session: [{action: 'read', decision: 'session-only', unsigned: false}], permanent: [{
        action: 'read', decision: saved ? 'session-only' : 'blocked', unsigned: false,
        ...(saved ? {policyEdit: {statement, signatureBase64: signature}} : {}),
      }]}]};
  });
  invoke.mockRejectedValueOnce(new Error('HTTP connection was lost')).mockImplementationOnce(async () => {
    saved = true;
    return {data: {applied: true}, error: null};
  });
  vi.stubGlobal('Capacitor', {isNativePlatform: () => true, getPlatform: () => 'android'});
  const supports = vi.spyOn(platformPort.life, 'supports').mockReturnValue(true);
  const rulesGet = vi.spyOn(platformPort.life, 'rulesGet').mockImplementation(async () => ({ok: true, rules: [
    {target: 'new-site.invalid', actionClass: 'read', decision: 'session-only', source: 'session', signedHere: true},
  ]}));
  const rulesSet = vi.spyOn(platformPort.life, 'rulesSet').mockImplementation(async ({changes: [edit]}) => {
    if (edit.decision === nativeDecision) return {ok: true, applied: 0, changes: []};
    nativeDecision = edit.decision;
    return {ok: true, applied: 1, changes: [{...edit, policyEdit: {statement, signatureBase64: signature}}]};
  });
  try {
    await withEditor(async (host, cache) => {
      const allowSession = readRow(host)!.querySelectorAll('input')[2];
      await act(async () => {
        allowSession.click();
        await vi.waitFor(() => expect(cache.getMutationCache().getAll()[0]?.state.status).toBe('error'));
      });
      const retry = Array.from(host.querySelectorAll('button')).find(button => button.textContent === 'Retry save');
      expect(retry).toBeDefined();
      await act(async () => {
        retry!.click();
        await vi.waitFor(() => expect(cache.getMutationCache().getAll()[1]?.state.status).toBe('success'));
      });
      expect(rulesGet).toHaveBeenCalledOnce();
      expect(rulesSet).toHaveBeenCalledExactlyOnceWith({changes: [
        {target: 'new-site.invalid', actionClass: 'read', decision: 'session-only', scope: 'all'},
      ]});
      expect(invoke).toHaveBeenCalledTimes(2);
      expect(invoke.mock.calls[0]).toEqual(invoke.mock.calls[1]);
      expect(invoke.mock.calls[1][1].body.proof).toEqual({statement, signature});
      expect(readRow(host)?.querySelector('input:checked')).toBe(allowSession);
    });
  } finally {
    rulesSet.mockRestore();
    rulesGet.mockRestore();
    supports.mockRestore();
    vi.unstubAllGlobals();
  }
});
