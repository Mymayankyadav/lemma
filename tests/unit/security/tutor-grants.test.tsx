import {readFileSync} from 'node:fs';
import {act, type ReactNode} from 'react';
import {createRoot} from 'react-dom/client';
import {MemoryRouter} from 'react-router';
import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
import {afterEach, beforeEach, expect, test, vi} from 'vitest';
import {authGeneration, publishAuth} from '../../../src/data/authBoundary';
import {SecurityCentre} from '../../../src/features/security/SecurityCentre';
import {readTutorGrantCounts} from '../../../src/features/security/tutorGrants';
import {TutorConnector} from '../../../src/features/settings/v8/TutorConnector';
import {SnackbarProvider} from '../../../src/ui/v8/Snackbar';

const {rpc, from, settings, lifeEnabled} = vi.hoisted(() => ({rpc: vi.fn(), from: vi.fn(), settings: vi.fn(), lifeEnabled: vi.fn()}));
vi.mock('../../../src/data/live/client', () => ({liveClient: () => ({rpc, from})}));
vi.mock('../../../src/data/mode', () => ({getMode: () => 'live'}));
vi.mock('../../../src/data/hooks', () => ({useSettings: settings, useRotateConnectorSecret: () => ({isPending: false})}));
vi.mock('../../../src/flags', () => ({isFlagOn: (name: string) => name === 'v8Look' || (name === 'life' && lifeEnabled())}));
vi.mock('../../../src/features/settings/v7/LifeIntegrations', () => ({LifeIntegrationGrants: () => null}));

type Row = Record<string, string | number | null>;
const id = (value: number) => `00000000-0000-4000-8000-${value.toString(16).padStart(12, '0')}`;
const owner = id(700);
const path = id(500);
const checkpoint = id(501);
const exam = id(502);
const scopeLabels = ['Can read', 'Can propose', 'Cannot', 'Expires', 'Revoke'];
let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
let queries: QueryClient;
let tables: Record<string, Row[]>;
let expiry: string;
let versionConflict: boolean;
let stopped: boolean;
let unavailableExport: string | null;

function result(data: unknown, error: unknown = null) {
  const value = Promise.resolve({data, error});
  return Object.assign(value, {abortSignal: () => value});
}

