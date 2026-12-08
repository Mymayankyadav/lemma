import {act} from 'react';
import {createRoot, type Root} from 'react-dom/client';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {NoResults, UniversalBarProvider, UniversalBarSlot} from '../../../src/ui/v8';

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  Object.assign(globalThis, {IS_REACT_ACT_ENVIRONMENT: true});
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

describe('v8 universal bar', () => {
  it('passes the bar and no-results actions to the shell opener with the real trigger', async () => {
    const open = vi.fn();
    const fallback = vi.fn();
    await act(async () => root.render(<UniversalBarProvider onOpen={open} fallbackOpen={fallback}>
      <UniversalBarSlot />
      <NoResults query="compactness" />
    </UniversalBarProvider>));
    const [bar, web, ask] = host.querySelectorAll('button');
    await act(async () => {
      bar.click();
      web.click();
      ask.click();
    });
    expect(open.mock.calls).toEqual([
      [{kind: 'search'}, bar],
      [{kind: 'web', query: 'compactness'}, web],
      [{kind: 'ask-claude', query: 'compactness'}, ask],
    ]);
    expect(fallback).not.toHaveBeenCalled();
  });

  it('uses the shell Search fallback on the advertised keyboard shortcut when no opener is supplied', async () => {
    const fallback = vi.fn();
    await act(async () => root.render(<UniversalBarProvider fallbackOpen={fallback}><UniversalBarSlot /></UniversalBarProvider>));
    const bar = host.querySelector('button')!;
    const event = new KeyboardEvent('keydown', {bubbles: true, cancelable: true, ctrlKey: true, key: 'k'});
    await act(async () => {
      bar.focus();
      bar.dispatchEvent(event);
    });
    expect(event.defaultPrevented).toBe(true);
    expect(fallback).toHaveBeenCalledExactlyOnceWith({kind: 'search'}, bar);
  });
});
