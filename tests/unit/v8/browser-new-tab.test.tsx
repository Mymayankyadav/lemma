import {act} from 'react';
import {createRoot} from 'react-dom/client';
import {afterEach, expect, test, vi} from 'vitest';
import {recentSessionForMountedView} from '../../../src/ui/v7/recentScope';
import NewBrowserTab from '../../../src/features/browser-hub/NewTab';
import {openBrowser} from '../../../src/platform/browser';

vi.mock('../../../src/platform/browser', () => ({openBrowser: vi.fn()}));
afterEach(() => vi.clearAllMocks());

test('New tab hands off without sending an address that could replace the selected tab at capacity', async () => {
  Object.assign(globalThis, {IS_REACT_ACT_ENVIRONMENT: true});
  vi.mocked(openBrowser).mockResolvedValue('opened');
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host), close = vi.fn();
  try {
    await act(async () => root.render(<NewBrowserTab scope={recentSessionForMountedView()} onClose={close} returnTarget={() => null}/>));
    expect(host.textContent).toContain('In Lemma Browser, open Tabs and choose New tab.');
    expect(host.textContent).toContain('If all 24 tabs are in use, close a tab first.');
    const open = Array.from(host.querySelectorAll<HTMLButtonElement>('button')).find(button => button.textContent === 'Open Lemma Browser')!;
    await act(async () => open.click());
    expect(openBrowser).toHaveBeenCalledExactlyOnceWith();
    expect(close).toHaveBeenCalledOnce();
  } finally {
    await act(async () => root.unmount()); host.remove();
  }
});