function grant(grantId: number, turnId: number, expiresAt = expiry, revokedAt: string | null = null): Row {
  return {id: id(grantId), user_id: owner, turn_id: id(turnId), expires_at: expiresAt, revoked_at: revokedAt};
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  publishAuth({id: owner});
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
  queries = new QueryClient({defaultOptions: {queries: {retry: false}, mutations: {retry: false}}});
  expiry = new Date(Date.now() + 60 * 60_000).toISOString();
  versionConflict = false;
  stopped = false;
  unavailableExport = null;
  lifeEnabled.mockReturnValue(false);
  tables = {
    tutor_grants: [grant(10, 100)], exam_tutor_grants: [grant(20, 200)],
    tutor_turns: [{id: id(99), user_id: owner, thread_id: id(199), version: 1},
      {id: id(100), user_id: owner, thread_id: id(101), version: 3, snapshot: 'Unshared question content'}],
    tutor_threads: [{id: id(101), user_id: owner, project_id: path, checkpoint_id: checkpoint}],
    exam_tutor_turns: [{id: id(200), user_id: owner, thread_id: id(201), version: 8}],
    exam_tutor_threads: [{id: id(201), user_id: owner, project_id: path, sitting_id: exam}],
    projects: [{id: path, user_id: owner, slug: 'algebra', title: 'Algebra'}],
    checkpoints: [{id: checkpoint, user_id: owner, title: 'Rings'}],
    exam_sittings: [{id: exam, user_id: owner, title: 'Practice exam'}],
  };
  settings.mockReturnValue({data: {connectorUrl: 'https://example.invalid/functions/v1/mcp/fixture-private-address'}});
  rpc.mockImplementation((name: string, args: Record<string, any>) => {
    if (name === 'lemma_export_page') {
      if (args.p_table === unavailableExport) return result(null, {code: '42501'});
      const cursor = args.p_cursor === null ? '' : JSON.parse(args.p_cursor)[0];
      const rows = tables[args.p_table].filter(row => String(row.id) > cursor).slice(0, args.p_limit);
      return result({rows, nextCursor: rows.length ? JSON.stringify([rows.at(-1)?.id]) : null});
    }
    if (name === 'life_security_overview') return result({stopped, connections: [], sessions: [], phones: []});
    if (name === 'life_security_stop') {
      expect(args.p_expected_owner).toBe(owner);
      stopped = true;
      return result({generation: 2});
    }
    if (name === 'tutor_owner_command' || name === 'exam_tutor_owner_command') {
      const command = args.p_command;
      const exam = name === 'exam_tutor_owner_command';
      const rows = tables[exam ? 'exam_tutor_grants' : 'tutor_grants'];
      if (versionConflict && !exam) {
        versionConflict = false;
        tables.tutor_turns[1].version = 4;
        return result(null, {code: '40001'});
      }
      const row = rows.find(row => row.id === command.grantId)!;
      row.revoked_at = new Date().toISOString();
      return result({status: 'revoke', operationId: command.operationId});
    }
    throw new Error(`Unexpected RPC ${name}`);
  });
  from.mockImplementation((table: string) => {
    const filters = new Map<string, unknown>();
    const query = {
      select: () => query,
      eq: (key: string, value: unknown) => {filters.set(key, value); return query;},
      is: () => query, lte: () => query, gt: () => query, order: () => query,
      abortSignal: () => query,
      maybeSingle: () => Promise.resolve({error: null, data: table === 'life_policy' ? {enabled: !stopped, generation: stopped ? 2 : 1} :
        tables[table].find(row => [...filters].every(([key, value]) => row[key] === value)) ?? null}),
      then: (resolve: (result: {error: null; data: Row[]}) => void) => Promise.resolve({error: null, data: []}).then(resolve),
    };
    return query;
  });
});

afterEach(async () => {
  await act(async () => root.unmount());
  queries.clear();
  host.remove();
  localStorage.clear();
  publishAuth(null);
  vi.unstubAllGlobals();
});

function mount(component: ReactNode) {
  return act(async () => root.render(<QueryClientProvider client={queries}><MemoryRouter initialEntries={['/settings?section=security&view=connections']}>
    <SnackbarProvider>{component}</SnackbarProvider>
  </MemoryRouter></QueryClientProvider>));
}

const button = (name: string) => [...document.querySelectorAll('button')].find(row => (row.getAttribute('aria-label') ?? row.textContent) === name);
const until = (assertion: () => void) => vi.waitFor(async () => {await act(async () => {}); assertion();});
const commands = () => rpc.mock.calls.filter(([name]) => name === 'tutor_owner_command' || name === 'exam_tutor_owner_command');
const dialogButton = (name: string) => [...document.querySelectorAll('dialog button')].find(row => row.textContent === name);

test('Security shows checkpoint and exam expirations and revokes each through its exact owner command', async () => {
  tables.tutor_grants.push(grant(11, 100, new Date(Date.now() - 5_000).toISOString()), grant(12, 100, expiry, expiry));
  await mount(<SecurityCentre/>);
  await until(() => expect(button('Revoke tutor grant for Practice exam')).toBeDefined());
  const section = host.querySelector('[data-setting-id="tutor-grants"]')!;
  const disclosures = [...section.querySelectorAll('.consent-details')];
  expect(disclosures).toHaveLength(2);
  for (const disclosure of disclosures) {
    expect([...disclosure.querySelectorAll('dt')].map(row => row.textContent)).toEqual(scopeLabels);
    expect(disclosure.querySelector('time')?.dateTime).toBe(expiry);
  }
  expect(section.textContent).not.toContain('Unshared question content');
  expect(section.textContent).toContain('Checkpoint tutor grant');
  expect(section.textContent).toContain('Exam tutor grant');

  await act(async () => button('Revoke tutor grant for Rings')!.click());
  expect(commands()).toHaveLength(0);
  await act(async () => button('Revoke tutor grant')!.click());
  await until(() => expect(button('Revoke tutor grant for Rings')).toBeUndefined());
  expect(commands()[0]).toEqual(['tutor_owner_command', {
    p_owner: owner, p_slug: 'algebra', p_checkpoint: checkpoint,
    p_command: {operation: 'revoke', operationId: expect.any(String), turnId: id(100), expectedVersion: 3, grantId: id(10)},
  }]);

  await act(async () => button('Revoke tutor grant for Practice exam')!.click());
  await act(async () => button('Revoke tutor grant')!.click());
  await until(() => expect(section.textContent).toContain('No unexpired checkpoint or exam tutor grants'));
  expect(commands()[1]).toEqual(['exam_tutor_owner_command', {
    p_owner: owner, p_slug: 'algebra', p_checkpoint: null, p_sitting: exam,
    p_command: {operation: 'revoke', operationId: expect.any(String), turnId: id(200), expectedVersion: 8, grantId: id(20)},
  }]);
  expect(button('Undo')).toBeUndefined();
});

