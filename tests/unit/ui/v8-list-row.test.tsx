import {act, useState} from 'react';
import {createRoot, type Root} from 'react-dom/client';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {ListRow, SnackbarProvider} from '../../../src/ui/v8';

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

function Row({onOpen}: {onOpen: () => void}) {
  const [state, setState] = useState('Active');
  return <>
    <ListRow title="Reading notes" subtitle={state} value="12.50" onOpen={onOpen}
      actions={[{label: 'Open notes', onClick: onOpen}]} swipe={{
        left: {label: 'Archive', undo: {
          message: 'Notes archived', apply: () => setState('Archived'), revert: () => setState(state),
        }},
        right: {label: 'Mark done', undo: {
          message: 'Notes completed', apply: () => setState('Done'), revert: () => setState(state),
        }},
      }} />
  </>;
}

const subtitle = () => host.querySelector('.v8-list-subtitle')?.textContent;
const announcement = () => host.querySelector('.v8-snackbar-message')?.textContent;
const actionButton = () => host.querySelector<HTMLButtonElement>('.v8-snackbar button')!;

function pointer(target: Element, type: string, clientX: number, clientY: number) {
  target.dispatchEvent(new PointerEvent(type, {
    clientX, clientY, pointerId: 1, pointerType: 'touch', isPrimary: true, bubbles: true,
  }));
}

async function key(target: Element, key: string, shiftKey = false) {
  const event = new KeyboardEvent('keydown', {key, shiftKey, bubbles: true, cancelable: true});
  await act(async () => {target.dispatchEvent(event);});
  return event;
}

describe('v8 ListRow swipe equivalence', () => {
  it('keeps a touch swipe when implicit capture transfers from the label to the gesture surface',async()=>{
    await act(async()=>root.render(<SnackbarProvider><Row onOpen={()=>{}}/></SnackbarProvider>));
    const gesture=host.querySelector<HTMLElement>('.v8-list-gesture')!;
    const label=host.querySelector('.v8-list-title')!;
    const capture=vi.fn();
    gesture.setPointerCapture=capture;
    gesture.hasPointerCapture=()=>true;
    await act(async()=>{
      pointer(label,'pointerdown',220,20);
      pointer(label,'pointermove',150,20);
      pointer(label,'lostpointercapture',150,20);
      pointer(gesture,'pointerup',110,20);
    });
    expect(capture).toHaveBeenCalledWith(1);
    expect(subtitle()).toBe('Archived');
    expect(announcement()).toBe('Notes archived');
    await act(async()=>actionButton().click());
    expect(subtitle()).toBe('Active');

    await act(async()=>{
      pointer(label,'pointerdown',220,20);
      pointer(label,'pointermove',150,20);
      pointer(gesture,'lostpointercapture',150,20);
      pointer(gesture,'pointerup',110,20);
    });
    expect(subtitle()).toBe('Active');
    expect(announcement()).toBe('');
  });

  it('runs the same undoable operation from a horizontal swipe and the keyboard menu', async () => {
    const open = vi.fn();
    await act(async () => root.render(<SnackbarProvider><Row onOpen={open} /></SnackbarProvider>));
    const main = host.querySelector<HTMLButtonElement>('.v8-list-main')!;
    const value = main.querySelector('.v8-list-value');
    expect(value?.textContent).toBe('12.50');
    await act(async () => {
      pointer(main, 'pointerdown', 220, 20);
      pointer(main, 'pointermove', 120, 21);
      pointer(main, 'pointerup', 120, 21);
      main.dispatchEvent(new MouseEvent('click', {bubbles: true, detail: 1}));
    });
    expect(open).not.toHaveBeenCalled();
    expect(subtitle()).toBe('Archived');
    expect(announcement()).toBe('Notes archived');
    await act(async () => actionButton().click());
    expect(subtitle()).toBe('Active');

    await act(async () => main.focus());
    expect((await key(main, 'F10', true)).defaultPrevented).toBe(true);
    const menu = host.querySelector('[role="menu"]')!;
    expect(menu.getAttribute('aria-label')).toBe('Actions for Reading notes');
    const rows = Array.from(menu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'));
    expect(rows.map(row => row.textContent)).toEqual(['Open notes', 'Archive', 'Mark done']);
    expect(document.activeElement).toBe(rows[0]);
    await key(rows[0], 'ArrowDown');
    expect(document.activeElement).toBe(rows[1]);
    await act(async () => rows[1].click());
    expect(host.querySelector('[role="menu"]')).toBeNull();
    expect(subtitle()).toBe('Archived');
    expect(announcement()).toBe('Notes archived');
    await act(async () => actionButton().click());
    expect(subtitle()).toBe('Active');
  });

  it('keeps vertical scrolling neutral and offers both swipe directions through the accessible actions button', async () => {
    await act(async () => root.render(<SnackbarProvider><Row onOpen={() => {}} /></SnackbarProvider>));
    const main = host.querySelector<HTMLButtonElement>('.v8-list-main')!;
    await act(async () => {
      pointer(main, 'pointerdown', 20, 10);
      pointer(main, 'pointermove', 95, 120);
      pointer(main, 'pointerup', 95, 120);
    });
    expect(subtitle()).toBe('Active');
    expect(announcement()).toBe('');

    const trigger = host.querySelector<HTMLButtonElement>('[aria-haspopup="menu"]')!;
    expect(trigger.getAttribute('aria-label')).toBe('Actions for Reading notes');
    await act(async () => trigger.click());
    const options = [...host.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')];
    await act(async () => options.find(item => item.textContent === 'Mark done')!.click());
    expect(subtitle()).toBe('Done');
    expect(announcement()).toBe('Notes completed');
    await act(async () => actionButton().click());
    expect(subtitle()).toBe('Active');
  });
});
