import {createHash} from 'node:crypto';
import {expect, type Page} from '@playwright/test';
import {setBetaTesting} from './beta';
import {liveTutorFixtureResponse, prepareLiveTutor} from './live-tutor';
import type {IntegrationState} from '../../../src/data/life/integrations';

export const OS_L56_FLAGS = 'v7Shell,v6Shell,v8Look,v7Paper,life,lifeCapture,money,moneyChat,-captureMenu';
export const OS_L56_NOW = new Date('2026-12-08T08:00:00Z');
export const OS_L56_CAPTURE_DEVICE = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

export async function prepareSettingsV8(page: Page, mode: 'day' | 'night', controlledClock = false) {
  await setBetaTesting(page, true);
  await page.route('https://fonts.googleapis.com/**', route => route.fulfill({body: ''}));
  await page.addInitScript(mode => {
    if (!localStorage.getItem('lemma.ui')) localStorage.setItem('lemma.ui', JSON.stringify({mode}));
  }, mode);
  if (controlledClock) await page.clock.install({time: OS_L56_NOW});
  else await page.clock.setFixedTime(OS_L56_NOW);
}

export async function openSettingsV8(page: Page, route: string, mode: 'day' | 'night' = 'day', live = false,
  {flags = OS_L56_FLAGS, controlledClock = false}: {flags?: string; controlledClock?: boolean} = {}) {
  await prepareSettingsV8(page, mode, controlledClock);
  await page.goto(`/lemma/?demo=${live ? '0' : '1'}&flags=${flags}#${route}`, {waitUntil: 'domcontentloaded'});
  await waitForSettingsV8(page);
  await page.waitForLoadState('networkidle');
  await page.evaluate(() => document.fonts.ready);
}

export async function pauseSettingsClock(page: Page) {
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1_000));
}

export async function waitForSettingsV8(page: Page) {
  await page.locator('html[data-v8=""] #main-content').waitFor();
  await page.getByRole('heading', {name: 'Loading screen…', exact: true}).waitFor({state: 'hidden'});
}

