import {useEffect, useRef} from 'react';
import {useInfiniteQuery, useQuery, useQueryClient, type InfiniteData, type QueryClient, type QueryKey} from '@tanstack/react-query';
import {authGeneration} from '../../data/authBoundary';
import {
  getLifeMail, getLifeReviewQueue, LIFE_PAGE_SIZE, listActivity, listMail, listNeedsReview, type ActivityGroup, type ActivityItem,
  type LifeReviewQueue, type MailFilter, type MailMessage, type MailRuleKind,
} from '../../data/life/feed';
import {markLifeMailRead} from '../../data/life/mailRead';
import {nextLifeSnooze} from '../../data/life/rowActions';
import {getDemoProfile, getMode} from '../../data/mode';
import {listMemoryProposals} from './memory/memories';
import {listLifeInbox} from './web/collections';

const mailKey = (demo: boolean) => ['life-v8-mail', demo] as const;
const activityKey = (demo: boolean) => ['life-v8-activity', demo] as const;
const detailKey = (demo: boolean) => ['life-v8-mail-message', demo] as const;
const snoozeKey = (demo: boolean) => ['life-v8-next-snooze', demo] as const;
const snoozeQuery = (demo: boolean) => ({queryKey: snoozeKey(demo), queryFn: () => nextLifeSnooze(demo)});

export async function waitForLifeSnoozeCheck(client: QueryClient, demo: boolean) {
  if (demo) return;
  const query = snoozeQuery(demo);
  // Use the same freshness as the observer so a stale feed starts or shares
  // the necessary wake read, even if it refetches first when focus returns.
  const options = client.getQueryState(query.queryKey)?.fetchStatus === 'fetching'
    ? {...query, staleTime: 0} : query;
  await client.fetchQuery(options).catch(() => undefined);
}

export function useLifeMailFeed(demo: boolean, filter: MailFilter, search = '', tags: readonly MailRuleKind[] = []) {
  const client = useQueryClient();
  return useInfiniteQuery({
    queryKey: [...mailKey(demo), filter, search, ...(tags.length ? [tags] : [])], initialPageParam: 0,
    queryFn: async ({pageParam}) => {
      await waitForLifeSnoozeCheck(client, demo);
      return tags.length ? listMail(demo, filter, pageParam, true, search, tags)
        : listMail(demo, filter, pageParam, true, search);
    },
    getNextPageParam: nextPage,
  });
}

export function useLifeActivityFeed(demo: boolean, zone: string, group: ActivityGroup, enabled: boolean) {
  const client = useQueryClient();
  return useInfiniteQuery({
    queryKey: [...activityKey(demo), zone, group], initialPageParam: 0, enabled,
    queryFn: async ({pageParam}) => {
      await waitForLifeSnoozeCheck(client, demo);
      return listActivity(demo, group, pageParam, zone, true);
    },
    getNextPageParam: nextPage,
  });
}

function nextPage(last: unknown[], _pages: unknown[][], offset: number) {
  return last.length > LIFE_PAGE_SIZE ? offset + LIFE_PAGE_SIZE : undefined;
}

export function useLifeMailMessage(demo: boolean, id: string) {
  const client = useQueryClient();
  return useQuery({
    queryKey: [...detailKey(demo), id],
    queryFn: async () => {
      await waitForLifeSnoozeCheck(client, demo);
      return getLifeMail(demo, id);
    },
    initialData: () => client.getQueriesData<InfiniteData<MailMessage[]>>({queryKey: mailKey(demo)})
      .flatMap(([, data]) => visibleLifeRows(data)).find(row => row.id === id),
    initialDataUpdatedAt: 0,
  });
}

export async function markLifeMailOpened(client: QueryClient, demo: boolean, id: string) {
  const generation = authGeneration(), profile = getDemoProfile();
  const sameAccount = () => demo ? getMode() === 'demo' && getDemoProfile() === profile
    : getMode() === 'live' && authGeneration() === generation;
  await markLifeMailRead(demo, id);
  if (!sameAccount()) return;
  const list = mailKey(demo), detail = [...detailKey(demo), id] as const;
  await Promise.all([client.cancelQueries({queryKey: list}), client.cancelQueries({queryKey: detail})]);
  if (!sameAccount()) return;
  for (const [key, cache] of client.getQueriesData<InfiniteData<MailMessage[]>>({queryKey: list})) {
    if (!cache?.pages.some(page => page.some(row => row.id === id && row.unread))) continue;
    const pages = key[2] === 'Unread'
      ? cache.pages.map(page => page.filter(row => row.id !== id))
      : cache.pages.map(page => page.map(row => row.id === id ? {...row, unread: false} : row));
    client.setQueryData(key, {...cache, pages});
  }
  client.setQueryData<MailMessage | null>(detail, row => row?.unread ? {...row, unread: false} : row);
  await client.invalidateQueries({queryKey: list});
}

export function useLifeNeedsReview(demo: boolean) {
  return useQuery({
    queryKey: ['life-needs-review', demo],
    queryFn: async () => {
      if (!demo) return listNeedsReview(false);
      const [collections, memory] = await Promise.all([listLifeInbox(true, ['collection'], 0), listMemoryProposals(true)]);
      return [
        ...collections.map(({id, title}) => ({id, title, kind: 'collection'})),
        ...memory.map(({id, title}) => ({id, title, kind: 'memory'})),
      ];
    },
  });
}

