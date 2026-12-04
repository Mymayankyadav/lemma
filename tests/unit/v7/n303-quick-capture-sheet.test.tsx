import {act, type ButtonHTMLAttributes, type ReactNode} from 'react';
import {createRoot, type Root} from 'react-dom/client';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import QuickCaptureSheet from '../../../src/app/v7/QuickCaptureSheet';
import type {QuickCapture, QuickCaptureApi} from '../../../src/data/quick-captures/contract';

// N303 (review by chat-9037#v6k2): the text is read-only while a save is in flight, so nothing typed meanwhile is lost,
// and a capture whose files could not be removed says so instead of reporting success.
const f = vi.hoisted(() => ({notify: vi.fn(), api: null as unknown as QuickCaptureApi}));
vi.mock('../../../src/ui/Toast', () => ({useToast: () => f.notify}));
vi.mock('../../../src/data/quick-captures', () => ({getQuickCaptureApi: () => f.api}));
vi.mock('../../../src/app/v7/LazyOverlay', () => ({
  OverlayFrame: ({children, footer}: {children: ReactNode; footer: ReactNode}) => <div>{children}{footer}</div>,
}));
vi.mock('../../../src/ui/v7/Controls', () => ({
  Button: ({children, onClick, disabled}: ButtonHTMLAttributes<HTMLButtonElement> & {loading?: boolean; small?: boolean; variant?: string}) =>
    <button type="button" onClick={onClick} disabled={disabled}>{children}</button>,
}));

const waiting: QuickCapture = {id: 'w1', body: 'Call the bank', attachments: [], status: 'open', outcome: null, resolvedAt: null, version: 1, createdAt: '2026-12-02T06:00:00Z'};
let host: HTMLDivElement, root: Root;
function deferred<T>() {let resolve!: (value: T) => void; const promise = new Promise<T>(done => {resolve = done;}); return {promise, resolve};}
function type(field: HTMLTextAreaElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
  setter.call(field, value);
  field.dispatchEvent(new Event('input', {bubbles: true}));
}
const button = (label: string) => [...host.querySelectorAll('button')].find(item => item.textContent === label || item.getAttribute('aria-label') === label)!;

beforeEach(() => {
  Object.assign(globalThis, {IS_REACT_ACT_ENVIRONMENT: true});
  f.notify.mockReset();
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
});
afterEach(async () => {await act(async () => root.unmount()); host.remove();});

describe('N303 · Quick capture drawer', () => {
  it('keeps the text read-only while saving and saves exactly what was sent', async () => {
    const save = deferred<QuickCapture>();
    const cleanup = vi.fn(async () => 0);
    f.api = {mode: 'live', save: vi.fn(() => save.promise), listOpen: vi.fn(async () => ({items: [], total: 0})), discard: vi.fn(), retryCleanup: cleanup};
    const onClose = vi.fn();
    await act(async () => root.render(<QuickCaptureSheet onClose={onClose}/>));
    expect(cleanup).toHaveBeenCalledTimes(1);
    const field = host.querySelector('textarea')!;
    await act(async () => type(field, 'Seminar board'));
    await act(async () => button('Save').click());
    expect(f.api.save).toHaveBeenCalledWith(expect.objectContaining({body: 'Seminar board'}));
    expect(field.readOnly).toBe(true);
    await act(async () => type(field, 'Seminar board and more'));
    expect(field.value).toBe('Seminar board');
    expect(onClose).not.toHaveBeenCalled();
    await act(async () => save.resolve({...waiting, id: 'saved', body: 'Seminar board'}));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(f.notify).toHaveBeenCalledWith('Saved for sorting', expect.objectContaining({tone: 'success'}));
  });

  it('shows a failed file removal instead of reporting it removed', async () => {
    const listOpen = vi.fn(async () => ({items: [waiting], total: 1}));
    f.api = {mode: 'live', save: vi.fn(), listOpen, retryCleanup: vi.fn(async () => 1),
      discard: vi.fn(async () => {throw Error('Removed from the list, but its files could not be deleted yet. Lemma will try again.');})};
    await act(async () => root.render(<QuickCaptureSheet onClose={() => {}}/>));
    await act(async () => button('Remove this quick capture').click());
    expect(f.api.discard).toHaveBeenCalledWith('w1');
    expect(host.querySelector('[role="alert"]')?.textContent).toMatch(/could not be deleted yet/);
    expect(listOpen).toHaveBeenCalledTimes(2);
  });
});
