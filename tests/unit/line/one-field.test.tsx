import {act} from 'react';
import {createRoot, type Root} from 'react-dom/client';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {OneField, type OneFieldProps} from '../../../src/ui/line';

(globalThis as {IS_REACT_ACT_ENVIRONMENT?: boolean}).IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement, root: Root;
beforeEach(() => { host = document.createElement('div'); document.body.append(host); root = createRoot(host); });
afterEach(() => { act(() => root.unmount()); host.remove(); });
function open(props: Partial<OneFieldProps> = {}) {
  const onSave = vi.fn(), onClose = vi.fn();
  act(() => root.render(<>
    <aside data-part="frame"><button>Write one line</button></aside>
    <OneField title="Name" value="Old" note="A short name" hint="Name of the goal" max={10}
      onSave={onSave} onClose={onClose} {...props}/>
  </>));
  const input = host.querySelector<HTMLInputElement | HTMLTextAreaElement>('.ln-one-input')!;
  const save = host.querySelector<HTMLButtonElement>('.ln-button')!;
  function type(value: string) {
    act(() => {
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), 'value')!.set!.call(input, value);
      input.dispatchEvent(new Event('input', {bubbles: true}));
    });
  }
  function key(key: string, shiftKey = false) {
    act(() => { input.dispatchEvent(new KeyboardEvent('keydown', {bubbles: true, cancelable: true, key, shiftKey})); });
  }
  return {input, save, onSave, onClose, type, key};
}

describe('a single field on the page’s own sheet', () => {
  it('selects the original text, removes the bar from the focus order and saves a changed value', () => {
    const {input, save, type, onSave, key} = open();
    expect(document.activeElement).toBe(input);
    expect([input.selectionStart, input.selectionEnd]).toEqual([0, 3]);
    expect(save.disabled).toBe(true);
    expect(host.querySelector('aside[inert][aria-hidden=true]')).not.toBeNull();
    key('Tab');
    expect(document.activeElement).not.toBe(host.querySelector('aside button'));
    type('  New  ');
    expect(save.disabled).toBe(false);
    act(() => save.click());
    expect(onSave).toHaveBeenCalledWith('New');
  });

  it('saves on Enter only when the trimmed text is allowed', () => {
    const {type, save, key, onSave} = open();
    for (const invalid of ['  ', 'Old ', 'Longer than ten']) {
      type(invalid);
      expect(save.disabled).toBe(true);
      key('Enter');
    }
    expect(onSave).not.toHaveBeenCalled();
    type('Okay');
    key('Enter');
    expect(onSave.mock.calls).toEqual([['Okay']]);
  });

  it('closes an unchanged sheet with Escape and asks before discarding a change', () => {
    const {key, type, onClose, onSave} = open();
    key('Escape');
    expect(onClose).toHaveBeenCalledTimes(1);
    type('Edited');
    key('Escape');
    expect(host.textContent).toContain('Discard changes?');
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onSave).not.toHaveBeenCalled();
  });

  it('allows clearing only when requested and reserves Shift+Enter for longer notes', () => {
    const {key, type, input, onSave} = open({allowEmpty: true, multiline: true, note: 'Can be empty.'});
    expect(input.tagName).toBe('TEXTAREA');
    type('');
    key('Enter', true);
    expect(onSave).not.toHaveBeenCalled();
    key('Enter');
    expect(onSave).toHaveBeenCalledWith('');
  });
});