test('a conflicted tutor revoke keeps the review open and reloads the turn version', async () => {
  versionConflict = true;
  await mount(<SecurityCentre/>);
  await until(() => expect(button('Revoke tutor grant for Rings')).toBeDefined());
  await act(async () => button('Revoke tutor grant for Rings')!.click());
  await act(async () => button('Revoke tutor grant')!.click());
  await until(() => expect(document.querySelector('dialog [role="alert"]')?.textContent).toContain('Could not confirm revocation'));
  expect(tables.tutor_grants[0].revoked_at).toBeNull();
  await until(() => expect(queries.getQueryData<Record<string, unknown>[]>(['security-tutor-grants', authGeneration(), false])?.[0].version).toBe(4));
  await act(async () => button('Revoke tutor grant')!.click());
  await until(() => expect(button('Revoke tutor grant for Rings')).toBeUndefined());
  expect(commands().map(([, args]) => args.p_command.expectedVersion)).toEqual([3, 4]);
});

test('Revoke all works with only Tutor access enabled and revokes both grant kinds after confirmation', async () => {
  await mount(<SecurityCentre/>);
  await until(() => expect(button('Revoke tutor grant for Practice exam')).toBeDefined());
  await act(async () => button('Revoke all Tutor grants')!.click());
  expect(commands()).toHaveLength(0);
  expect(host.querySelector('dialog')?.textContent).toContain('Manage the private MCP connector address, Money chat grants');
  await act(async () => dialogButton('Revoke all Tutor grants')!.click());
  await until(() => expect(host.textContent).toContain('No unexpired checkpoint or exam tutor grants'));
  expect(tables.tutor_grants[0].revoked_at).not.toBeNull();
  expect(tables.exam_tutor_grants[0].revoked_at).not.toBeNull();
  expect(commands().map(([name]) => name).sort()).toEqual(['exam_tutor_owner_command', 'tutor_owner_command']);
  expect(rpc.mock.calls.some(([name]) => name.startsWith('life_security_'))).toBe(false);
  expect(dialogButton('Revoke all Tutor grants')).toBeUndefined();
});

test('Revoke all reports Life and exam success when a checkpoint grant changes version, then retries it', async () => {
  lifeEnabled.mockReturnValue(true);
  versionConflict = true;
  await mount(<SecurityCentre/>);
  await until(() => expect(button('Revoke tutor grant for Rings')).toBeDefined());
  await act(async () => button('Revoke all Life and Tutor grants')!.click());
  await act(async () => dialogButton('Revoke all Life and Tutor grants')!.click());
  await until(() => expect(host.querySelector('dialog [role="alert"]')?.textContent).toContain('Life chat grants revoked. 1 Tutor grant remains.'));
  expect(stopped).toBe(true);
  expect(tables.tutor_grants[0].revoked_at).toBeNull();
  expect(tables.exam_tutor_grants[0].revoked_at).not.toBeNull();
  await act(async () => dialogButton('Revoke all Life and Tutor grants')!.click());
  await until(() => expect(host.textContent).toContain('No unexpired checkpoint or exam tutor grants'));
  expect(commands().filter(([name]) => name === 'tutor_owner_command').map(([, args]) => args.p_command.expectedVersion)).toEqual([3, 4]);
});