/** Network fixture for rendering real owner screens; it never sends a credential or write to a service. */
export async function settingsOwnerFixture(page: Page, options: {
  tutor?: boolean; archivedExamTutor?: boolean; money?: boolean; moneyLabel?: string; captureDevice?: boolean; connectionState?: 'active' | 'suspended';
  extraLifeGrants?: number;
  beforeLifeCheck?: () => Promise<void> | undefined;
  backgroundRevocation?: {beforeRead: (path: string) => Promise<void> | void; sessionIsActive?: () => boolean};
} = {}) {
  const {owner, payload, projectId, cpId, threadId} = await prepareLiveTutor(page, true,
    {id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', setupZone: 'UTC'});
  const turnId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const tutorGrantId = '99999999-9999-4999-8999-999999999999';
  const examGrantId = '99999999-9999-4999-8999-999999999998';
  const examTurnId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa9';
  const examThreadId = '66666666-6666-4666-8666-666666666665';
  const examProject = {id: '22222222-2222-4222-8222-222222222221', user_id: owner,
    slug: 'analysis', title: 'Analysis', status: 'archived'};
  const examSitting = {id: '33333333-3333-4333-8333-333333333332', title: 'Analysis mock exam'};
  const client = '77777777-7777-4777-8777-777777777777';
  const phone = '88888888-8888-4888-8888-888888888888';
  let state: 'active' | 'suspended' | 'revoked' = options.connectionState ?? 'active';
  let lifeStopped = false, tutorRevoked = false;
  let proposalGrantId = 'proposal-fixture';
  const workerExpiry = options.backgroundRevocation ? '2099-12-31T00:00:00Z' : undefined;
  const moneyGrant = {id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', label: options.moneyLabel ?? 'Money chat', version: 1,
    scopes: ['money.context.basic'], purposes: ['general'], expiresAt: workerExpiry ?? '2026-12-09T08:00:00Z', lastUsedAt: null, revokedAt: null as string | null};
  let integrationRows: IntegrationState[] = [
    {provider: 'gmail', status: 'ready', config: {}, syncedAt: '2026-12-08T07:30:00Z'},
    {provider: 'youtube', status: 'ready', config: {queries: ['linear algebra lectures']}, syncedAt: '2026-12-08T07:30:00Z'},
    {provider: 'arxiv', status: 'ready', config: {queries: ['cat:math.GN', 'cat:math.LO']}, syncedAt: '2026-12-08T07:30:00Z'},
    {provider: 'github', status: 'ready', config: {login: 'example-learner'}, syncedAt: '2026-12-08T07:30:00Z'},
  ];
  let sites = [{origin: 'https://catalogue.example.invalid', source: 'granted', level: 'read-only', duration: 'until-revoked',
    since: '2026-12-07T08:00:00Z', grant_id: 'site-fixture-grant', status: 'active'}];
  const actions: string[] = [], deletions: unknown[] = [];
  const snapshot = () => ({stopped: lifeStopped, sessions: [], connections: [{id: client, label: 'Claude', state,
    scopes: state === 'active' && !lifeStopped ? ['life.context.read', 'life.propose'] : [], lastUse: '2026-12-08T07:45:00Z'}],
    phones: [{id: phone, label: 'Your phone', createdAt: '2026-12-01T08:00:00Z', revokedAt: null, reachable: true}]});
  const grants = () => state === 'revoked' || lifeStopped ? [] : [
    {id: 'context-fixture', client_id: client, scope: 'life.context.read', expires_at: workerExpiry ?? '2026-12-09T07:00:00Z'},
    {id: proposalGrantId, client_id: client, scope: 'life.propose', expires_at: workerExpiry ?? '2026-12-08T08:45:00Z'},
    ...Array.from({length: options.extraLifeGrants ?? 0}, (_, i) => ({id: `11111111-1111-4111-8111-${String(i).padStart(12, '0')}`,
      client_id: client, scope: 'life.context.read', expires_at: '2026-12-09T07:00:00.123456+00:00'})),
  ];
  const countByTable: Record<string, number> = {cards: 12, notes: 8, projects: 1, sources: 2, sessions: 3,
    money_transactions: 4, money_entries: 4, life_items: 5, life_clients: 1, life_capture_tokens: options.captureDevice ? 1 : 0};
  const background = options.backgroundRevocation;
  const routes = background || options.beforeLifeCheck ? page.context() : page;
  function expectWorkerOwner(authorization: string | undefined) {
    const payload = authorization?.split('.')[1] ?? '';
    expect(JSON.parse(Buffer.from(payload, 'base64url').toString())).toMatchObject({sub: owner,
      session_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'});
  }
  async function revokeReviewedLife(body: {p_expected_owner: string; p_client: string; p_review: unknown}, authorization?: string) {
    expectWorkerOwner(authorization);
    expect([body.p_expected_owner, body.p_client]).toEqual([owner, client]);
    await options.beforeLifeCheck?.();
    const current = snapshot().connections[0];
    const digestInput = grants().map(g => {
      // The fixture expiry values are UTC. Match six PostgreSQL fractional digits.
      const expiry = g.expires_at.replace(/(Z|\+00:00)$/, '').split('.');
      return `${g.id} ${g.scope} ${expiry[0]}.${(expiry[1] ?? '').padEnd(6, '0')}Z`;
    }).sort().join('\n');
    const digest = createHash('sha256').update(digestInput).digest('hex');
    const review = [client, current.state, [...current.scopes].sort(), lifeStopped ? null : 1, digest];
    if (JSON.stringify(body.p_review) !== JSON.stringify(review)) return false;
    actions.push('revoke');
    state = 'revoked';
    return true;
  }
  if (background) {
    await page.context().route('**/auth/v1/user', route => {
      if (!route.request().serviceWorker()) return route.fallback();
      expectWorkerOwner(route.request().headers().authorization);
      if (background.sessionIsActive?.() === false) return route.fulfill({status: 401, json: {message: 'Session ended'}});
      return route.fulfill({json: {id: owner}});
    });
  }
  await routes.route('**/rest/v1/**', async route => {
    const request = route.request(), url = new URL(request.url()), path = url.pathname.split('/rest/v1/')[1];
    if (request.serviceWorker() && background) {
      expectWorkerOwner(request.headers().authorization);
      await background.beforeRead(path);
    }
    if (['tutor_grants', 'exam_tutor_grants', 'money_grants'].includes(path)) {
      return route.fulfill({status: 403, json: {message: 'permission denied for table'}});
    }
    if (request.method() === 'HEAD') return route.fulfill({status: 200, headers: {
      'content-range': `0-0/${countByTable[path] ?? 0}`, 'access-control-expose-headers': 'content-range',
    }, body: ''});
    if (path === 'life_capture_tokens') {
      expect(url.searchParams.get('select')).toBe('id,label,expires_at,revoked_at,last_used_at');
      expect(url.searchParams.get('user_id')).toBe(`eq.${owner}`);
      return route.fulfill({json: options.captureDevice ? [{id: OS_L56_CAPTURE_DEVICE, label: 'Travel phone',
        expires_at: '2027-01-07T08:00:00Z', revoked_at: null, last_used_at: '2026-12-08T07:30:00Z'}] : []});
    }
    if (path === 'rpc/lemma_export_page') {
      const {p_table} = request.postDataJSON();
      const rows: Record<string, unknown[]> = {
        tutor_grants: options.tutor ? [{id: tutorGrantId, user_id: owner, turn_id: turnId,
          expires_at: workerExpiry ?? '2026-12-08T08:30:00Z', revoked_at: tutorRevoked ? OS_L56_NOW.toISOString() : null}] : [],
        tutor_turns: options.tutor ? [{id: turnId, user_id: owner, thread_id: threadId, version: 1}] : [],
        tutor_threads: options.tutor ? [{id: threadId, user_id: owner, project_id: projectId, checkpoint_id: cpId}] : [],
        exam_tutor_grants: options.archivedExamTutor ? [{id: examGrantId, user_id: owner, turn_id: examTurnId,
          expires_at: '2026-12-08T08:30:00Z', revoked_at: null}] : [],
        exam_tutor_turns: options.archivedExamTutor ? [{id: examTurnId, user_id: owner, thread_id: examThreadId, version: 1}] : [],
        exam_tutor_threads: options.archivedExamTutor ? [{id: examThreadId, user_id: owner, project_id: examProject.id, sitting_id: examSitting.id}] : [],
        projects: options.archivedExamTutor ? [examProject] : [],
      };
      expect(p_table in rows).toBe(true);
      return route.fulfill({json: {rows: rows[p_table], nextCursor: null}});
    }
    if (options.archivedExamTutor && path === 'projects' && url.searchParams.get('id') === `eq.${examProject.id}`) {
      return route.fulfill({json: []});
    }
    if (options.archivedExamTutor && path === 'exam_sittings' && url.searchParams.get('id') === `eq.${examSitting.id}`) {
      return route.fulfill({json: examSitting});
    }
    if (path === 'rpc/exam_tutor_owner_command') {
      actions.push('exam-tutor-revoke');
      return route.fulfill({status: 403, json: {message: 'Exam tutor unavailable on an archived path.'}});
    }
    if (path === 'rpc/tutor_owner_command') {
      const body = request.postDataJSON(), command = body.p_command;
      expect(options.tutor).toBe(true);
      expect(body.p_owner).toBe(owner); expect(body.p_slug).toBe('logic'); expect(body.p_checkpoint).toBe(cpId);
      expect(command).toMatchObject({operation: 'revoke', turnId, expectedVersion: 1, grantId: tutorGrantId});
      actions.push('tutor-revoke'); tutorRevoked = true;
      return route.fulfill({json: {status: 'revoke', operationId: command.operationId}});
    }
    if (path === 'rpc/money_snapshot') return route.fulfill({json: {connections: options.money ? [moneyGrant] : []}});
    if (path === 'rpc/money_command') {
      const {p} = request.postDataJSON();
      expect(options.money).toBe(true);
      expect(p).toMatchObject({resource: 'money_grants', patch: {}});
      if (p.operation === 'revoke') {
        expect(p).toMatchObject({target: {id: moneyGrant.id}, expectedVersion: moneyGrant.version});
      } else {
        expect(p.operation).toBe('revoke_all');
      }
      const payload = request.headers().authorization?.split('.')[1] ?? '';
      expect(JSON.parse(Buffer.from(payload, 'base64url').toString()).sub).toBe(owner);
      actions.push(p.operation === 'revoke' ? 'money-revoke' : 'money-revoke-all');
      moneyGrant.revokedAt = OS_L56_NOW.toISOString();
      moneyGrant.version++;
      return route.fulfill({json: {status: 'applied', operationId: p.operationId, actionNo: 1, conflict: null,
        changed: [{resource: 'money_grants', id: moneyGrant.id, version: moneyGrant.version}]}});
    }
    if (path === 'settings' && url.searchParams.get('select') === 'ui,version') {
      return route.fulfill({json: {ui: {}, version: 1}});
    }
    if (path === 'rpc/life_security_overview') return route.fulfill({json: snapshot()});
    if (path === 'life_policy') return route.fulfill({json: {enabled: !lifeStopped, generation: lifeStopped ? 2 : 1}});
    if (path === 'life_grants') {
      if (url.searchParams.has('client_id')) await options.beforeLifeCheck?.();
      const offset = Number(url.searchParams.get('offset') ?? 0);
      const limit = Math.min(1000, Number(url.searchParams.get('limit') ?? 1000));
      return route.fulfill({json: grants().slice(offset, offset + limit)});
    }
    if (path === 'rpc/life_security_revoke_reviewed') {
      return route.fulfill({json: await revokeReviewedLife(request.postDataJSON(), request.headers().authorization)});
    }
    if (path === 'rpc/life_security_stop') {
      expect(request.postDataJSON().p_expected_owner).toBe(owner);
      actions.push('life-stop'); lifeStopped = true;
      return route.fulfill({json: {generation: 2, stopped_at: OS_L56_NOW.toISOString()}});
    }
    if (path === 'rpc/life_security_connection') {
      const body = request.postDataJSON();
      expect(body.p_expected_owner).toBe(owner); expect(body.p_client).toBe(client);
      actions.push(body.p_action);
      state = body.p_action === 'suspend' ? 'suspended' : body.p_action === 'resume' ? 'active' : 'revoked';
      return route.fulfill({json: true});
    }
    if (path === 'rpc/life_site_access_list') return route.fulfill({json: {sites}});
    if (path === 'rpc/life_site_access_revoke') {
      expect(request.postDataJSON()).toMatchObject({p_expected_owner: owner, p_from: 'web',
        p_target: {kind: 'grant', grant_id: 'site-fixture-grant'}});
      actions.push('site-revoke'); sites = [];
      return route.fulfill({json: {operation_id: 'fixture-site-operation', status: 'revoked'}});
    }
    if (path === 'rpc/life_security_audit') return route.fulfill({json: [{id: 'audit-fixture', at: '2026-12-08T07:45:00Z',
      client, tool: 'life_context', operation: null, outcome: 'served', session: null}]});
    if (path === 'rpc/life_site_rules_snapshot') return route.fulfill({json: {
      revision: 'a'.repeat(64), defaultsRevision: 'b'.repeat(64), sessionId: null, sessionRevision: null,
      targets: [], browserSafety: {smsCodes: false, passwordFill: false},
    }});
    if (path === 'rpc/life_sync_status') return route.fulfill({json: integrationRows});
    if (path === 'settings' && url.searchParams.get('select') === 'capacity') return route.fulfill({json: {capacity: {weekday_minutes: [0, 60, 60, 60, 60, 60, 0]}}});
    return route.fulfill({json: liveTutorFixtureResponse(payload, path, request.headers().accept)});
  });
  await page.route('**/functions/v1/account-delete', route => {
    deletions.push(route.request().postDataJSON());
    return route.fulfill({json: {deleted: true}});
  });
  await page.route('**/functions/v1/life-sync', route => {
    const {action, provider, config} = route.request().postDataJSON();
    expect(['connect', 'disconnect', 'confirm']).toContain(action);
    expect(['gmail', 'youtube', 'arxiv', 'github']).toContain(provider);
    actions.push(`integration:${provider}:${action}`);
    if (action !== 'confirm') integrationRows = [
      ...integrationRows.filter(row => row.provider !== provider),
      {provider, config: config ?? {}, status: action === 'connect' ? 'ready' : 'disconnected', syncedAt: null},
    ];
    return route.fulfill({json: {}});
  });
  await page.addInitScript(owner => {
    localStorage.setItem(`lemma.money.amount-passkey.v1.${owner}`, JSON.stringify({kind: 'passkey', id: 'fixture', key: 'fixture', alg: -7}));
  }, owner);
  return {owner, actions, deletions, revokeReviewedLife, state: () => state, stopped: () => lifeStopped,
    replaceLifeProposalGrant: () => {proposalGrantId = 'replacement-proposal-fixture';},
    tutorActive: () => !!options.tutor && !tutorRevoked, moneyActive: () => !!options.money && !moneyGrant.revokedAt};
}

export async function oauthCaptureFixture(page: Page, mode: 'day' | 'night', unavailable = false) {
  const {owner} = await prepareLiveTutor(page);
  await prepareSettingsV8(page, mode);
  const authorizationId = 'settings_consent_fixture_123456789';
  await page.route('**/auth/v1/oauth/authorizations/**', route => route.fulfill({json: {
    authorization_id: authorizationId,
    client: {id: '77777777-7777-4777-8777-777777777777', name: 'Claude'},
    user: {id: owner, email: 'learner@study.invalid'},
    redirect_uri: 'https://client.study.invalid/oauth/callback', scope: 'email profile',
  }}));
  await page.goto(`/lemma/oauth/consent/?flags=${OS_L56_FLAGS}${unavailable ? '' : `&authorization_id=${authorizationId}`}`);
  await expect(page.locator('.oauth-card')).toBeVisible();
  await expect(page.getByRole('heading', {name: unavailable ? 'Connect to Lemma' : 'Connect Claude to Lemma'})).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
}
