import {useQuery, useQueryClient, type QueryClient} from '@tanstack/react-query';
import {useSyncExternalStore} from 'react';
import {authGeneration, onAccountChange} from '../../data/authBoundary';
import {LifeUnconfirmedCommand} from '../../data/life/lifeCommands';
import type {LifeActionReceipt} from '../../data/life/rowActions';
import {getDemoProfile, getMode} from '../../data/mode';
import {useSnackbar} from '../../ui/v8';

type PendingWrite = {
  id: string;
  message: string;
  retry: () => Promise<LifeActionReceipt>;
  receipt?: LifeActionReceipt;
  working?: boolean;
  error?: string;
};

const owner = (demo: boolean) => demo ? `demo:${getDemoProfile()}` : `live:${authGeneration()}`;

async function refresh(client: QueryClient) {
  const predicate = ({queryKey}: {queryKey: readonly unknown[]}) => {
    const key = queryKey[0];
    return typeof key === 'string' && ((key.startsWith('life-') && key !== 'life-unconfirmed') ||
      ['calendar', 'calendar-ranges', 'calendar-dues', 'home'].includes(key));
  };
  await client.cancelQueries({predicate});
  await client.invalidateQueries({predicate});
}

/** Ephemeral, owner-scoped recovery survives Life route unmounts, never browser storage. */
export function useLifePendingWrites(demo: boolean) {
  useSyncExternalStore(onAccountChange, authGeneration, authGeneration);
  const client = useQueryClient();
  const identity = owner(demo);
  const queryKey = ['life-unconfirmed', identity] as const;
  const query = useQuery<PendingWrite[]>({queryKey, queryFn: () => [], initialData: [], enabled: false,
    gcTime: Infinity, meta: {persist: false}});
  const current = () => getMode() === (demo ? 'demo' : 'live') && owner(demo) === identity;
  const entries = query.data ?? [];
  const update = (id: string, value: Partial<PendingWrite> | null) => {
    if (!current()) return;
    client.setQueryData<PendingWrite[]>(queryKey, previous => (previous ?? []).flatMap(entry =>
      entry.id !== id ? [entry] : value ? [{...entry, ...value}] : []));
  };
  return {
    entries, current, update,
    begin: (id: string) => {
      if (!current()) return;
      const entry = client.getQueryData<PendingWrite[]>(queryKey)?.find(value => value.id === id);
      if (!entry || entry.working) return;
      update(id, {working: true, error: undefined});
      return entry;
    },
    has: (id: string) => (client.getQueryData<PendingWrite[]>(queryKey) ?? []).some(entry => entry.id === id),
    remember: (error: unknown, id: string, message: string, retry: () => Promise<LifeActionReceipt>) => {
      if (!(error instanceof LifeUnconfirmedCommand) || !current()) return false;
      client.setQueryData<PendingWrite[]>(queryKey, previous => [
        ...(previous ?? []).filter(entry => entry.id !== id), {id, message, retry},
      ]);
      return true;
    },
    refresh: () => current() ? refresh(client) : Promise.resolve(),
  };
}

export function LifePendingWrites() {
  const pending = useLifePendingWrites(getMode() === 'demo');
  const snackbar = useSnackbar();

  async function recover(entry: PendingWrite, undo = false) {
    const active = pending.begin(entry.id);
    if (!active) return;
    entry = active;
    try {
      if (undo) {
        await entry.receipt!.undo();
        if (!pending.current()) return;
        pending.update(entry.id, null);
        snackbar.show({message: 'Change undone'});
      } else {
        const receipt = await entry.retry();
        if (!pending.current()) return;
        entry = {...entry, receipt};
        // Keep the recovered receipt visible even if this route unmounts.
        pending.update(entry.id, {receipt, working: false});
        snackbar.show({message: entry.message, action: {label: 'Undo', onClick: () => {
          void recover({...entry, receipt, working: false}, true);
        }}});
      }
      await pending.refresh();
    } catch (error) {
      if (!pending.current()) return;
      const message = error instanceof Error ? error.message : 'Could not confirm this change.';
      if (undo || entry.receipt || error instanceof LifeUnconfirmedCommand) {
        pending.update(entry.id, {working: false, error: message});
      } else {
        // A definitive rejection cannot become a receipt by retrying forever.
        // Release only this resource and read its current state from the server.
        pending.update(entry.id, null);
        snackbar.show({message});
        await pending.refresh();
      }
    }
  }

  if (!pending.entries.length) return null;
  return <section className="life-v8-group" aria-label="Changes awaiting confirmation">
    {pending.entries.map(entry => <div key={entry.id} className="life-v8-card" role="status">
      <p>{entry.receipt ? entry.message : `Awaiting confirmation: ${entry.message}`}</p>
      {entry.error && <p>{entry.error}</p>}
      <div className="life-controls">
        <button type="button" className="v8-control v8-action-button" disabled={entry.working || navigator.onLine === false}
          onClick={() => {void recover(entry, !!entry.receipt);}}>
          {entry.working ? 'Checking…' : entry.receipt ? 'Undo confirmed change' : 'Retry confirmation'}
        </button>
        {entry.receipt && <button type="button" className="v8-control v8-action-button" disabled={entry.working}
          onClick={() => pending.update(entry.id, null)}>Keep change</button>}
      </div>
    </div>)}
  </section>;
}