test('Revoke all reports unverified Tutor access when one export fails and still revokes the available kind', async () => {
  unavailableExport = 'exam_tutor_grants';
  await mount(<SecurityCentre/>);
  await until(() => expect(host.textContent).toContain('Could not load tutor grants'));
  await act(async () => button('Revoke all Tutor grants')!.click());
  await act(async () => dialogButton('Revoke all Tutor grants')!.click());
  await until(() => expect(host.querySelector('dialog [role="alert"]')?.textContent).toContain('Could not verify the remaining Tutor grants'));
  expect(tables.tutor_grants[0].revoked_at).not.toBeNull();
  expect(tables.exam_tutor_grants[0].revoked_at).toBeNull();
  expect(commands().map(([name]) => name)).toEqual(['tutor_owner_command']);
});

test('deletion counts every page of issued Tutor grants while active counts exclude revoked and expired records', async () => {
  const past = new Date(Date.now() - 5_000).toISOString();
  tables.tutor_grants = Array.from({length: 102}, (_, index) => grant(index + 10, 100, index === 0 ? expiry : past));
  tables.exam_tutor_grants = [grant(1, 200), grant(2, 200, expiry, past)];
  await expect(readTutorGrantCounts(authGeneration())).resolves.toEqual({checkpoint: 1, exam: 1, checkpointRecords: 102, examRecords: 2});
  expect(from).not.toHaveBeenCalled();
  expect(rpc.mock.calls.filter(([, args]) => args.p_table === 'tutor_grants').map(([, args]) => args.p_cursor)).toEqual([
    null, JSON.stringify([id(109)]),
  ]);
});

test('an owner export ending on exactly 100 Tutor grants follows the last key to the empty page', async () => {
  tables.tutor_grants = Array.from({length: 100}, (_, index) => grant(index + 10, 100));
  const counts = await readTutorGrantCounts(authGeneration());
  expect(counts.checkpointRecords).toBe(100);
  expect(counts.checkpoint).toBe(100);
  expect(rpc.mock.calls.filter(([, args]) => args.p_table === 'tutor_grants').map(([, args]) => args.p_cursor)).toEqual([
    null, JSON.stringify([id(109)]),
  ]);
});

test('a response from another account cannot populate the tutor grant console', async () => {
  tables.tutor_grants[0].user_id = id(701);
  await mount(<SecurityCentre/>);
  await until(() => expect(host.textContent).toContain('Could not load tutor grants'));
  expect(host.textContent).not.toContain('No unexpired checkpoint or exam tutor grants');
  expect(button('Revoke tutor grant for Rings')).toBeUndefined();
  expect(commands()).toHaveLength(0);
});

test('the private connector disclosure reflects the broad server catalog, distinct from the per-turn profile', async () => {
  const source = (file: string) => readFileSync(`supabase/functions/mcp/${file}`, 'utf8');
  const broad = source('server.ts');
  expect(broad).toMatch(/register\('decide'[\s\S]{0,240}approve:/);
  expect(broad).toMatch(/register\('propose_cards'[\s\S]{0,200}direct:\s*z\.boolean/);
  for (const name of ['edit', 'add', 'delete']) expect(broad).toContain(`register('${name}'`);
  expect(source('tools/write.ts')).toContain("await rpc(c,'approve_proposal'");
  expect(source('tutor-profile.ts')).not.toContain('approve_proposal');
  expect(source('tutor-profile.ts')).toContain("['submit_tutor_reply','reply']");

  await mount(<TutorConnector/>);
  expect([...host.querySelectorAll('dt')].map(row => row.textContent)).toEqual(scopeLabels);
  expect(host.textContent).toContain('Private MCP connector address');
  expect(host.textContent).toContain('direct additions, edits and deletions');
  expect(host.textContent).toContain('approve or reject proposals');
  expect(host.textContent).not.toContain('fixture-private-address');
});
