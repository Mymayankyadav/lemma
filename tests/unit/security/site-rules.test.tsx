import {act, useSyncExternalStore} from 'react';
import {createRoot} from 'react-dom/client';
import {MemoryRouter} from 'react-router';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {expect, test, vi} from 'vitest';
import {authGeneration, onAccountChange, publishAuth} from '../../../src/data/authBoundary';
import {SiteRules} from '../../../src/features/security/rules/SiteRules';
import {loosens, type RuleChange, type RuleDecision, type RuleProof, type RuleSnapshot} from '../../../src/features/security/rules/model';
import * as nativeRules from '../../../src/features/security/rules/phone';
import {platformPort} from '../../../src/platform/port';

const {rpc, invoke} = vi.hoisted(() => ({rpc: vi.fn(), invoke: vi.fn()}));
vi.mock('../../../src/features/security/data', () => ({securityRpc: rpc}));
vi.mock('../../../src/data/live/client', () => ({liveClient: () => ({functions: {invoke}})}));

const owner = 'rules-owner';
const origin = 'https://new-site.invalid';
const revision = 'a'.repeat(64);
const actionRow = (host: HTMLElement, label: string) => Array.from(host.querySelectorAll('fieldset'))
  .find(row => row.querySelector('legend')?.textContent?.startsWith(label));
const readRow = (host: HTMLElement) => actionRow(host, 'Read a page');
const waitForRender = (check: () => void) => vi.waitFor(async () => {
  await act(async () => {});
  check();
});

function MountedEditor() {
  const generation = useSyncExternalStore(onAccountChange, authGeneration, authGeneration);
  return <SiteRules generation={generation} demo={false} back="/settings?section=security"/>;
}

async function withEditor(check: (host: HTMLElement, cache: QueryClient, reopen: () => Promise<void>) => Promise<void>) {
  const host = document.createElement('div');
  const root = createRoot(host);
  const cache = new QueryClient({defaultOptions: {queries: {retry: false}, mutations: {retry: false}}});
  const priorActEnvironment = Reflect.get(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
  Reflect.set(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
  try {
    document.body.append(host);
    publishAuth({id: owner});
    const generation = authGeneration();
    const open = async () => {
      await act(async () => root.render(<QueryClientProvider client={cache}><MemoryRouter>
        <MountedEditor/>
      </MemoryRouter></QueryClientProvider>));
      await waitForRender(() => {
        expect(cache.getQueryState(['life-site-rules', generation, false])?.status).toBe('success');
        expect(readRow(host)?.querySelectorAll('input')).toHaveLength(4);
      });
    };
    await open();
    await check(host, cache, async () => {
      await act(async () => root.render(null));
      await open();
    });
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
    await waitForRender(() => expect(readRow(host)?.querySelector('input:checked')).toBe(block));
    expect(readRow(host)?.textContent).toContain('Unsigned on this device');
    expect(invoke).not.toHaveBeenCalled();
  });
});