export function useLifeReviewQueue(demo: boolean) {
  return useQuery<LifeReviewQueue>({
    queryKey: ['life-needs-review', demo, 'v8'],
    queryFn: async () => {
      if (!demo) return getLifeReviewQueue();
      const [collections, memory] = await Promise.all([listLifeInbox(true, ['collection'], 0), listMemoryProposals(true)]);
      return {memoryCount: memory.length, collectionCount: collections.length, otherCount: 0, items: [
        ...collections.map(({id, title}) => ({id, title, kind: 'collection'})),
        ...memory.map(({id, title}) => ({id, title, kind: 'memory'})),
      ]};
    },
  });
}

export function visibleLifeRows<T extends {id: string}>(data: InfiniteData<T[]> | undefined): T[] {
  const rows = new Map<string, T>();
  for (const page of data?.pages ?? []) {
    for (const row of page.slice(0, LIFE_PAGE_SIZE)) rows.set(row.id, row);
  }
  return [...rows.values()];
}

async function refreshLifeRows(client: QueryClient, demo: boolean) {
  const queries = [mailKey(demo), activityKey(demo), detailKey(demo), ['life-web-results', demo], ['life-brief-v8', demo]];
  // An in-flight feed can still be carrying a snapshot from before the wake.
  await Promise.all(queries.map(queryKey => client.cancelQueries({queryKey})));
  await Promise.all(queries.map(queryKey => client.invalidateQueries({queryKey})));
}

export async function refreshLifeFeeds(client: QueryClient, demo: boolean) {
  await client.invalidateQueries({queryKey: snoozeKey(demo)});
  await refreshLifeRows(client, demo);
}

export async function cancelLifeReads(client: QueryClient, demo: boolean, kind: 'mail' | 'activity') {
  await Promise.all((kind === 'mail' ? [mailKey(demo), detailKey(demo)] : [activityKey(demo)])
    .map(queryKey => client.cancelQueries({queryKey})));
}

export function useLifeSnoozeWake(demo: boolean) {
  const client = useQueryClient();
  const snooze = useQuery(snoozeQuery(demo));
  const {data} = snooze;
  const previousWake = useRef<string | null>(null);
  useEffect(() => {
    const wake = data ? Date.parse(data) : NaN;
    const previous = previousWake.current;
    if (data !== undefined) previousWake.current = data;
    // A background refetch can acknowledge the wake before our timer runs.
    // Read the feeds again after that acknowledgment to release the due rows.
    if (previous && (data === null || wake > Date.parse(previous))) {
      void refreshLifeRows(client, demo);
    }
    if (!Number.isFinite(wake)) return;
    let timer: number;
    let disposed = false;
    let refreshing = false;
    function check() {
      window.clearTimeout(timer);
      if (disposed || refreshing) return;
      const remaining = wake - Date.now();
      if (remaining > 0) {
        timer = window.setTimeout(check, Math.min(remaining, 2_147_000_000));
        return;
      }
      refreshing = true;
      const queryKey = snoozeKey(demo);
      void client.invalidateQueries({queryKey}, {cancelRefetch: false}).catch(() => undefined).finally(() => {
        refreshing = false;
        // PostgreSQL decides when a snooze is due. A browser clock ahead of
        // the server can receive the identical wake timestamp on this read;
        // retry until the server acknowledges it instead of relying on a
        // structurally unchanged query value to re-run this effect.
        if (!disposed && client.getQueryData(queryKey) === data) {
          timer = window.setTimeout(check, 1_500);
        }
      });
    }
    check();
    document.addEventListener('visibilitychange', check);
    return () => {
      disposed = true;
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', check);
    };
  }, [client, demo, data]);
  return snooze;
}

type FeedRow = ActivityItem | MailMessage;
type IndexData = InfiniteData<FeedRow[], number>;
type RemovedRow = {query: QueryKey; page: number; index: number; row: FeedRow};

/** Keep the previous row for Undo while allowing unrelated rows to change. */
export function hideLifeCachedRow(client: QueryClient, demo: boolean, kind: 'mail' | 'activity', id: string) {
  const key = kind === 'mail' ? mailKey(demo) : activityKey(demo);
  const detail = [...detailKey(demo), id] as const;
  void client.cancelQueries({queryKey: key});
  if (kind === 'mail') void client.cancelQueries({queryKey: detail});
  const cachedDetails = kind === 'mail' ? client.getQueryData<MailMessage | null>(detail) : undefined;
  const removed: RemovedRow[] = [];
  for (const [query, data] of client.getQueriesData<IndexData>({queryKey: key})) {
    if (!data) continue;
    const pages = data.pages.map((page, pageIndex) => {
      const index = page.findIndex(row => row.id === id);
      if (index < 0) return page;
      removed.push({query, page: data.pageParams[pageIndex], index, row: page[index]});
      return page.filter(row => row.id !== id);
    });
    if (pages.some((page, index) => page !== data.pages[index])) client.setQueryData(query, {...data, pages});
  }
  if (cachedDetails) client.setQueryData(detail, null);

  return () => {
    for (const entry of removed) client.setQueryData<IndexData>(entry.query, current => {
      if (!current) return current;
      const pageIndex = current.pageParams.indexOf(entry.page);
      const page = current.pages[pageIndex];
      if (!page || page.some(row => row.id === id)) return current;
      const pages = current.pages.slice();
      pages[pageIndex] = [...page.slice(0, entry.index), entry.row, ...page.slice(entry.index)];
      return {...current, pages};
    });
    if (cachedDetails && client.getQueryData(detail) === null) {
      client.setQueryData(detail, cachedDetails);
    }
  };
}
