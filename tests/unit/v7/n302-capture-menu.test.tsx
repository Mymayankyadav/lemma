import {readFileSync} from 'node:fs';
import {useRef, useState} from 'react';
import {flushSync} from 'react-dom';
import {createRoot, type Root} from 'react-dom/client';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import CaptureMenu from '../../../src/app/v7/CaptureMenu';
import {captureMenuItems, captureMenuRoute, type CaptureMenuChoice} from '../../../src/app/v7/captureMenuModel';
import {hasOpenLayer} from '../../../src/ui/v7/layers';

// N302 (Owner): + opens a small menu; the drawer then opens for the one thing chosen, and Money opens from the menu.
let host: HTMLDivElement, root: Root;
const picks: CaptureMenuChoice[] = [];
function Harness() {
  const [open, setOpen] = useState(true);
  const button = useRef<HTMLButtonElement>(null);
  return <>
    <button ref={button} type="button" aria-label="Capture" onClick={() => setOpen(value => !value)}>+</button>
    <button type="button">Elsewhere</button>
    {open && <CaptureMenu anchor={() => button.current} items={captureMenuItems({money: true, supplies: false})}
      onPick={choice => {picks.push(choice); setOpen(false);}} onClose={() => setOpen(false)}/>}
  </>;
}
const menu = () => document.querySelector<HTMLElement>('[role="menu"]');
const rows = () => [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')];
const key = (target: Element, name: string) => flushSync(() => {target.dispatchEvent(new KeyboardEvent('keydown', {key: name, bubbles: true, cancelable: true}));});

beforeEach(() => {
  Object.assign(globalThis, {IS_REACT_ACT_ENVIRONMENT: false});
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
  picks.length = 0;
});
afterEach(() => {flushSync(() => root.unmount()); host.remove(); vi.restoreAllMocks();});

describe('N302 · the + menu', () => {
  it('lists the study kinds, then Money only when Money is on', () => {
    expect(captureMenuItems({money: false, supplies: true}).map(item => item.label)).toEqual(['Task', 'Time block', 'Card', 'Thought']);
    expect(captureMenuItems({money: true, supplies: false}).map(item => item.id)).toEqual(['task', 'block', 'card', 'thought', 'spend', 'money']);
    expect(captureMenuItems({money: true, supplies: true}).map(item => item.id)).toContain('supply');
    expect(captureMenuRoute).toEqual({spend: '/money/log', supply: '/money/supplies/add', money: '/money'});
  });

  it('opens as a layer above the + button, focuses the first row and picks with the keyboard', () => {
    // The + button sits in the dock at the bottom right of a 1024 × 768 window.
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({top: 700, bottom: 756, left: 940, right: 996, width: 56, height: 56, x: 940, y: 700, toJSON: () => ({})} as DOMRect);
    flushSync(() => root.render(<Harness/>));
    expect(menu()?.getAttribute('aria-label')).toBe('Add');
    expect(rows().map(row => row.textContent)).toEqual(['Task', 'Time block', 'Card', 'Thought', 'Spend', 'Open Money']);
    expect(document.activeElement).toBe(rows()[0]);
    expect(hasOpenLayer()).toBe(true);
    // It is placed by its bottom-right corner, just above the button, not at the top of the page.
    expect(menu()!.style.bottom).toBe(`${window.innerHeight - 700 + 8}px`);
    expect(menu()!.style.right).toBe(`${window.innerWidth - 996}px`);
    expect(menu()!.style.top).toBe('auto');
    key(rows()[0], 'ArrowUp');
    expect(document.activeElement?.textContent).toBe('Open Money');
    key(document.activeElement!, 'ArrowDown');
    key(document.activeElement!, 'ArrowDown');
    expect(document.activeElement?.textContent).toBe('Time block');
    flushSync(() => (document.activeElement as HTMLButtonElement).click());
    expect(picks).toEqual(['block']);
    expect(menu()).toBeNull();
    expect(hasOpenLayer()).toBe(false);
  });

  it('closes on Escape and on a tap elsewhere, without pressing what was tapped', () => {
    flushSync(() => root.render(<Harness/>));
    key(rows()[0], 'Escape');
    expect(menu()).toBeNull();
    const plus = document.querySelector<HTMLButtonElement>('[aria-label="Capture"]')!;
    flushSync(() => plus.click());
    expect(menu()).not.toBeNull();
    const elsewhere = [...document.querySelectorAll('button')].find(button => button.textContent === 'Elsewhere')!;
    let pressed = false;
    elsewhere.addEventListener('click', () => {pressed = true;});
    flushSync(() => {elsewhere.dispatchEvent(new PointerEvent('pointerdown', {bubbles: true}));});
    elsewhere.click();
    expect(menu()).toBeNull();
    expect(pressed).toBe(false);
    expect(picks).toEqual([]);
  });

  it('takes Money off Today’s header when the menu is on, and the drawer chosen from it drops the type switcher and Money row', () => {
    const header = readFileSync('src/app/v7/PageHeaders.tsx', 'utf8');
    expect(header).toContain("isFlagOn('money')&&!isFlagOn('captureMenu')");
    const sheet = readFileSync('src/app/v7/CaptureSheet.tsx', 'utf8');
    expect(sheet).toContain("const moneyGroup=!focused&&");
    expect(sheet).toContain('{!chooseType&&!focused&&<div className="v7-capture-kinds"');
  });
});
