import {act, type ReactNode} from 'react';
import {createRoot, type Root} from 'react-dom/client';
import {MemoryRouter} from 'react-router';
import {afterEach, beforeEach, expect, it, vi} from 'vitest';
import type {QuickCaptureApi} from '../../../src/data/quick-captures/contract';

// The app opens from the sign-in saved on this device before the server confirms it. That first confirmation
// is not a change of owner, so chosen files stay. Each test needs an account that was never confirmed yet.
const owner = '00000000-0000-4000-8000-000000000001', other = '00000000-0000-4000-8000-000000000003';
const f = vi.hoisted(() => ({api: null as unknown as QuickCaptureApi, notify: vi.fn(), flags: ['fileIntake']}));
vi.mock('../../../src/data/env', () => ({supabaseUrl: 'https://fixture.supabase.co'}));
vi.mock('../../../src/flags', () => ({isFlagOn: (flag: string) => f.flags.includes(flag)}));
vi.mock('../../../src/ui/Toast', () => ({useToast: () => f.notify, toast: f.notify}));
vi.mock('../../../src/data/quick-captures', () => ({getQuickCaptureApi: () => f.api}));
vi.mock('../../../src/data', () => ({getApi: () => ({listProjects: async () => []})}));
vi.mock('../../../src/data/hooks', () => ({useCreateProjectDraft: () => ({}), useAddSource: () => ({})}));
vi.mock('../../../src/app/v7/LazyOverlay', () => ({
  OverlayFrame: ({children, footer}: {children: ReactNode; footer: ReactNode}) => <>{children}{footer}</>,
}));

let host: HTMLDivElement, root: Root;
beforeEach(() => {
  vi.resetModules();
  f.flags = ['fileIntake'];
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const claims = btoa(JSON.stringify({sub: owner, session_id: '00000000-0000-4000-8000-000000000002'}));
  localStorage.setItem('sb-fixture-auth-token', JSON.stringify({user: {id: owner}, access_token: 'header.' + claims + '.signature'}));
  document.body.append(host = document.createElement('div')); root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount()); host.remove(); localStorage.clear(); vi.unstubAllGlobals(); vi.clearAllMocks();
});

const board = () => new File(['photo'], 'board.png', {type: 'image/png'});
const chapter = () => new File(['# Rings'], 'Chapter.md', {type: 'text/markdown'});
const button = (name: string) => [...host.querySelectorAll('button')].find(b => b.textContent?.trim() === name)!;
async function type(field: HTMLInputElement | HTMLTextAreaElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value')!.set!.call(field, value);
    field.dispatchEvent(new Event('input', {bubbles: true}));
  });
}
async function choose(input: HTMLInputElement, files: File[]) {
  await act(async () => {
    Object.defineProperty(input, 'files', {configurable: true, value: files});
    input.dispatchEvent(new Event('change', {bubbles: true}));
  });
}
async function confirm(id: string | null) {
  const {publishAuth} = await import('../../../src/data/authBoundary');
  await act(async () => publishAuth(id ? {id} : null));
}
async function quickCapture() {
  const save = vi.fn(async (draft: Parameters<QuickCaptureApi['save']>[0]) => ({id: 'saved', body: draft.body, attachments: [], status: 'open' as const,
    outcome: null, resolvedAt: null, version: 1, createdAt: '2026-12-22T06:00:00Z'}));
  f.api = {mode: 'live', save, listOpen: async () => ({items: [], total: 0}), discard: vi.fn(), retryCleanup: async () => 0};
  const {default: QuickCaptureSheet} = await import('../../../src/app/v7/QuickCaptureSheet');
  await act(async () => root.render(<QuickCaptureSheet onClose={() => {}}/>));
  await type(host.querySelector('textarea')!, 'board');
  await choose(host.querySelector('input[aria-label="Choose photos"]')!, [board()]);
  expect(host.textContent).toContain('board.png');
  return save;
}
async function newPath() {
  const {default: NewPathSheet} = await import('../../../src/features/projects/v7/NewPathSheet');
  await act(async () => root.render(<MemoryRouter><NewPathSheet/></MemoryRouter>));
  await choose(host.querySelector('input[type="file"]')!, [chapter()]);
  await type(host.querySelector('input[maxlength="100"]')!, 'Ring theory');
  expect(host.textContent).toContain('Chapter.md');
}

it('saves the photo of a quick capture made before the saved sign-in was confirmed', async () => {
  const save = await quickCapture();
  await confirm(owner);
  expect(host.textContent).toContain('board.png');
  await act(async () => button('Save').click());
  await act(async () => {await vi.waitFor(() => expect(save).toHaveBeenCalledOnce());});
  expect(save.mock.calls[0][0]).toMatchObject({body: 'board', files: [{name: 'board.png'}]});
});
it('keeps the files and the name of a New path when the saved sign-in is confirmed', async () => {
  await newPath();
  await confirm(owner);
  expect(host.textContent).toContain('Chapter.md');
  expect(host.querySelector<HTMLInputElement>('input[maxlength="100"]')!.value).toBe('Ring theory');
});
it.each([['another owner', other], ['a sign-out', null]])('clears the chosen files on %s', async (_, id) => {
  await quickCapture();
  await confirm(id);
  expect(host.textContent).not.toContain('board.png');
  await newPath();
  await confirm(id === other ? owner : other);
  expect(host.textContent).not.toContain('Chapter.md');
  expect(host.querySelector<HTMLInputElement>('input[maxlength="100"]')!.value).not.toBe('Ring theory');
});
it.each([['keeps', 'the saved sign-in is confirmed', owner], ['clears', 'another owner signs in', other], ['clears', 'the owner signs out', null]])(
  '%s an image chosen for a Money review when %s', async (outcome, _, id) => {
    f.flags = ['fileIntake', 'money', 'moneyEvidence'];
    const {stageScreenshot, takeScreenshot} = await import('../../../src/data/money/evidence');
    stageScreenshot(board(), 'payment', '/money/share', () => {});
    await confirm(id);
    expect(takeScreenshot('payment')?.file.name).toBe(outcome === 'keeps' ? 'board.png' : undefined);
    if (outcome === 'keeps') {
      await confirm(other);
      expect(takeScreenshot('payment')).toBeUndefined();
    }
  });
