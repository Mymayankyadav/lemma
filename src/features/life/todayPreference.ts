import {QueryClientContext, type QueryClient} from '@tanstack/react-query';
import {useContext, useLayoutEffect, useSyncExternalStore} from 'react';
import {authGeneration, authOwner, onAccountChange} from '../../data/authBoundary';
import {lifeTodayRows, type LifeTodaySummary} from '../../data/life/today';
import type {HomeSummary} from '../../data/types';
import {isFlagOn} from '../../flags';

const KEY = 'lemma.life.hide-on-today';
const changed = new EventTarget();
let fallback = false;

function isHidden() {
  try { return localStorage.getItem(KEY) === '1'; }
  catch { return fallback; }
}

export function setHideLifeOnToday(hide: boolean) {
  fallback = hide;
  try { localStorage.setItem(KEY, hide ? '1' : '0'); } catch { /* Retain this visit’s choice. */ }
  changed.dispatchEvent(new Event('change'));
}

function subscribe(notify: () => void) {
  changed.addEventListener('change', notify);
  window.addEventListener('storage', notify);
  return () => {
    changed.removeEventListener('change', notify);
    window.removeEventListener('storage', notify);
  };
}

// A refetch can restore its prior snapshot on cancellation. Resolve the flag
// when Today reads the rows so that snapshot also works after a flag change.
class LifeHighlights implements LifeTodaySummary {
  readonly #snapshot: LifeTodaySummary;
  readonly #canFollow: () => boolean;

  constructor(snapshot: LifeTodaySummary, canFollow: () => boolean) {
    this.#snapshot = snapshot;
    this.#canFollow = canFollow;
  }
  get rows() {return lifeTodayRows(this.#snapshot, this.#canFollow());}
  get followed_delivery() {return this.#snapshot.followed_delivery;}
  toJSON() {return this.#snapshot;}
}

function projectFollowedDelivery(client: QueryClient, owner: string, generation: number) {
  const cache = client.getQueryCache();
  const key = ['home', 'workspace', owner, generation] as const;
  const canFollow = () => authOwner() === owner && authGeneration() === generation && isFlagOn('v8Look');

  function project() {
    if (!canFollow()) return;
    const query = cache.find<HomeSummary>({queryKey: key, exact: true});
    if (!query?.isActive()) return;
    const home = query.state.data;
    const life = home?.life;
    if (!home || !life?.followed_delivery || life instanceof LifeHighlights) return;
    // The active Today query is in memory. The separate Home cache used for
    // other routes and offline snapshots retains its original response.
    query.setState({data: {...home, life: new LifeHighlights(life, canFollow)}});
  }

  const unwatch = cache.subscribe(event => {
    if (event.type !== 'updated' && event.type !== 'observerAdded') return;
    const queryKey = event.query.queryKey;
    if (queryKey.length === key.length && key.every((part, index) => part === queryKey[index])) project();
  });
  project();
  return unwatch;
}

export function useHideLifeOnToday() {
  const hidden = useSyncExternalStore(subscribe, isHidden, () => false);
  const client = useContext(QueryClientContext);
  const generation = useSyncExternalStore(onAccountChange, authGeneration, authGeneration);
  const owner = authOwner();
  const showFollowed = !hidden && isFlagOn('life') && isFlagOn('v8Look');
  useLayoutEffect(() => {
    if (client && owner && showFollowed) return projectFollowedDelivery(client, owner, generation);
  }, [client, generation, owner, showFollowed]);
  return hidden;
}
