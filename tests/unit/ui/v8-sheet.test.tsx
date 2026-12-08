import {act, useState} from 'react';
import {createRoot, type Root} from 'react-dom/client';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {closeTopLayer} from '../../../src/platform/links';
import {Sheet, type SheetDetent} from '../../../src/ui/v8';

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

function SheetCase({initialDetent, onClose}: {initialDetent?: SheetDetent; onClose?: () => void}) {
  const [open, setOpen] = useState(false);
  return <>
    <button onClick={() => setOpen(true)}>Edit note</button>
    <Sheet open={open} title="Edit note" initialDetent={initialDetent} onClose={() => {
      onClose?.();
      setOpen(false);
    }} primary={{label: 'Save', onClick: () => setOpen(false)}}>
      <label>Note<input /></label>
      <button disabled>Replace note</button>
    </Sheet>
  </>;
}

async function openSheet() {
  const trigger = host.querySelector('button')!;
  await act(async () => {
    trigger.focus();
    trigger.click();
  });
  return {trigger, dialog: host.querySelector('dialog')!};
}

async function key(target: Element, key: string, shiftKey = false) {
  const event = new KeyboardEvent('keydown', {key, shiftKey, bubbles: true, cancelable: true});
  await act(async () => {target.dispatchEvent(event);});
  return event;
}

function pointer(target: Element, type: string, clientY: number) {
  target.dispatchEvent(new PointerEvent(type, {clientY, pointerId: 1, pointerType: 'touch', isPrimary: true, bubbles: true}));
}

describe('v8 Sheet', () => {
  it('keeps a touch drag when implicit capture transfers from the handle mark to its button',async()=>{
    await act(async()=>root.render(<SheetCase initialDetent="peek"/>));
    const {dialog}=await openSheet();
    const handle=dialog.querySelector('button')!,mark=handle.querySelector('span')!;
    const capture=vi.fn();
    handle.setPointerCapture=capture;
    await act(async()=>{
      pointer(mark,'pointerdown',650);
      pointer(mark,'lostpointercapture',650);
      pointer(handle,'pointermove',550);
      pointer(handle,'pointerup',550);
    });
    expect(capture).toHaveBeenCalledWith(1);
    expect(dialog.dataset.v8Detent).toBe('half');
    await act(async()=>{
      pointer(mark,'pointerdown',650);
      pointer(handle,'lostpointercapture',650);
      pointer(handle,'pointerup',550);
    });
    expect(dialog.dataset.v8Detent).toBe('half');
  });

  it('starts at the labelled title, traps Tab in both directions and returns focus after Escape', async () => {
    const onClose = vi.fn();
    await act(async () => root.render(<SheetCase onClose={onClose} />));
    const {trigger, dialog} = await openSheet();
    const heading = dialog.querySelector('h2')!;
    const handle = dialog.querySelector('button')!;
    const save = dialog.querySelector<HTMLButtonElement>('.v8-primary')!;
    expect(dialog.open).toBe(true);
    expect(dialog.getAttribute('aria-labelledby')).toBe(heading.id);
    expect(document.activeElement).toBe(heading);
    expect((await key(heading, 'Tab')).defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(handle);
    expect((await key(handle, 'Tab', true)).defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(save);
    expect((await key(save, 'Tab')).defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(handle);
    expect((await key(handle, 'Escape')).defaultPrevented).toBe(true);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(host.querySelector('dialog')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('routes Back to the open sheet and uses the same launcher after Cancel', async () => {
    const onClose = vi.fn();
    await act(async () => root.render(<SheetCase onClose={onClose} />));
    const {trigger} = await openSheet();
    expect(document.body.style.overflow).toBe('hidden');
    await act(async () => expect(closeTopLayer()).toBe(true));
    expect(host.querySelector('dialog')).toBeNull();
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(trigger);
    expect(document.body.style.overflow).toBe('');

    const {dialog} = await openSheet();
    const footer = dialog.querySelector('footer')!;
    expect([...footer.querySelectorAll('button')].map(button => button.textContent)).toEqual(['Cancel', 'Save']);
    await act(async () => footer.querySelector('button')!.click());
    expect(onClose).toHaveBeenCalledTimes(2);
    expect(document.activeElement).toBe(trigger);
  });

  it('moves among Peek, Half and Full by keyboard or the drag handle', async () => {
    await act(async () => root.render(<SheetCase initialDetent="peek" />));
    const {dialog} = await openSheet();
    const handle = dialog.querySelector('button')!;
    expect(dialog.dataset.v8Detent).toBe('peek');
    expect((await key(handle, 'ArrowUp')).defaultPrevented).toBe(true);
    expect(dialog.dataset.v8Detent).toBe('half');
    expect(handle.getAttribute('aria-label')).toBe('Sheet size, Half');

    await act(async () => {
      pointer(handle, 'pointerdown', 650);
      pointer(handle, 'pointermove', 550);
      pointer(handle, 'pointerup', 550);
      handle.dispatchEvent(new MouseEvent('click', {bubbles: true, detail: 1}));
    });
    expect(dialog.dataset.v8Detent).toBe('full');
    expect(handle.getAttribute('aria-label')).toBe('Sheet size, Full');
    await key(handle, 'ArrowDown');
    expect(dialog.dataset.v8Detent).toBe('half');
    await key(handle, 'Home');
    expect(dialog.dataset.v8Detent).toBe('peek');
  });
});
