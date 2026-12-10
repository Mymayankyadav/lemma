import {act, useRef, useState} from 'react';
import {createRoot, type Root} from 'react-dom/client';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {SnackbarProvider, useSnackbar, useUndo} from '../../../src/ui/v8';

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  Object.assign(globalThis, {IS_REACT_ACT_ENVIRONMENT: true});
  vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout', 'performance']});
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
});

function Notices({onRetry}: {onRetry: () => void}) {
  const {show} = useSnackbar();
  return <>
    <button onClick={() => show({message: 'Note moved', action: {label: 'Undo', onClick: () => {}}})}>Move note</button>
    <button onClick={() => show({message: 'Could not refresh', action: {label: 'Retry', onClick: onRetry}})}>Refresh</button>
  </>;
}

async function click(label: string) {
  const button = [...host.querySelectorAll('button')].find(candidate => candidate.textContent === label);
  expect(button).toBeDefined();
  await act(async () => button!.click());
}

async function advance(ms: number) {
  await act(async () => vi.advanceTimersByTime(ms));
}

const status = () => host.querySelector('[aria-live="polite"]')!;

describe('v8 Snackbar', () => {
  it('announces one message in a polite live region and clears it after 5 seconds', async () => {
    await act(async () => root.render(<SnackbarProvider><Notices onRetry={() => {}} /></SnackbarProvider>));
    const live = status();
    expect(live.textContent).toBe('');
    await click('Move note');
    expect(status()).toBe(live);
    expect(live.textContent).toBe('Note moved');
    await advance(4_999);
    expect(live.textContent).toBe('Note moved');
    await advance(1);
    expect(live.textContent).toBe('');
    expect(host.querySelector('[data-v8-visible]')).toBeNull();
  });

  it('keeps the remaining time while focused or hovered, and resumes after both end', async () => {
    await act(async () => root.render(<SnackbarProvider><Notices onRetry={() => {}} /></SnackbarProvider>));
    await click('Move note');
    await advance(3_000);
    const viewport = host.querySelector('.v8-snackbar')!;
    const action = viewport.querySelector('button')!;
    const opener = host.querySelector('button')!;
    await act(async () => action.focus());
    await advance(8_000);
    expect(status().textContent).toBe('Note moved');
    await act(async () => {
      opener.dispatchEvent(new MouseEvent('mouseout', {bubbles: true, relatedTarget: viewport}));
      opener.focus();
    });
    await advance(8_000);
    expect(document.activeElement).toBe(opener);
    expect(status().textContent).toBe('Note moved');
    await act(async () => {
      viewport.dispatchEvent(new MouseEvent('mouseout', {bubbles: true, relatedTarget: opener}));
    });
    await advance(1_999);
    expect(status().textContent).toBe('Note moved');
    await advance(1);
    expect(status().textContent).toBe('');
  });

  it('replaces the previous message and exposes only the new action, even in a nested provider', async () => {
    const retry = vi.fn();
    await act(async () => root.render(<SnackbarProvider><SnackbarProvider>
      <div data-v8-theme="warm-graphite"><Notices onRetry={retry} /></div>
    </SnackbarProvider></SnackbarProvider>));
    await click('Move note');
    await advance(4_000);
    await act(async () => [...host.querySelectorAll('button')].find(button => button.textContent === 'Refresh')!.focus());
    await click('Refresh');
    await advance(1_001);
    expect(host.querySelectorAll('[aria-live="polite"]')).toHaveLength(1);
    expect(host.querySelectorAll('[data-v8-visible]')).toHaveLength(1);
    expect(host.querySelector('.v8-snackbar')?.getAttribute('data-v8-theme')).toBe('warm-graphite');
    expect(status().textContent).toBe('Could not refresh');
    expect(host.textContent).not.toContain('Undo');
    await click('Retry');
    expect(retry).toHaveBeenCalledTimes(1);
    expect(status().textContent).toBe('');
  });

  it('applies a list action immediately and restores the previous state on Undo', async () => {
    function List() {
      const [visible, setVisible] = useState(true);
      const undo = useUndo();
      return <>
        <button onClick={() => undo({
          message: 'Note archived',
          apply: () => setVisible(false),
          revert: () => setVisible(true),
        })}>Archive</button>
        {visible && <p>Reading notes</p>}
      </>;
    }
    await act(async () => root.render(<SnackbarProvider><List /></SnackbarProvider>));
    await click('Archive');
    expect(host.querySelector('p')).toBeNull();
    expect(status().textContent).toBe('Note archived');
    await click('Undo');
    expect(host.querySelector('p')?.textContent).toBe('Reading notes');
    expect(status().textContent).toBe('');
  });

  it('resolves a pending apply before undoing it', async () => {
    let applied!: () => void;
    const pending = new Promise<void>(resolve => {applied = resolve;});
    const revert = vi.fn();
    function Action() {
      const undo = useUndo();
      return <button onClick={() => undo({message: 'Note archived', apply: () => pending, revert})}>Archive</button>;
    }
    await act(async () => root.render(<SnackbarProvider><Action /></SnackbarProvider>));
    await click('Archive');
    await click('Undo');
    expect(revert).not.toHaveBeenCalled();
    await act(async () => applied());
    expect(revert).toHaveBeenCalledTimes(1);
  });

  it('adds no live region when disabled', async () => {
    await act(async () => root.render(<SnackbarProvider enabled={false}><Notices onRetry={() => {}} /></SnackbarProvider>));
    await click('Move note');
    expect(host.querySelector('.v8-snackbar')).toBeNull();
  });

  it('BUG2106 offers either Undo or Open in Study, and consumes the notice once', async () => {
    const revert = vi.fn(), open = vi.fn();
    function SourceChecked() {
      const undo = useUndo();
      return <button onClick={() => undo({message: 'Page checked', apply: () => {}, revert,
        secondaryAction: {label: 'Open in Study', onClick: open}})}>Mark checked</button>;
    }
    await act(async () => root.render(<SnackbarProvider><SourceChecked /></SnackbarProvider>));
    await click('Mark checked');
    expect([...host.querySelectorAll('.v8-snackbar button')].map(button => button.textContent))
      .toEqual(['Undo', 'Open in Study']);
    await click('Undo');
    expect(revert).toHaveBeenCalledTimes(1);
    expect(open).not.toHaveBeenCalled();
    await click('Mark checked');
    const action = [...host.querySelectorAll('button')].find(button => button.textContent === 'Open in Study')!;
    await act(async () => {action.click(); action.click();});
    expect(open).toHaveBeenCalledTimes(1);
    expect(revert).toHaveBeenCalledTimes(1);
    expect(status().textContent).toBe('');
  });

  it.each([true, false])('BUG2106 waits for the page write before opening Study (success=%s)', async success => {
    let resolve!: () => void, reject!: (error: Error) => void;
    const applying = new Promise<void>((yes, no) => {resolve = yes; reject = no;});
    const open = vi.fn(), onError = vi.fn();
    function SourceChecked() {
      const undo = useUndo();
      return <button onClick={() => undo({message: 'Page checked', apply: () => applying, revert: () => {}, onError,
        secondaryAction: {label: 'Open in Study', onClick: open}})}>Mark checked</button>;
    }
    await act(async () => root.render(<SnackbarProvider><SourceChecked /></SnackbarProvider>));
    await click('Mark checked');
    await click('Open in Study');
    expect(open).not.toHaveBeenCalled();
    await act(async () => {if (success) resolve(); else reject(new Error('Page changed elsewhere'));});
    expect(open).toHaveBeenCalledTimes(success ? 1 : 0);
    expect(onError).toHaveBeenCalledTimes(success ? 0 : 1);
  });

  it('BUG2106 dismisses only the source receipt when a new edit begins', async () => {
    const revert = vi.fn(), open = vi.fn();
    function SourceReceipt() {
      const undo = useUndo(), {show} = useSnackbar();
      const dismiss = useRef<(() => boolean) | undefined>(undefined);
      return <>
        <button onClick={() => {undo({message: 'Page saved', apply: () => {}, revert, onShow: cancel => {dismiss.current = cancel;},
          secondaryAction: {label: 'Open in Study', onClick: open}});}}>Save page</button>
        <button onClick={() => {dismiss.current?.();}}>Edit page</button>
        <button onClick={() => {show({message: 'A different action completed'});}}>Different action</button>
      </>;
    }
    await act(async () => root.render(<SnackbarProvider><SourceReceipt /></SnackbarProvider>));
    await click('Save page');
    await click('Edit page');
    expect(status().textContent).toBe('');
    expect(host.querySelectorAll('.v8-snackbar button')).toHaveLength(0);
    expect(revert).not.toHaveBeenCalled();
    expect(open).not.toHaveBeenCalled();
    await click('Save page');
    await click('Different action');
    await click('Edit page');
    expect(status().textContent).toBe('A different action completed');
  });
});
