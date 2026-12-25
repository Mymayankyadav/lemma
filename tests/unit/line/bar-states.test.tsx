import {act, type ReactNode} from 'react';
import {createRoot, type Root} from 'react-dom/client';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {Bar, type BarCall} from '../../../src/ui/line';
import {done, useDoneCard} from '../../../src/app/line/doneCard';

(globalThis as {IS_REACT_ACT_ENVIRONMENT?: boolean}).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement, root: Root;
beforeEach(() => {
  vi.useFakeTimers();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.runOnlyPendingTimers();
  vi.useRealTimers();
});
const show = (view: ReactNode) => act(() => root.render(view));
const at = <T extends HTMLElement = HTMLElement>(selector: string) => host.querySelector<T>(selector)!;
const call = (state: BarCall['state']) => ({state, name: 'Claude Code', onCancel: vi.fn()});
const onMark = () => {};
const live = {text: '16:42', tone: 'brick' as const, spoken: '16 minutes left', more: 2 as const, onOpen: vi.fn()};

describe('bar states', () => {
  it('cancels the wait without discarding the draft', () => {
    const waiting = call('waiting'), onText = vi.fn();
    show(<Bar text="A draft" onMark={onMark} onText={onText} call={waiting}/>);
    expect(at('.ln-call-ring').dataset.state).toBe('waiting');
    expect(host.textContent).toContain('Waiting for Claude Code');
    act(() => at('.ln-call-cancel').click());
    expect(waiting.onCancel).toHaveBeenCalledOnce();
    expect(onText).not.toHaveBeenCalled();
    expect(at<HTMLTextAreaElement>('textarea').value).toBe('A draft');
  });

  it('shows a brief joined ring then the connected disc and the original hint', () => {
    show(<Bar onMark={onMark} call={call('joined')} assistant="claude" placeholder="Add to today"/>);
    expect(at('.ln-call-ring').dataset.state).toBe('joined');
    expect(host.textContent).toContain('Claude Code is here');
    act(() => vi.advanceTimersByTime(320));
    expect(at('.ln-call-ring')).toBeNull();
    expect(at('.ln-bar-disc')).not.toBeNull();
    act(() => vi.advanceTimersByTime(3680));
    expect(host.textContent).toContain('Add to today');
    expect(at('.ln-call-cancel')).toBeNull();
  });

  it('shows an open ring without a dot when nobody comes', () => {
    show(<Bar onMark={onMark} call={call('nobody')}/>);
    expect(at('.ln-call-ring').querySelectorAll('circle')).toHaveLength(1);
    expect(host.textContent).toContain('Claude Code hasn’t come yet');
    expect(at('.ln-call-cancel')).toBeNull();
  });

  it('keeps a live number only when the closed bar has room for its action', () => {
    show(<Bar text="" onMark={onMark} live={live} onAttach={vi.fn()}/>);
    expect(at('.ln-live').getAttribute('aria-label')).toBe(live.spoken);
    expect(host.querySelectorAll('.ln-live-more > span')).toHaveLength(2);
    act(() => at('.ln-live').click());
    expect(live.onOpen).toHaveBeenCalledOnce();
    act(() => at('textarea').focus());
    expect(at('.ln-live')).toBeNull();
    act(() => at('textarea').blur());
    show(<Bar text="Kept" onMark={onMark} live={live}/>);
    expect(at('.ln-live')).toBeNull();
    show(<Bar onMark={onMark} stop live={live}/>);
    expect(at('.ln-live')).toBeNull();
  });

  it('swallows the tap after a hold, cancels movement over ten pixels and excludes Private', () => {
    const hold = vi.fn(), tap = vi.fn();
    const press = (name: string, clientX: number) => act(() => {
      at('.ln-bar-mark').dispatchEvent(new MouseEvent(name, {bubbles: true, clientX}));
    });
    show(<Bar onMark={tap} onHold={hold}/>);
    press('pointerdown', 5);
    act(() => vi.advanceTimersByTime(379));
    expect(hold).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(1));
    act(() => at('.ln-bar-mark').click());
    expect(tap).not.toHaveBeenCalled();
    expect(hold).toHaveBeenCalledOnce();
    press('pointerdown', 5);
    press('pointermove', 16);
    act(() => vi.advanceTimersByTime(380));
    expect(hold).toHaveBeenCalledOnce();
    act(() => at('.ln-bar-mark').dispatchEvent(new KeyboardEvent('keydown', {key: 'ContextMenu', bubbles: true})));
    expect(hold).toHaveBeenCalledTimes(2);
    show(<Bar tone="private" assistant="claude" call={call('waiting')} onMark={tap} onHold={hold}/>);
    press('pointerdown', 5);
    act(() => vi.advanceTimersByTime(380));
    expect(hold).toHaveBeenCalledTimes(2);
    expect(at('.ln-call-ring, .ln-bar-disc')).toBeNull();
  });

  it('opens an understood word without submitting the line', () => {
    const onTap = vi.fn(), submit = vi.fn();
    show(<Bar text="next Friday" marks={[{start: 5, end: 11, onTap}]} onMark={onMark} onSubmit={submit}/>);
    const button = at('mark[role="button"]');
    expect(button.textContent).toBe('Friday');
    act(() => button.click());
    expect(onTap).toHaveBeenCalledOnce();
    expect(submit).not.toHaveBeenCalled();
  });
});

