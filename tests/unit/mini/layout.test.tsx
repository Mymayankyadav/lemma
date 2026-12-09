import {act, useRef} from 'react';
import {createRoot, type Root} from 'react-dom/client';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {useMiniBrowserLayout} from '../../../src/features/mini/useMiniBrowserLayout';

function Fixture() {
  const ref = useRef<HTMLDivElement>(null);
  useMiniBrowserLayout(ref);
  return <div ref={ref}><input aria-label="Focused work"/></div>;
}
let host: HTMLDivElement, root: Root, oldUrl: string;
const frames: FrameRequestCallback[] = [];
async function flush() { await act(async () => {await Promise.resolve(); for (const callback of frames.splice(0)) callback(0);}); }
beforeEach(() => {
  Object.assign(globalThis, {IS_REACT_ACT_ENVIRONMENT: true});
  oldUrl = location.href; history.replaceState(null, '', '?flags=miniBrowser');
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {frames.push(callback); return frames.length;});
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount()); host.remove(); frames.length = 0;
  document.documentElement.style.removeProperty('--lemma-peek');
  history.replaceState(null, '', oldUrl); vi.restoreAllMocks(); vi.unstubAllGlobals();
});

describe('OS-L48 docked frame resize', () => {
  it.each(['dock-bottom', 'dock-side'])('honours %s and reveals the existing focus without moving it', async mode => {
    document.documentElement.style.setProperty('--lemma-peek', mode);
    await act(async () => root.render(<Fixture/>));
    const input = host.querySelector('input')!;
    // jsdom does not compute inherited custom properties, so model the native value on the frame itself.
    host.firstElementChild!.setAttribute('style', '--lemma-peek:' + mode);
    const reveal = vi.fn(); input.scrollIntoView = reveal;
    input.focus();
    vi.spyOn(input, 'getBoundingClientRect').mockReturnValue({top: 800, bottom: 850, left: 0, right: 200} as DOMRect);
    await flush();
    expect(host.firstElementChild?.getAttribute('data-lemma-peek')).toBe(mode);
    expect(reveal).toHaveBeenCalledWith({block: 'nearest', inline: 'nearest', behavior: 'instant'});
    expect(document.activeElement).toBe(input);
  });
  it('responds to ordinary resize and removes dock treatment when closed', async () => {
    await act(async () => root.render(<Fixture/>));
    const frame = host.firstElementChild as HTMLElement, input = host.querySelector('input')!;
    input.scrollIntoView = vi.fn(); input.focus();
    vi.spyOn(input, 'getBoundingClientRect').mockReturnValue({top: 0, bottom: 30, left: 0, right: 200} as DOMRect);
    frame.style.setProperty('--lemma-peek', 'dock-bottom'); window.dispatchEvent(new Event('resize')); await flush();
    expect(frame.dataset.lemmaPeek).toBe('dock-bottom'); expect(input.scrollIntoView).not.toHaveBeenCalled();
    frame.style.setProperty('--lemma-peek', 'none'); await flush();
    expect(frame.dataset.lemmaPeek).toBeUndefined();
  });
  it('does not adjust a flag-off page even when a host provides a dock hint', async () => {
    history.replaceState(null, '', '?flags=-miniBrowser');
    await act(async () => root.render(<Fixture/>));
    host.firstElementChild!.setAttribute('style', '--lemma-peek:dock-bottom');
    window.dispatchEvent(new Event('resize')); await flush();
    expect(host.firstElementChild?.hasAttribute('data-lemma-peek')).toBe(false);
  });
});
