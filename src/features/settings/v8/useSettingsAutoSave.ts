import {useLayoutEffect, useRef, useState} from 'react';
import {authGeneration} from '../../../data/authBoundary';
import {getDemoProfile, getMode} from '../../../data/mode';
import {useSnackbar, useUndo} from '../../../ui/v8';

type Change<T> = T | ((current: T) => T);
type Restore<T> = (current: T, previous: T, saved: T) => T;

interface AutoSaveOptions<T> {
  value: T;
  persist: (next: T, previous: T) => void | Promise<void>;
  equal?: (a: T, b: T) => boolean;
  restore?: Restore<T>;
}

interface Edit<T> {
  change: (current: T) => T;
  undo: boolean;
  scope: string;
  finish: (success: boolean) => void;
}

function settingsScope() {
  return getMode() === 'demo' ? `demo:${getDemoProfile()}` : `account:${authGeneration()}`;
}

/** Keep control values responsive while writes run in order. Rebase queued edits after a failed write. */
export function useSettingsAutoSave<T>({value, persist, equal = Object.is, restore}: AutoSaveOptions<T>) {
  const snackbar = useSnackbar();
  const announceUndo = useUndo();
  const [view, setView] = useState({value, pending: false});
  const scope = settingsScope();
  const ref = useRef({source: value, committed: value, scope, mounted: false, queue: [] as Edit<T>[], echoes: [] as T[]});
  const latest = useRef({persist, equal, restore, snackbar, announceUndo});
  latest.current = {persist, equal, restore, snackbar, announceUndo};

  function publish() {
    const state = ref.current;
    if (!state.mounted) return;
    const next = state.queue.reduce((current, edit) => edit.change(current), state.committed);
    setView({value: next, pending: state.queue.length > 0});
  }

  useLayoutEffect(() => {
    ref.current.mounted = true;
    return () => { ref.current.mounted = false; };
  }, []);

  useLayoutEffect(() => {
    const state = ref.current;
    if (state.scope !== scope) {
      state.scope = scope;
      state.source = state.committed = value;
      state.queue.splice(0).forEach(edit => edit.finish(false));
      state.echoes = [];
      publish();
      return;
    }
    if (equal(value, state.source)) return;
    state.source = value;
    if (equal(value, state.committed)) state.echoes = [];
    if (state.queue.length || state.echoes.some(earlier => equal(earlier, value))) return;
    state.echoes = [];
    state.committed = value;
    publish();
  });

  function enqueue(change: (current: T) => T, undo: boolean, editScope: string) {
    const state = ref.current;
    if (state.scope !== editScope || settingsScope() !== editScope) return Promise.resolve(false);
    const displayed = state.queue.reduce((current, edit) => edit.change(current), state.committed);
    if (latest.current.equal(change(displayed), displayed)) return Promise.resolve(true);
    if (!undo) latest.current.snackbar.dismiss();
    return new Promise<boolean>(finish => {
      const idle = state.queue.length === 0;
      state.queue.push({change, undo, scope: editScope, finish});
      publish();
      if (idle) void drain();
    });
  }

  async function drain() {
    const state = ref.current;
    while (state.queue.length) {
      const edit = state.queue[0];
      const previous = state.committed;
      const sourceAtStart = state.source;
      const {persist, equal, restore, snackbar, announceUndo} = latest.current;
      const hasNewSource = () => !equal(state.source, sourceAtStart) && !state.echoes.some(earlier => equal(earlier, state.source));
      let success = false;
      try {
        if (settingsScope() !== edit.scope) break;
        const saved = edit.change(previous);
        if (!equal(saved, previous)) {
          await persist(saved, previous);
          if (state.queue[0] !== edit || settingsScope() !== edit.scope) break;
          state.committed = restore && hasNewSource() ? restore(state.source, saved, previous) : saved;
          // Invalidations can deliver an earlier write after a newer optimistic value is visible.
          state.echoes = equal(state.source, state.committed) ? [] : [...state.echoes.slice(-31), previous];
          if (edit.undo) snackbar.show({message: 'Undone'});
          else if (state.queue.length === 1) announceUndo({
            message: 'Saved',
            apply: () => {},
            revert: async () => {
              await enqueue(current => restore ? restore(current, previous, saved) :
                equal(current, saved) ? previous : current, true, edit.scope);
            },
          });
        }
        success = true;
      } catch (error) {
        if (settingsScope() === edit.scope) {
          if (hasNewSource()) state.committed = state.source;
          snackbar.show({message: error instanceof SettingsSaveError ? error.message :
            edit.undo ? 'Could not undo the change. Try again.' : 'Could not save the change. Try again.'});
        }
      } finally {
        // An account switch can already have removed this edit and started a new queue.
        if (state.queue[0] === edit) {
          state.queue.shift();
          edit.finish(success);
          publish();
        }
      }
      if (settingsScope() !== edit.scope) break;
    }
    const first = state.queue[0];
    if (first && first.scope !== settingsScope()) {
      state.queue.splice(0).forEach(edit => edit.finish(false));
      publish();
    }
  }

  return {
    ...view,
    save: (next: Change<T>) => enqueue(typeof next === 'function' ? next as (current: T) => T : () => next, false, scope),
  };
}

/** A deliberately user-facing validation or conflict error. */
export class SettingsSaveError extends Error {}

export function settingsValuesEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (Array.isArray(a) || Array.isArray(b)) {
    return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((item, i) => settingsValuesEqual(item, b[i]));
  }
  if (!settingsRecord(a) || !settingsRecord(b)) return false;
  return Object.keys(a).length === Object.keys(b).length &&
    Object.keys(a).every(key => Object.hasOwn(b, key) && settingsValuesEqual(a[key], b[key]));
}

function settingsRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** Undo only the changed JSON fields, provided each still holds the saved value. */
export function restoreChangedSettings<T>(current: T, previous: T, saved: T): T {
  if (settingsValuesEqual(previous, saved)) return current;
  if (settingsRecord(current) && settingsRecord(previous) && settingsRecord(saved)) {
    const next: Record<string, unknown> = {...current};
    for (const key of new Set([...Object.keys(previous), ...Object.keys(saved)])) {
      const restored = restoreChangedSettings(current[key], previous[key], saved[key]);
      if (restored === undefined) delete next[key];
      else next[key] = restored;
    }
    return next as T;
  }
  return settingsValuesEqual(current, saved) ? previous : current;
}