test('the iPad editor refreshes when entering session rules and stops offering expired choices', async () => {
  const sessionId = '99000000-0000-4000-8000-000000000001';
  const liveRevision = 'c'.repeat(64);
  const target: RuleSnapshot['targets'][number] = {kind: 'site', target: origin, label: 'New site', session: [],
    permanent: [{action: 'read', decision: 'allow', unsigned: false}]};
  const idle: RuleSnapshot = {revision, defaultsRevision: 'd'.repeat(64), sessionId: null, sessionRevision: null, targets: [target]};
  let snapshot = idle;
  let pendingSnapshot: Promise<RuleSnapshot> | undefined;
  rpc.mockImplementation(async (name: string) => {
    if (name === 'life_site_rules_snapshot') return pendingSnapshot ?? snapshot;
    if (name !== 'life_site_rule_tighten') throw new Error('Unexpected Life RPC');
    const nextRevision = 'e'.repeat(64);
    snapshot = {...snapshot, revision: nextRevision, sessionRevision: nextRevision,
      targets: [{...target, session: [{action: 'read', decision: 'blocked', unsigned: true}]}]};
    return {applied: true};
  });
  vi.stubGlobal('Capacitor', {isNativePlatform: () => true, getPlatform: () => 'ios'});
  try {
    await withEditor(async (host, cache) => {
      const buttons = Array.from(host.querySelectorAll('button'));
      const saved = buttons.find(button => button.textContent === 'Saved rules')!;
      const session = buttons.find(button => button.textContent === 'Rules for this session')!;
      expect(readRow(host)?.querySelectorAll('input')[3].checked).toBe(true);
      expect(rpc).toHaveBeenCalledOnce();

      snapshot = {...idle, revision: liveRevision, sessionId, sessionRevision: liveRevision,
        targets: [{...target, session: [{action: 'read', decision: 'ask-every-time', unsigned: false}]}]};
      await act(async () => {
        session.click();
        await vi.waitFor(() => expect(cache.isFetching()).toBe(0));
      });
      expect(rpc).toHaveBeenCalledTimes(2);
      await waitForRender(() => expect(readRow(host)?.querySelectorAll('input')[1]?.checked).toBe(true));
      const options = Array.from(readRow(host)!.querySelectorAll('input'));
      expect(options[1].checked).toBe(true);
      expect(options[2].disabled && options[3].disabled).toBe(true);
      await act(async () => {
        options[0].click();
        await vi.waitFor(() => expect(cache.getMutationCache().getAll()[0]?.state.status).toBe('success'));
      });
      expect(rpc).toHaveBeenCalledWith('life_site_rule_tighten', {p_change: {
        targetKind: 'site', target: origin, action: 'read', scope: 'session', decision: 'blocked', revision: liveRevision, sessionId,
      }});

      await act(async () => saved.click());
      let finishSnapshot!: (value: RuleSnapshot) => void;
      pendingSnapshot = new Promise(resolve => {finishSnapshot = resolve;});
      await act(async () => session.click());
      expect(readRow(host)?.disabled).toBe(true);
      expect(host.textContent).not.toContain('No browser session is active.');
      await act(async () => {
        snapshot = {...idle, revision: 'f'.repeat(64)};
        pendingSnapshot = undefined;
        finishSnapshot(snapshot);
        await vi.waitFor(() => expect(cache.isFetching()).toBe(0));
      });
      await waitForRender(() => expect(host.textContent).toContain('No browser session is active.'));
      expect(readRow(host)).toBeUndefined();
      expect(rpc.mock.calls.filter(([name]) => name === 'life_site_rule_tighten')).toHaveLength(1);
      expect(invoke).not.toHaveBeenCalled();
    });
  } finally {
    vi.unstubAllGlobals();
  }
});

test('the Android editor refuses an edit when the phone switches sessions and refreshes the empty session view', async () => {
  const sessionId = '99000000-0000-4000-8000-000000000001';
  let currentSession = sessionId;
  let active = true;
  const read = {action: 'read', decision: null, unsigned: false} as const;
  rpc.mockImplementation(async (name: string): Promise<RuleSnapshot> => {
    if (name !== 'life_site_rules_snapshot') throw new Error('Unexpected Life RPC');
    return {revision, defaultsRevision: 'd'.repeat(64), sessionId: active ? sessionId : null,
      sessionRevision: active ? revision : null, targets: [{kind: 'site', target: origin, label: 'New site',
        permanent: [read], session: active ? [read] : []}]};
  });
  vi.stubGlobal('Capacitor', {isNativePlatform: () => true, getPlatform: () => 'android'});
  const supports = vi.spyOn(platformPort.life, 'supports').mockReturnValue(true);
  const browserSessions = vi.spyOn(platformPort.life, 'browserSessions').mockImplementation(async () => ({ok: true, sessions: [
    {id: currentSession, kind: 'watch', state: 'active', task: 'Fixture browsing', endsAt: new Date(Date.now() + 60_000).toISOString()},
  ]}));
  const rulesGet = vi.spyOn(platformPort.life, 'rulesGet').mockResolvedValue({ok: true, rules: [
    {target: 'new-site.invalid', actionClass: 'read', decision: 'allow', source: 'session', signedHere: false},
  ]});
  const rulesSet = vi.spyOn(platformPort.life, 'rulesSet').mockImplementation(async ({changes}) => {
    currentSession = '99000000-0000-4000-8000-000000000002';
    active = false;
    return {ok: true, applied: 1, changes};
  });
  try {
    await withEditor(async host => {
      const session = Array.from(host.querySelectorAll('button')).find(button => button.textContent === 'Rules for this session')!;
      await act(async () => session.click());
      await waitForRender(() => expect(readRow(host)?.disabled).toBe(false));
      await act(async () => readRow(host)!.querySelectorAll('input')[1].click());
      await waitForRender(() => {
        expect(host.querySelector('[role="alert"]')?.textContent).toBe(nativeRules.phoneSessionUnavailable);
        expect(host.textContent).toContain('No browser session is active.');
      });
      expect(host.textContent).not.toContain('On this phone');
      expect(browserSessions).toHaveBeenCalledTimes(2);
      expect(invoke).not.toHaveBeenCalled();
      expect(rpc.mock.calls.every(([name]) => name === 'life_site_rules_snapshot')).toBe(true);
    });
  } finally {
    rulesSet.mockRestore();
    rulesGet.mockRestore();
    browserSessions.mockRestore();
    supports.mockRestore();
    vi.unstubAllGlobals();
  }
});