function CardHost() {
  const card = useDoneCard();
  return <Bar onMark={onMark} result={card} onUndo={card?.undo} undoLabel={card?.undoLabel} onChange={card?.change} fault={card?.fault}/>;
}

describe('one card for a saved change', () => {
  it('sends a held change once on expiry or replacement, never after Undo', () => {
    const held = vi.fn(), undo = vi.fn();
    show(<CardHost/>);
    act(() => { done({title: 'First', onGone: held}); });
    expect(at('[role="status"]').getAttribute('aria-live')).toBe('polite');
    act(() => vi.advanceTimersByTime(7999));
    expect(held).not.toHaveBeenCalled();
    act(() => { done({title: 'Second', onGone: held, onUndo: undo, undoLabel: 'Bring back'}); });
    expect(held).toHaveBeenCalledOnce();
    expect(at('.ln-bar-undo').textContent).toBe('Bring back');
    act(() => at('.ln-bar-undo').click());
    act(() => vi.advanceTimersByTime(8000));
    expect(undo).toHaveBeenCalledOnce();
    expect(held).toHaveBeenCalledOnce();
    expect(at('.ln-bar-result')).toBeNull();
    act(() => { done({title: 'Third', onGone: held, fault: true}); });
    expect(at('[data-fault]')).not.toBeNull();
    act(() => vi.advanceTimersByTime(8000));
    expect(held).toHaveBeenCalledTimes(2);
  });

  it('switches an expired receipt to Open without prolonging the card', () => {
    const onUndo = vi.fn(), onOpen = vi.fn();
    const showReceipt = () => { done({title: 'Saved', onUndo, onOpen, undoUntil: Date.now() + 5000}); };
    show(<CardHost/>);
    act(showReceipt);
    act(() => vi.advanceTimersByTime(4999));
    act(() => at('.ln-bar-undo').click());
    expect(onUndo).toHaveBeenCalledOnce();
    act(showReceipt);
    act(() => vi.advanceTimersByTime(5000));
    expect(at('.ln-bar-undo').textContent).toBe('Open');
    act(() => at('.ln-bar-undo').click());
    expect(onOpen).toHaveBeenCalledOnce();
    expect(onUndo).toHaveBeenCalledOnce();
    act(showReceipt);
    act(() => vi.advanceTimersByTime(8000));
    expect(at('.ln-bar-result')).toBeNull();
  });

  it('keeps spoken actions until the next touch', () => {
    show(<CardHost/>);
    act(() => { done({title: 'Waiting', untilTouch: true}); });
    act(() => vi.advanceTimersByTime(20000));
    expect(at('.ln-bar-result')).not.toBeNull();
    act(() => document.dispatchEvent(new Event('pointerdown')));
    expect(at('.ln-bar-result')).toBeNull();
  });
});
