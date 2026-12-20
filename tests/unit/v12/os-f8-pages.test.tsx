import {act} from 'react';
import {createRoot, type Root} from 'react-dom/client';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {Sheet} from '../../../src/ui/v7/Sheet';

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  Object.assign(globalThis, {IS_REACT_ACT_ENVIRONMENT: true});
  history.replaceState({}, '', '/?demo=1&flags=v7Shell,v8Look,v12Look');
  document.documentElement.setAttribute('data-v8', '');
  document.documentElement.setAttribute('data-v12', '');
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  document.documentElement.removeAttribute('data-v8');
  document.documentElement.removeAttribute('data-v12');
  history.replaceState({}, '', '/');
});

describe('V12 sheets drawn as pages (frames cal10-14, -06, -16, Manage sources, the settings dialogs)', () => {
  it('draws the detail bar with Back and the parent line, and keeps the dialog name', () => {
    const onClose = vi.fn();
    act(() => root.render(<Sheet open onClose={onClose} page="Calendar" title={<><span className="v7-sr-only">Edit time block</span><span aria-hidden="true">Block details</span></>}>
      <p>Body</p></Sheet>));
    const dialog = document.querySelector('dialog')!;
    expect(dialog.classList.contains('v12-page-sheet')).toBe(true);
    const head = dialog.querySelector('.v12-pg-head')!;
    expect(head.querySelector('.v12-sub')?.textContent).toBe('Calendar');
    expect(dialog.querySelector('.v7-sheet-title')).toBeNull();
    expect(document.getElementById(dialog.getAttribute('aria-labelledby')!)?.textContent).toContain('Edit time block');
    act(() => head.querySelector<HTMLButtonElement>('button[aria-label="Close"]')!.click());
    expect(onClose).toHaveBeenCalled();
  });

  it('is still a sheet when the page prop is absent', () => {
    act(() => root.render(<Sheet open onClose={() => {}} title="Plain sheet"><p>Body</p></Sheet>));
    const dialog = document.querySelector('dialog')!;
    expect(dialog.classList.contains('v12-page-sheet')).toBe(false);
    expect(dialog.querySelector('.v12-pg-head')).toBeNull();
  });

  it('is a plain sheet with the v12 look off', () => {
    document.documentElement.removeAttribute('data-v12');
    history.replaceState({}, '', '/?demo=1&flags=v7Shell,v8Look');
    act(() => root.render(<Sheet open onClose={() => {}} page="Calendar" title="Edit"><p>Body</p></Sheet>));
    const dialog = document.querySelector('dialog')!;
    expect(dialog.classList.contains('v12-page-sheet')).toBe(false);
  });
});
