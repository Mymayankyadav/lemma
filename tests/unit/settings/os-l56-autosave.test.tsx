import {act} from 'react';
import {createRoot, type Root} from 'react-dom/client';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {publishAuth} from '../../../src/data/authBoundary';
import {restoreChangedSettings, settingsValuesEqual, useSettingsAutoSave} from '../../../src/features/settings/v8/useSettingsAutoSave';
import {SnackbarProvider} from '../../../src/ui/v8';

type Value = {time: string; enabled: boolean; limit: number};
const initial: Value = {time: '09:00', enabled: false, limit: 4};
type Persist = (next: Value, previous: Value) => void | Promise<void>;
let host: HTMLDivElement, root: Root, editor: ReturnType<typeof useSettingsAutoSave<Value>>;

function Harness({value, persist}: {value: Value; persist: Persist}) {
  editor = useSettingsAutoSave({value, persist, equal: settingsValuesEqual, restore: restoreChangedSettings});
  return <output>{JSON.stringify(editor.value)}</output>;
}

async function render(value: Value, persist: Persist) {
  await act(async () => root.render(<SnackbarProvider><Harness value={value} persist={persist}/></SnackbarProvider>));
}

function deferred() {
  let resolve!: () => void, reject!: (error: Error) => void;
  const promise = new Promise<void>((success, failure) => {resolve = success;reject = failure;});
  return {promise, resolve, reject};
}

const status = () => host.querySelector('.v8-snackbar-message')?.textContent;
const undo = () => Array.from(host.querySelectorAll('button')).find(button => button.textContent === 'Undo');

beforeEach(() => {
  Object.assign(globalThis, {IS_REACT_ACT_ENVIRONMENT: true});
  publishAuth({id: 'settings-test-owner'});
  window.history.replaceState({}, '', '/lemma/?demo=0');
  host = document.createElement('div');document.body.append(host);root = createRoot(host);
});
afterEach(async () => {await act(async () => root.unmount());host.remove();publishAuth(null);});

describe('OS-L56 settings persistence', () => {
  it('keeps rapid changes visible, awaits each write and ignores delayed props from an earlier write', async () => {
    const first = deferred(), second = deferred();
    const persist = vi.fn<Persist>().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    await render(initial, persist);
    await act(async () => {
      void editor.save(current => ({...current, enabled: true}));
      void editor.save(current => ({...current, limit: 5}));
    });
    expect(editor.value).toEqual({...initial, enabled: true, limit: 5});
    expect(persist).toHaveBeenCalledExactlyOnceWith({...initial, enabled: true}, initial);
    expect(undo()).toBeUndefined();
    await act(async () => first.resolve());
    expect(persist).toHaveBeenNthCalledWith(2, {...initial, enabled: true, limit: 5}, {...initial, enabled: true});
    await act(async () => second.resolve());
    await render({...initial, enabled: true}, persist);
    expect(editor.value).toEqual({...initial, enabled: true, limit: 5});
    expect(status()).toBe('Saved');
    await act(async () => undo()?.click());
    expect(persist).toHaveBeenNthCalledWith(3, {...initial, enabled: true}, {...initial, enabled: true, limit: 5});
    expect(editor.value).toEqual({...initial, enabled: true});
    expect(status()).toBe('Undone');
  });

  it('rebases a queued change after a failed write and keeps the saved value when Undo fails', async () => {
    const first = deferred(), second = deferred();
    const persist = vi.fn<Persist>().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
      .mockRejectedValueOnce(new Error('offline'));
    await render(initial, persist);
    let firstResult!: Promise<boolean>, secondResult!: Promise<boolean>;
    await act(async () => {
      firstResult = editor.save(current => ({...current, enabled: true}));
      secondResult = editor.save(current => ({...current, limit: 7}));
    });
    await act(async () => first.reject(new Error('offline')));
    expect(await firstResult).toBe(false);
    expect(editor.value).toEqual({...initial, limit: 7});
    expect(persist).toHaveBeenNthCalledWith(2, {...initial, limit: 7}, initial);
    expect(status()).toMatch(/Could not save/);
    await act(async () => second.resolve());
    expect(await secondResult).toBe(true);
    await act(async () => undo()?.click());
    expect(editor.value).toEqual({...initial, limit: 7});
    expect(status()).toMatch(/Could not undo/);
  });

  it('preserves an unrelated source update during a save and when undoing it', async () => {
    const write = deferred();
    const persist = vi.fn<Persist>().mockReturnValueOnce(write.promise);
    await render(initial, persist);
    await act(async () => {void editor.save(current => ({...current, enabled: true}));});
    await render({...initial, time: '11:30'}, persist);
    await act(async () => write.resolve());
    expect(editor.value).toEqual({...initial, time: '11:30', enabled: true});
    await act(async () => undo()?.click());
    expect(persist).toHaveBeenNthCalledWith(2, {...initial, time: '11:30'}, {...initial, time: '11:30', enabled: true});
  });

  it('does not start a queued write or publish an old notice after the account changes', async () => {
    const write = deferred();
    const persist = vi.fn<Persist>().mockReturnValueOnce(write.promise);
    await render(initial, persist);
    let queued!: Promise<boolean>;
    await act(async () => {
      void editor.save(current => ({...current, enabled: true}));
      queued = editor.save(current => ({...current, limit: 13}));
    });
    await act(async () => {publishAuth({id: 'another-settings-test-owner'});write.resolve();});
    expect(await queued).toBe(false);
    expect(persist).toHaveBeenCalledTimes(1);
    expect(undo()).toBeUndefined();
  });
});
