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
    // React Query notifies the mounted editor after the cache settles. Wait for that render too.
    await act(async () => {await vi.waitFor(() => expect(host.querySelector('.life-site-rule-list')).not.toBeNull());});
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

test.each([
  {platform: 'Android', android: true},
  {platform: 'web', android: false},
])('$platform requires a phone-signed session Passkey over a saved Block', async ({android}) => {
  const sessionId = '20000000-0000-4000-8000-000000000003';
  const sessionRevision = 'c'.repeat(64);
  const defaultsRevision = 'd'.repeat(64);
  const issued = Math.floor(Date.now() / 1000);
  const statement = ['org.lemma.browser.rules/policy-edit/v1', 'b'.repeat(64), owner, 'fixture-phone', sessionRevision,
    defaultsRevision, 'site', origin, 'send', 'session', 'blocked', 'passkey', issued, issued + 300, ''].join('\n');
  const signature = 'MAYCAQECAQE=';
  const policyEdit = {statement, signatureBase64: signature};
  let saved = false;
  rpc.mockImplementation(async (name: string): Promise<RuleSnapshot> => {
    if (name !== 'life_site_rules_snapshot') throw new Error('Unexpected Life RPC');
    return {revision, defaultsRevision, sessionId, sessionRevision: saved ? 'e'.repeat(64) : sessionRevision,
      targets: [{kind: 'site', target: origin, label: 'New site', permanent: [{action: 'send', decision: 'blocked', unsigned: true}],
        session: saved ? [{action: 'send', decision: 'passkey', unsigned: false, policyEdit}] : []}]};
  });
  invoke.mockImplementation(async () => {
    saved = true;
    return {data: {applied: true}, error: null};
  });
  vi.stubGlobal('Capacitor', {isNativePlatform: () => android, getPlatform: () => android ? 'android' : 'web'});
  const supports = vi.spyOn(platformPort.life, 'supports').mockReturnValue(true);
  const rulesGet = vi.spyOn(platformPort.life, 'rulesGet').mockResolvedValue({ok: true, rules: [
    {target: 'new-site.invalid', actionClass: 'send', decision: 'blocked', source: 'site', signedHere: false},
  ]});
  const rulesSet = vi.spyOn(platformPort.life, 'rulesSet').mockImplementation(async ({changes: [edit]}) => ({
    ok: true, applied: 1, changes: [{...edit, policyEdit}],
  }));
  try {
    await withEditor(async (host, cache) => {
      const buttons = Array.from(host.querySelectorAll('button'));
      const sessionRules = buttons.find(button => button.textContent === 'Rules for this session')!;
      await act(async () => sessionRules.click());
      const [block, passkey] = host.querySelectorAll<HTMLInputElement>('input[name="send"]');
      expect(block.checked).toBe(true);
      expect(passkey.disabled).toBe(!android);
      if (!android) {
        await act(async () => passkey.click());
        expect(block.checked).toBe(true);
        expect(cache.getMutationCache().getAll()).toHaveLength(0);
        expect(rulesGet).not.toHaveBeenCalled();
        expect(rulesSet).not.toHaveBeenCalled();
        expect(invoke).not.toHaveBeenCalled();
        return;
      }
      await act(async () => {
        passkey.click();
        await vi.waitFor(() => expect(cache.getMutationCache().getAll()[0]?.state.status).toBe('success'));
      });
      expect(rulesGet).toHaveBeenCalledOnce();
      expect(rulesSet).toHaveBeenCalledExactlyOnceWith({changes: [
        {target: 'new-site.invalid', actionClass: 'send', scope: 'session', decision: 'passkey'},
      ]});
      expect(invoke).toHaveBeenCalledExactlyOnceWith('mcp/life/rules', {body: {expectedOwner: owner,
        change: {targetKind: 'site', target: origin, action: 'send', scope: 'session', decision: 'passkey',
          revision: sessionRevision, sessionId}, proof: {statement, signature},
      }});
      expect(passkey.checked).toBe(true);
      await act(async () => buttons.find(button => button.textContent === 'Saved rules')!.click());
      expect(block.checked).toBe(true);
    });
  } finally {
    invoke.mockReset();
    rulesSet.mockRestore();
    rulesGet.mockRestore();
    supports.mockRestore();
    vi.unstubAllGlobals();
  }
});