test('the reopened Android editor can confirm an existing phone choice without committing it again', async () => {
  let nativeDecision: RuleDecision = 'ask-every-time';
  const commit = vi.fn((decision: RuleDecision) => {nativeDecision = decision;});
  rpc.mockImplementation(async (name: string): Promise<RuleSnapshot> => {
    if (name !== 'life_site_rules_snapshot') throw new Error('Unexpected Life RPC');
    return {revision, defaultsRevision: 'd'.repeat(64), sessionId: null, sessionRevision: null,
      targets: [{kind: 'site', target: origin, label: 'New site', session: [],
        permanent: [{action: 'read', decision: null, unsigned: false}]}]};
  });
  vi.stubGlobal('Capacitor', {isNativePlatform: () => true, getPlatform: () => 'android'});
  const supports = vi.spyOn(platformPort.life, 'supports').mockReturnValue(true);
  const rulesGet = vi.spyOn(platformPort.life, 'rulesGet').mockImplementation(async () => ({ok: true, rules: [
    {target: 'new-site.invalid', actionClass: 'read', decision: nativeDecision, source: 'site', signedHere: false},
  ]}));
  const rulesSet = vi.spyOn(platformPort.life, 'rulesSet').mockImplementation(async ({changes: [edit]}) => {
    if (edit.decision === nativeDecision) return {ok: true, applied: 0, changes: []};
    commit(edit.decision);
    return {ok: true, applied: 1, changes: [edit]};
  });
  try {
    await withEditor(async (host, cache, reopen) => {
      const generation = authGeneration();
      for (const index of [0, 1]) {
        if (index > 0) await reopen();
        expect(authGeneration()).toBe(generation);
        expect(readRow(host)?.textContent).toContain('Phone default');
        const ask = readRow(host)!.querySelectorAll('input')[1];
        expect(ask.checked).toBe(false);
        expect(ask.disabled).toBe(false);
        await act(async () => {
          ask.click();
          await vi.waitFor(() => expect(cache.getMutationCache().getAll()[index]?.state.status).toBe('success'));
        });
        await waitForRender(() => expect(readRow(host)?.querySelector('input:checked')).toBe(ask));
        expect(readRow(host)?.textContent).toContain('On this phone');
      }
      const request = {changes: [
        {target: 'new-site.invalid', actionClass: 'read', decision: 'ask-every-time', scope: 'all'},
      ]};
      expect(rulesSet.mock.calls).toEqual([[request], [request]]);
      expect(commit).not.toHaveBeenCalled();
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

test('the Android editor keeps separate phone-only choices within the matching rule context', async () => {
  let sessionId = '99000000-0000-4000-8000-000000000001';
  let sessionRevision = 'e'.repeat(64);
  let coreRead: RuleDecision | null = null;
  const siteLabel = () => `New site (${sessionId.at(-1)}, ${sessionRevision[0]}, ${coreRead ?? 'default'})`;
  const nativeDecisions: Record<'read' | 'download', RuleDecision> = {read: 'session-only', download: 'allow'};
  rpc.mockImplementation(async (name: string): Promise<RuleSnapshot> => {
    if (name !== 'life_site_rules_snapshot') throw new Error('Unexpected Life RPC');
    const read = {action: 'read', decision: null, unsigned: false} as const;
    const download = {action: 'download', decision: null, unsigned: false} as const;
    return {revision, defaultsRevision: 'd'.repeat(64), sessionId, sessionRevision,
      targets: [{kind: 'site', target: origin, label: siteLabel(),
        session: [{...read, decision: coreRead}, download], permanent: [read, download]}]};
  });
  vi.stubGlobal('Capacitor', {isNativePlatform: () => true, getPlatform: () => 'android'});
  const supports = vi.spyOn(platformPort.life, 'supports').mockReturnValue(true);
  const browserSessions = vi.spyOn(platformPort.life, 'browserSessions').mockImplementation(async () => ({ok: true, sessions: [
    {id: sessionId, kind: 'watch', state: 'active', task: 'Fixture browsing', endsAt: new Date(Date.now() + 60_000).toISOString()},
  ]}));
  const rulesGet = vi.spyOn(platformPort.life, 'rulesGet').mockImplementation(async () => ({ok: true, rules: [
    {target: 'new-site.invalid', actionClass: 'read', decision: nativeDecisions.read, source: 'session', signedHere: true},
    {target: 'new-site.invalid', actionClass: 'read', decision: 'blocked', source: 'site', signedHere: false},
    {target: 'new-site.invalid', actionClass: 'download', decision: nativeDecisions.download, source: 'session', signedHere: true},
  ]}));
  const rulesSet = vi.spyOn(platformPort.life, 'rulesSet').mockImplementation(async ({changes: [edit]}) => {
    const action = edit.actionClass;
    if (edit.scope !== 'session' || (action !== 'read' && action !== 'download') ||
        edit.decision === nativeDecisions[action] || loosens(nativeDecisions[action], edit.decision)) {
      return {ok: false, error: 'unexpected edit'};
    }
    nativeDecisions[action] = edit.decision;
    return {ok: true, applied: 1, changes: [edit]};
  });
  try {
    await withEditor(async (host, cache) => {
      const refresh = async () => {
        await act(async () => cache.invalidateQueries({queryKey: ['life-site-rules', authGeneration(), false]}));
        await waitForRender(() => expect(host.querySelector('select option:checked')?.textContent).toBe(siteLabel()));
      };
      const downloadRow = () => actionRow(host, 'Download')!;
      const buttons = Array.from(host.querySelectorAll('button'));
      const saved = buttons.find(button => button.textContent === 'Saved rules')!;
      const session = buttons.find(button => button.textContent === 'Rules for this session')!;
      await act(async () => session.click());
      await waitForRender(() => expect(readRow(host)?.disabled).toBe(false));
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
      expect(nativeDecisions.read).toBe('ask-every-time');
      await waitForRender(() => expect(readRow(host)?.querySelector('input:checked')).toBe(ask));
      expect(readRow(host)?.textContent).toContain('On this phone');

      const sessionDownload = downloadRow().querySelectorAll('input')[2];
      await act(async () => {
        sessionDownload.click();
        await vi.waitFor(() => expect(cache.getMutationCache().getAll()[1]?.state.status).toBe('success'));
      });
      expect(rulesSet).toHaveBeenNthCalledWith(2, {changes: [
        {target: 'new-site.invalid', actionClass: 'download', decision: 'session-only', scope: 'session'},
      ]});
      expect(nativeDecisions.download).toBe('session-only');
      expect(readRow(host)?.querySelector('input:checked')).toBe(ask);
      expect(readRow(host)?.textContent).toContain('On this phone');
      await waitForRender(() => expect(downloadRow().querySelector('input:checked')).toBe(sessionDownload));
      expect(downloadRow().textContent).toContain('On this phone');

      await act(async () => saved.click());
      expect(readRow(host)?.querySelector('input:checked')).toBeNull();
      expect(readRow(host)?.textContent).toContain('Phone default');
      expect(downloadRow().querySelector('input:checked')).toBeNull();
      await act(async () => session.click());
      expect(readRow(host)?.querySelector('input:checked')).toBe(ask);
      expect(downloadRow().querySelector('input:checked')).toBe(sessionDownload);

      coreRead = 'blocked';
      await refresh();
      await waitForRender(() => expect(readRow(host)?.querySelector('input:checked')).toBe(readRow(host)?.querySelector('input')));
      expect(readRow(host)?.textContent).not.toContain('On this phone');
      expect(downloadRow().querySelector('input:checked')).toBe(sessionDownload);
      coreRead = null;
      await refresh();
      await waitForRender(() => expect(readRow(host)?.querySelector('input:checked')).toBeNull());

      const originalRevision = sessionRevision;
      sessionRevision = 'f'.repeat(64);
      await refresh();
      await waitForRender(() => expect(downloadRow().querySelector('input:checked')).toBeNull());
      sessionRevision = originalRevision;
      await refresh();
      expect(downloadRow().querySelector('input:checked')).toBeNull();

      const askDownload = downloadRow().querySelectorAll('input')[1];
      await act(async () => {
        askDownload.click();
        await vi.waitFor(() => expect(cache.getMutationCache().getAll()[2]?.state.status).toBe('success'));
      });
      await waitForRender(() => expect(downloadRow().querySelector('input:checked')).toBe(askDownload));

      sessionId = '99000000-0000-4000-8000-000000000002';
      await refresh();
      await waitForRender(() => expect(downloadRow().querySelector('input:checked')).toBeNull());
      expect(readRow(host)?.querySelector('input:checked')).toBeNull();
      expect(downloadRow().querySelector('input:checked')).toBeNull();
      expect(downloadRow().textContent).toContain('Phone default');

      nativeDecisions.read = 'allow';
      const newSessionRead = readRow(host)!.querySelectorAll('input')[2];
      await act(async () => {
        newSessionRead.click();
        await vi.waitFor(() => expect(cache.getMutationCache().getAll()[3]?.state.status).toBe('success'));
      });
      await waitForRender(() => expect(readRow(host)?.querySelector('input:checked')).toBe(newSessionRead));
      await act(async () => publishAuth({id: 'other-rules-owner'}));
      await act(async () => {await vi.waitFor(() => expect(cache.getQueryState(['life-site-rules', authGeneration(), false])?.status).toBe('success'));});
      await waitForRender(() => expect(readRow(host)?.querySelector('input:checked')).toBeNull());
      expect(readRow(host)?.textContent).toContain('Phone default');
      expect(rpc.mock.calls.every(([name]) => name === 'life_site_rules_snapshot')).toBe(true);
      expect(invoke).not.toHaveBeenCalled();
    });
  } finally {
    rulesSet.mockRestore();
    rulesGet.mockRestore();
    browserSessions.mockRestore();
    supports.mockRestore();
    vi.unstubAllGlobals();
  }
});

test('a newer policy observed before the A9 signing second cancels the native edit', async () => {
  vi.useFakeTimers({now: new Date('2026-12-09T12:00:00.100Z')});
  let snapshot: RuleSnapshot = {revision, defaultsRevision: 'd'.repeat(64), sessionId: null, sessionRevision: null,
    signingWindow: {notBefore: Math.floor(Date.now() / 1000) + 1, serverTimeMs: Date.now()},
    targets: [{kind: 'site', target: origin, label: 'New site', session: [],
      permanent: [{action: 'read', decision: 'blocked', unsigned: true}]}]};
  rpc.mockImplementation(async () => snapshot);
  const authorize = vi.fn(async () => null);
  const phone = vi.spyOn(nativeRules, 'phoneRules').mockReturnValue({available: () => true, authorize});
  try {
    await withEditor(async (host, cache) => {
      await act(async () => readRow(host)!.querySelectorAll('input')[3].click());
      expect(cache.isMutating()).toBe(1);
      snapshot = {...snapshot, revision: 'e'.repeat(64)};
      await act(async () => {
        cache.setQueryData(['life-site-rules', authGeneration(), false], snapshot);
        await vi.advanceTimersByTimeAsync(1000);
      });
      await waitForRender(() => expect(host.querySelector('[role="alert"]')?.textContent).toContain('Could not save'));
      expect(authorize).not.toHaveBeenCalled();
      expect(invoke).not.toHaveBeenCalled();
    });
  } finally {
    phone.mockRestore();
    vi.useRealTimers();
  }
});

test('the Android editor confirms a stored site Allow after losing the response and keeps the stricter group choice', async () => {
  const issued = Math.floor(Date.now() / 1000);
  const defaultsRevision = 'd'.repeat(64);
  const statement = ['org.lemma.browser.rules/policy-edit/v1', 'b'.repeat(64), owner, 'fixture-phone', revision,
    defaultsRevision, 'site', origin, 'read', 'permanent', 'session-only', 'allow', issued, issued + 300, ''].join('\n');
  const signature = 'MAYCAQECAQE=';
  let stored: {change: RuleChange; proof: RuleProof} | undefined;
  rpc.mockImplementation(async (name: string, args: {p_change: RuleChange; p_proof: RuleProof}): Promise<RuleSnapshot | boolean> => {
    if (name === 'life_site_rule_accepted') {
      return !!stored && JSON.stringify(args.p_change) === JSON.stringify(stored.change) &&
        args.p_proof.statement === stored.proof.statement && args.p_proof.signature === stored.proof.signature;
    }
    if (name !== 'life_site_rules_snapshot') throw new Error('Unexpected Life RPC');
    return {revision: stored ? 'c'.repeat(64) : revision, defaultsRevision, sessionId: null, sessionRevision: null,
      targets: [{kind: 'site', target: origin, label: 'New site', inheritedGroup: 'Shops', session: [],
        permanent: [{action: 'read', decision: 'ask-every-time', scopedDecision: stored ? 'allow' : 'session-only', unsigned: true}]}]};
  });
  invoke.mockImplementationOnce(async (_route, {body}) => {
    stored = {change: body.change, proof: body.proof};
    throw new Error('Success reply was lost');
  });
  vi.stubGlobal('Capacitor', {isNativePlatform: () => true, getPlatform: () => 'android'});
  const supports = vi.spyOn(platformPort.life, 'supports').mockReturnValue(true);
  const rulesGet = vi.spyOn(platformPort.life, 'rulesGet').mockResolvedValue({ok: true, rules: [
    {target: 'new-site.invalid', actionClass: 'read', decision: 'session-only', source: 'site', signedHere: true},
  ]});
  const rulesSet = vi.spyOn(platformPort.life, 'rulesSet').mockImplementation(async ({changes: [edit]}) => ({
    ok: true, applied: 1, changes: [{...edit, policyEdit: {statement, signatureBase64: signature}}],
  }));
  const suppliedPrior = vi.fn();
  const phoneFactory = nativeRules.phoneRules;
  const phoneSpy = vi.spyOn(nativeRules, 'phoneRules').mockImplementation((port, android) => {
    const phone = phoneFactory(port, android);
    return {...phone, authorize(candidate, prior) {
      suppliedPrior(prior);
      return phone.authorize(candidate, prior);
    }};
  });
  try {
    await withEditor(async (host, cache) => {
      const options = readRow(host)!.querySelectorAll('input');
      expect(options[1].checked).toBe(true);
      await act(async () => {
        options[3].click();
        await vi.waitFor(() => expect(cache.getMutationCache().getAll()[0]?.state.status).toBe('success'));
      });
      expect(rulesSet).toHaveBeenCalledExactlyOnceWith({changes: [
        {target: 'new-site.invalid', actionClass: 'read', decision: 'allow', scope: 'all'},
      ]});
      expect(suppliedPrior).toHaveBeenCalledExactlyOnceWith('session-only');
      expect(invoke).toHaveBeenCalledOnce();
      expect(rpc.mock.calls.filter(([name]) => name === 'life_site_rule_accepted')).toEqual([[
        'life_site_rule_accepted', {p_change: stored?.change, p_proof: {statement, signature}},
      ]]);
      await waitForRender(() => expect(readRow(host)?.querySelector('input:checked')).toBe(options[1]));
      expect(host.querySelector('[role="alert"]')).toBeNull();
    });
  } finally {
    phoneSpy.mockRestore();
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
  rpc.mockImplementation(async (name: string): Promise<RuleSnapshot | boolean> => {
    if (name === 'life_site_rule_accepted') return false;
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
      const findRetry = () => Array.from(host.querySelectorAll('button')).find(button => button.textContent === 'Retry save');
      await waitForRender(() => expect(findRetry()).toBeDefined());
      const retry = findRetry();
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
      await waitForRender(() => expect(readRow(host)?.querySelector('input:checked')).toBe(allowSession));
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
])('$platform requires a phone-signed edit to relax a session Block to Passkey', async ({android}) => {
  const sessionId = '20000000-0000-4000-8000-000000000003';
  const sessionRevision = 'c'.repeat(64);
  const defaultsRevision = 'd'.repeat(64);
  const issued = Math.floor(Date.now() / 1000);
  const statement = ['org.lemma.browser.rules/policy-edit/v1', 'b'.repeat(64), owner, 'fixture-phone', '1'.repeat(64),
    defaultsRevision, 'site', origin, 'send', 'session', 'blocked', 'passkey', issued, issued + 300, ''].join('\n');
  const signature = 'MAYCAQECAQE=';
  const policyEdit = {statement, signatureBase64: signature};
  let saved = false;
  rpc.mockImplementation(async (name: string): Promise<RuleSnapshot> => {
    if (name !== 'life_site_rules_snapshot') throw new Error('Unexpected Life RPC');
    const editRevision = saved ? 'e'.repeat(64) : sessionRevision;
    return {revision: editRevision, defaultsRevision, sessionId, sessionRevision: editRevision,
      browserSafety: {smsCodes: true, passwordFill: true},
      targets: [{kind: 'site', target: origin, label: 'New site', permanent: [{action: 'send', decision: 'passkey', unsigned: false}],
        session: saved ? [{action: 'send', decision: 'passkey', scopedDecision: 'passkey', unsigned: false, policyEdit}]
          : [{action: 'send', decision: 'blocked', scopedDecision: 'blocked', unsigned: true}]}]};
  });
  invoke.mockImplementation(async () => {
    saved = true;
    return {data: {applied: true}, error: null};
  });
  vi.stubGlobal('Capacitor', {isNativePlatform: () => android, getPlatform: () => android ? 'android' : 'web'});
  const supports = vi.spyOn(platformPort.life, 'supports').mockReturnValue(true);
  const browserSessions = vi.spyOn(platformPort.life, 'browserSessions').mockResolvedValue({ok: true, sessions: [
    {id: sessionId, kind: 'drive', state: 'active', task: 'Fixture browsing', endsAt: new Date(Date.now() + 60_000).toISOString()},
  ]});
  const rulesGet = vi.spyOn(platformPort.life, 'rulesGet').mockResolvedValue({ok: true, rules: [
    {target: 'new-site.invalid', actionClass: 'send', decision: 'blocked', source: 'session', signedHere: false},
  ]});
  const rulesSet = vi.spyOn(platformPort.life, 'rulesSet').mockImplementation(async ({changes: [edit]}) => ({
    ok: true, applied: 1, changes: [{...edit, policyEdit}],
  }));
  try {
    await withEditor(async (host, cache) => {
      const buttons = Array.from(host.querySelectorAll('button'));
      const sessionRules = buttons.find(button => button.textContent === 'Rules for this session')!;
      expect(actionRow(host, 'Send messages')?.querySelectorAll('input')[1].checked).toBe(true);
      await act(async () => sessionRules.click());
      await waitForRender(() => expect(actionRow(host, 'Send messages')?.disabled).toBe(false));
      const [block, passkey] = host.querySelectorAll<HTMLInputElement>('input[name="send"]');
      expect(block.checked).toBe(true);
      expect(passkey.disabled).toBe(!android);
      if (!android) {
        await act(async () => passkey.click());
        expect(block.checked).toBe(true);
        expect(cache.getMutationCache().getAll()).toHaveLength(0);
        expect(browserSessions).not.toHaveBeenCalled();
        expect(rulesGet).not.toHaveBeenCalled();
        expect(rulesSet).not.toHaveBeenCalled();
        expect(invoke).not.toHaveBeenCalled();
        return;
      }
      await act(async () => {
        passkey.click();
        await vi.waitFor(() => expect(cache.getMutationCache().getAll()[0]?.state.status).toBe('success'));
      });
      expect(browserSessions).toHaveBeenCalledTimes(2);
      expect(rulesGet).toHaveBeenCalledOnce();
      expect(rulesSet).toHaveBeenCalledExactlyOnceWith({changes: [
        {target: 'new-site.invalid', actionClass: 'send', scope: 'session', decision: 'passkey'},
      ]});
      expect(invoke).toHaveBeenCalledExactlyOnceWith('mcp/life/rules', {body: {expectedOwner: owner,
        change: {targetKind: 'site', target: origin, action: 'send', scope: 'session', decision: 'passkey',
          revision: sessionRevision, sessionId}, proof: {statement, signature},
      }});
      await waitForRender(() => expect(passkey.checked).toBe(true));
      await act(async () => buttons.find(button => button.textContent === 'Saved rules')!.click());
      expect(passkey.checked).toBe(true);
    });
  } finally {
    invoke.mockReset();
    rulesSet.mockRestore();
    rulesGet.mockRestore();
    browserSessions.mockRestore();
    supports.mockRestore();
    vi.unstubAllGlobals();
  }
});
