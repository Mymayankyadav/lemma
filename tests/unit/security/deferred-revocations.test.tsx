import {act} from 'react';
import {createRoot, type Root} from 'react-dom/client';
import {Link, MemoryRouter} from 'react-router';
import {afterEach, beforeEach, expect, test, vi} from 'vitest';
import {authGeneration, publishAuth} from '../../../src/data/authBoundary';
import {revokeUndoWindow, useDeferredRevocations} from '../../../src/features/security/useDeferredRevocations';
import {SnackbarProvider} from '../../../src/ui/v8/Snackbar';

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  Object.assign(globalThis, {IS_REACT_ACT_ENVIRONMENT: true});
  vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout', 'performance']});
  publishAuth({id: 'fixture-owner'});
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  publishAuth(null);
  host.remove();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

type Commit = () => Promise<'revoked' | 'changed'>;

function Controls({first, second}: {first: Commit; second?: Commit}) {
  const revocations = useDeferredRevocations(authGeneration());
  const row = (key: string, commit: Commit) => <div key={key}>
    <button disabled={!!revocations.status(key)} onClick={() => revocations.schedule({key, commit,
      revokedMessage: `${key} revoked`, changedMessage: `${key} changed`, errorMessage: `Could not revoke ${key}`})}>
      Revoke {key}
    </button>
    <button onClick={() => revocations.undo(key)}>Undo {key}</button>
  </div>;
  return <>
    {row('first', first)}
    {second && row('second', second)}
    <Link to="/settings?section=security&view=connections&setting=one">Highlight setting</Link>
    <Link to="/settings?section=appearance">Open appearance</Link>
  </>;
}

async function mount(first: Commit, second?: Commit) {
  await act(async () => root.render(<MemoryRouter initialEntries={['/settings?section=security&view=connections']}>
    <SnackbarProvider><Controls first={first} second={second}/></SnackbarProvider>
  </MemoryRouter>));
}

async function click(text: string) {
  const control = [...host.querySelectorAll<HTMLButtonElement | HTMLAnchorElement>('button,a')].find(node => node.textContent === text);
  expect(control, text).toBeDefined();
  await act(async () => control!.click());
}

async function advance(ms: number) {
  await act(async () => {await vi.advanceTimersByTimeAsync(ms);});
}

test('Undo cancels a queued command even with one millisecond left', async () => {
  const commit = vi.fn<Commit>().mockResolvedValue('revoked');
  await mount(commit);
  await click('Revoke first');
  await advance(revokeUndoWindow - 1);
  expect(commit).not.toHaveBeenCalled();
  await click('Undo');
  expect(host.textContent).toContain('Revocation canceled');
  await advance(revokeUndoWindow);
  expect(commit).not.toHaveBeenCalled();
});

test('the command starts once when the window closes and Undo cannot cancel an in-flight write', async () => {
  let resolve!: (value: 'revoked') => void;
  const commit = vi.fn<Commit>(() => new Promise(accept => {resolve = accept;}));
  await mount(commit);
  await click('Revoke first');
  await advance(revokeUndoWindow - 1);
  expect(commit).not.toHaveBeenCalled();
  await advance(1);
  expect(commit).toHaveBeenCalledOnce();
  expect([...host.querySelectorAll('button')].some(node => node.textContent === 'Undo')).toBe(false);
  await click('Undo first');
  await act(async () => {window.dispatchEvent(new Event('pagehide')); resolve('revoked');});
  expect(commit).toHaveBeenCalledOnce();
  expect(host.textContent).toContain('first revoked');
});

test('hiding the document dispatches each pending action only once', async () => {
  const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
  const first = vi.fn<Commit>().mockResolvedValue('revoked');
  const second = vi.fn<Commit>().mockResolvedValue('changed');
  await mount(first, second);
  await click('Revoke first');
  await click('Revoke second');
  await act(async () => {document.dispatchEvent(new Event('visibilitychange'));});
  expect(first).not.toHaveBeenCalled();
  expect(second).not.toHaveBeenCalled();
  visibility.mockReturnValue('hidden');
  await act(async () => {
    document.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(new Event('pagehide'));
  });
  expect(host.textContent).toContain('second changed');
  await advance(revokeUndoWindow);
  expect(first).toHaveBeenCalledOnce();
  expect(second).toHaveBeenCalledOnce();
});

test('changing Settings pages dispatches early while highlighting a row does not', async () => {
  const commit = vi.fn<Commit>().mockResolvedValue('revoked');
  await mount(commit);
  await click('Revoke first');
  await click('Highlight setting');
  expect(commit).not.toHaveBeenCalled();
  await click('Open appearance');
  expect(commit).toHaveBeenCalledOnce();
});

test('page exit drops a queued operation from the previous account', async () => {
  const commit = vi.fn<Commit>().mockResolvedValue('revoked');
  await mount(commit);
  await click('Revoke first');
  await act(async () => {
    publishAuth({id: 'replacement-fixture-owner'});
    window.dispatchEvent(new Event('pagehide'));
  });
  await advance(revokeUndoWindow);
  expect(commit).not.toHaveBeenCalled();
});
