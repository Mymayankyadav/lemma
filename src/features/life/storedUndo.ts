import {useIsFetching, useQueryClient, type QueryKey} from '@tanstack/react-query';
import {useRef, useState} from 'react';
import {authGeneration} from '../../data/authBoundary';
import {useSnackbar, type UndoOperation} from '../../ui/v8';
import {useLifePendingWrites} from './pendingWrites';

type Receipt = {undo: () => Promise<void>};

/** Keep the command receipt available while the view refreshes or unmounts. */
export function useLifeStoredUndo(demo: boolean, queryKey: QueryKey) {
  const cache = useQueryClient();
  const snackbar = useSnackbar();
  const refreshing = useIsFetching({queryKey}) > 0;
  const active = useRef(false);
  const [busy, setBusy] = useState(false);
  const pending = useLifePendingWrites(demo);

  function operation(message: string, write: () => Promise<Receipt>, resource = JSON.stringify(queryKey)): UndoOperation {
    const scope = authGeneration();
    const current = () => pending.current() && (demo || scope === authGeneration());
    let receipt: Receipt | undefined;

    async function commit(action: () => Promise<void>) {
      if (!current()) return;
      if (active.current) throw new Error('A change is still being saved.');
      active.current = true;
      setBusy(true);
      try {
        await action();
        if (current()) await cache.cancelQueries({queryKey});
        if (current()) void cache.invalidateQueries({queryKey});
      } finally {
        active.current = false;
        setBusy(false);
      }
    }

    return {
      message,
      apply: () => commit(async () => {
        if (pending.has(resource)) throw new Error('Confirm the earlier change before updating this item.');
        try {receipt = await write();}
        catch (error) {
          pending.remember(error, resource, message, write);
          throw error;
        }
      }),
      revert: () => commit(async () => {await receipt?.undo();}),
      onError: error => {
        if (!current()) return;
        snackbar.show({message: error instanceof Error ? error.message : 'Could not save this change.'});
        void cache.invalidateQueries({queryKey});
      },
    };
  }

  return {busy: busy || refreshing || pending.entries.length > 0, operation};
}
