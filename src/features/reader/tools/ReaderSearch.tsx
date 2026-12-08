import {useEffect, useId, useMemo, useState, useSyncExternalStore, type RefObject} from 'react';
import {skipToken, useInfiniteQuery, useQuery, useQueryClient} from '@tanstack/react-query';
import {ChevronDown, ChevronUp, X} from 'lucide-react';
import {subscribeDeviceSession} from '../../../data/deviceSession';
import {Banner, IconButton, Sheet} from '../../../ui/v8';
import type {SectionContent} from '../shared/readingContent';
import {LAYER_TITLE, type ReaderBook, type ReadingLayer} from '../shared/readingModel';
import {readerFindPage, readerSearchOwner, readerSearchPage, searchOriginalBooks} from './readerSearchApi';
import {
  groupSearchHits, localSearchLabels, rankedSearchHits, readerSearchHitKey, SEARCH_PAGE_SIZE, SEARCH_QUERY_LIMIT,
  type ReaderFindSession, type ReaderSearchHit,
} from './search';
import {mountedFindHits, SearchText} from './ReaderSearchHighlight';

type Scope = 'book' | 'library';
type OriginalMatches = {key: string; hits: ReaderSearchHit[]; pending: boolean; partial: boolean};
type Props = {
  book: ReaderBook;
  ownerId?: string;
  sourceVersion?: number;
  sectionId: string;
  content?: SectionContent;
  onVisit: (hit: ReaderSearchHit, query: string) => void;
};

function useOriginalMatches(owner: string | null, book: string, query: string, scope: Scope, sourceVersion?: number) {
  const key = JSON.stringify([owner, book, query, scope, sourceVersion]);
  const [data, setData] = useState<OriginalMatches>();
  useEffect(() => {
    if (!owner || !query) return;
    const controller = new AbortController();
    setData({key, hits: [], pending: true, partial: false});
    const finish = (partial: boolean) => {
      if (!controller.signal.aborted) setData(previous =>
        previous?.key === key ? {...previous, pending: false, partial} : previous);
    };
    void searchOriginalBooks(owner, book, query, scope === 'library', controller.signal, hits => {
      if (!controller.signal.aborted) setData(previous =>
        previous?.key === key ? {...previous, hits: [...previous.hits, ...hits]} : previous);
    }).then(finish, () => finish(true));
    return () => controller.abort();
  }, [key, owner, book, query, scope]);
  return data?.key === key ? data : undefined;
}

function resultSource(hit: ReaderSearchHit) {
  if (hit.kind === 'label') return 'Jump to label';
  if (hit.kind === 'page') return 'Original · Page ' + hit.page;
  if (hit.kind === 'answer') return 'Saved answer';
  return LAYER_TITLE[hit.layer];
}

function useIndexedMatches(owner: string | null, searchedBook: string | null, query: string, sourceVersion?: number, retained = false) {
  return useInfiniteQuery({
    queryKey: [retained ? 'reader-find-index' : 'reader-search', owner, searchedBook, query, sourceVersion],
    enabled: Boolean(owner && query),
    initialPageParam: 0,
    queryFn: ({pageParam, signal}) => (retained ? readerFindPage : readerSearchPage)(owner!, query, searchedBook, pageParam, signal),
    getNextPageParam: last => last.nextOffset ?? undefined,
    retry: false,
    gcTime: retained ? 60_000 : 0,
    staleTime: retained ? 30_000 : 0,
    refetchOnWindowFocus: false,
  });
}

export default function ReaderSearch({book, ownerId, sourceVersion, sectionId, content, onVisit}: Props) {
  const field = useId();
  const [input, setInput] = useState('');
  const [submitted, setSubmitted] = useState('');
  const [scope, setScope] = useState<Scope>('book');
  const [originalLimit, setOriginalLimit] = useState(SEARCH_PAGE_SIZE);
  const currentOwner = useSyncExternalStore(subscribeDeviceSession, readerSearchOwner, () => null);
  const owner = !ownerId || ownerId === currentOwner ? currentOwner : null;
  const trimmed = input.trim();
  const query = trimmed === submitted ? trimmed : '';
  useEffect(() => {
    const timer = window.setTimeout(() => setSubmitted(trimmed), 250);
    return () => window.clearTimeout(timer);
  }, [trimmed]);

  const local = useMemo(() => owner && query ? localSearchLabels(book, sectionId, content, query) : [],
    [owner, book, sectionId, content, query]);
  const originals = useOriginalMatches(owner, book.id, query, scope, sourceVersion);
  useEffect(() => setOriginalLimit(SEARCH_PAGE_SIZE), [query, scope]);
  const searchedBook = scope === 'book' ? book.id : null;
  const results = useIndexedMatches(owner, searchedBook, query, sourceVersion);
  const originalHits = rankedSearchHits(originals?.hits ?? []);
  const groups = owner ? groupSearchHits([...local, ...originalHits.slice(0, originalLimit), ...(results.data?.pages.flatMap(page => page.hits) ?? [])]) : [];
  const waiting = !!trimmed && (!query || results.isFetching && !results.isFetchingNextPage || !!originals?.pending);

  return <div className="reader-search-tools">
    <form role="search" className="reader-search-form" onSubmit={event => {
      event.preventDefault();
      setSubmitted(trimmed);
      if (query && results.isError) void results.refetch();
    }}>
      <label htmlFor={field}>Search reader</label>
      <div>
        <input id={field} type="search" autoFocus value={input} maxLength={SEARCH_QUERY_LIMIT}
          placeholder="Words, labels or TeX" onChange={event => setInput(event.target.value)}/>
        <button type="submit" className="reader-control" disabled={!trimmed}>Search</button>
      </div>
    </form>
    <div className="reader-search-scopes" role="group" aria-label="Search scope">
      <button type="button" className="reader-control" aria-pressed={scope === 'book'} onClick={() => setScope('book')}>This book</button>
      <button type="button" className="reader-control" aria-pressed={scope === 'library'} onClick={() => setScope('library')}>Library</button>
    </div>
    {waiting && !!owner && <p className="reader-support" role="status">Searching…</p>}
    {trimmed && !owner && <p className="reader-support" role="status">Sign in to search your books.</p>}
    {query && results.isError && <p className="reader-support" role="status">Search could not finish. Submit the search to try again.</p>}
    {query && originals?.partial && <p className="reader-support" role="status">Some original files could not be searched.</p>}
    {query && !waiting && results.isSuccess && !groups.length && <p className="reader-support" role="status">No matches.</p>}
    <div className="reader-search-results">
      {groups.map(group => <section key={group.key}>
        {scope === 'library' && <p>{group.bookTitle}</p>}
        <h3>{group.sectionTitle}</h3>
        <ul>{group.hits.map(hit => <li key={hit.kind + ':' + hit.id}>
          <button type="button" onClick={() => onVisit(hit, query)}>
            <span className="reader-search-source">{resultSource(hit)}</span>
            <span dir="auto"><SearchText value={hit.snippet} query={query} quote={hit.quote}/></span>
          </button>
        </li>)}</ul>
      </section>)}
    </div>
    {originalHits.length > originalLimit && <button type="button" className="reader-control"
      onClick={() => setOriginalLimit(limit => limit + SEARCH_PAGE_SIZE)}>More original matches</button>}
    {results.hasNextPage && <button type="button" className="reader-control"
      onClick={() => {void results.fetchNextPage();}} disabled={results.isFetching}>
      {results.isFetchingNextPage ? 'Loading more…' : 'More results'}
    </button>}
  </div>;
}

type FindProps = Omit<Props, 'onVisit'> & {
  onVisit: (hit: ReaderSearchHit, query: string, session: ReaderFindSession) => void;
  onClose: () => void;
  onClearFocus?: () => void;
  session?: ReaderFindSession;
  readingRoot?: RefObject<HTMLElement | null>;
  layer?: ReadingLayer;
};

function findTextTarget(bookId: string, sectionId: string, layer: ReadingLayer) {
  return JSON.stringify([bookId, sectionId, layer]);
}

function groupedTextHit(hit: ReaderSearchHit) {
  return hit.kind === 'section' || hit.kind === 'layer';
}

function findHitKey(hit: ReaderSearchHit) {
  return groupedTextHit(hit) && hit.occurrence === undefined ? findTextTarget(hit.bookId, hit.sectionId, hit.layer) : readerSearchHitKey(hit);
}

type MountedHits = Record<string, ReaderSearchHit[]>;

function useMountedFindHits(
  book: ReaderBook, sectionId: string, layer: ReadingLayer | undefined, root: FindProps['readingRoot'],
  owner: string | null, origin: string, scope: Scope, query: string, version: number | undefined,
) {
  const client = useQueryClient();
  const key = useMemo(() => ['reader-find-mounted', owner, origin, scope, query, version],
    [owner, origin, scope, query, version]);
  const {data} = useQuery<MountedHits>({queryKey: key, queryFn: skipToken, gcTime: 60_000});
  useEffect(() => {
    const region = root?.current;
    const surface = region?.querySelector('.reader-section');
    if (!region || !surface || !owner || !layer || !query) return;
    const target = findTextTarget(book.id, sectionId, layer);
    const index = () => {
      const hits = mountedFindHits(region, book, sectionId, layer, query);
      const previous = client.getQueryData<MountedHits>(key)?.[target] ?? [];
      if (previous.length === hits.length && previous.every((hit, i) => hit.snippet === hits[i].snippet)) return;
      client.setQueryData<MountedHits>(key, groups => ({...groups, [target]: hits}));
    };
    index();
    const observer = new MutationObserver(index);
    observer.observe(surface, {childList: true, characterData: true, subtree: true});
    return () => observer.disconnect();
  }, [book, sectionId, layer, root, owner, query, key, client]);
  return data;
}

export function V8ReaderFind({
  book, ownerId, sourceVersion, sectionId, content, onVisit, onClose, onClearFocus, session, readingRoot, layer,
}: FindProps) {
  const [input, setInput] = useState(session?.query ?? '');
  const [submitted, setSubmitted] = useState(session?.query ?? '');
  const [scope, setScope] = useState<Scope>(session?.scope ?? 'book');
  const [activeKey, setActiveKey] = useState(session?.hitKey ?? '');
  const [openResults, setOpenResults] = useState(false);
  const currentOwner = useSyncExternalStore(subscribeDeviceSession, readerSearchOwner, () => null);
  const owner = !ownerId || ownerId === currentOwner ? currentOwner : null;
  const origin = scope === 'library' && session?.scope === 'library' ? session.bookId : book.id;
  const version = origin === book.id ? sourceVersion : session?.sourceVersion;
  const trimmed = input.trim();
  const query = trimmed === submitted ? trimmed : '';
  useEffect(() => {
    const timer = window.setTimeout(() => setSubmitted(trimmed), 250);
    return () => window.clearTimeout(timer);
  }, [trimmed]);

  const indexed = useIndexedMatches(owner, scope === 'book' ? book.id : null, query, version, true);
  const originals = useQuery({
    queryKey: ['reader-find-original', owner, origin, query, scope, version],
    enabled: !!owner && !!query,
    queryFn: async ({signal}) => {
      const hits: ReaderSearchHit[] = [];
      const partial = await searchOriginalBooks(owner!, origin, query, scope === 'library', signal, matches => {
        hits.push(...matches);
      }, true);
      return {hits, partial};
    },
    gcTime: 60_000,
    staleTime: 30_000,
    retry: false,
    refetchOnWindowFocus: false,
  });
  const {hasNextPage, isFetching, isFetchNextPageError, fetchNextPage} = indexed;
  useEffect(() => {
    if (hasNextPage && !isFetching && !isFetchNextPageError) void fetchNextPage();
  }, [hasNextPage, isFetching, isFetchNextPageError, fetchNextPage]);
  const mounted = useMountedFindHits(book, sectionId, layer, readingRoot, owner, origin, scope, query, version);
  const hits = useMemo(() => {
    if (!owner || !query) return [];
    const local = localSearchLabels(book, sectionId, content, query);
    const remote = indexed.data?.pages.flatMap(page => page.hits) ?? [];
    const originalHits = originals.data?.hits ?? [];
    const nativePages = new Set(originalHits.filter(hit => hit.kind === 'page' && hit.occurrence !== undefined)
      .map(hit => JSON.stringify([hit.bookId, hit.page])));
    const indexedHits = rankedSearchHits([...local, ...originalHits, ...remote.filter(hit => hit.layer !== 'original' ||
      !hit.page || !nativePages.has(JSON.stringify([hit.bookId, hit.page])))]);
    const expandedTargets = new Set(indexedHits.filter(hit => groupedTextHit(hit) && hit.occurrence !== undefined)
      .map(hit => findTextTarget(hit.bookId, hit.sectionId, hit.layer)));
    const localMounted = Object.values(mounted ?? {}).flat().filter(hit =>
      !expandedTargets.has(findTextTarget(hit.bookId, hit.sectionId, hit.layer)) &&
      (hit.layer !== 'original' || !hit.page || !nativePages.has(JSON.stringify([hit.bookId, hit.page]))));
    const collapsed = indexedHits.filter(hit => !groupedTextHit(hit) || hit.occurrence !== undefined ||
      !mounted?.[findTextTarget(hit.bookId, hit.sectionId, hit.layer)]?.length);
    return rankedSearchHits([...localMounted, ...collapsed]);
  }, [owner, query, book, sectionId, content, indexed.data, originals.data, mounted]);
  const active = hits.findIndex(hit => findHitKey(hit) === activeKey);
  const waiting = !!trimmed && !!owner && (!query || indexed.isFetching || originals.isFetching || hasNextPage && !isFetchNextPageError);
  const failed = !!query && (indexed.isError || originals.isError);
  const partial = originals.data?.partial || indexed.data?.pages.some(page => 'partial' in page && page.partial);
  const position = active + 1;
  const matchesLabel = position + ' of ' + hits.length + ' matches';

  function visit(hit: ReaderSearchHit) {
    const hitKey = findHitKey(hit);
    setActiveKey(hitKey);
    setOpenResults(false);
    onVisit(hit, query, {query, scope, bookId: origin, sourceVersion: version, hitKey});
  }

  function step(direction: -1 | 1) {
    if (!hits.length) return;
    const next = active < 0 ? (direction > 0 ? 0 : hits.length - 1) : (active + direction + hits.length) % hits.length;
    visit(hits[next]);
  }

  function retry() {
    if (indexed.isFetchNextPageError) void indexed.fetchNextPage();
    else if (indexed.isError) void indexed.refetch();
    if (originals.isError) void originals.refetch();
  }

  return <div className="reader-v8-find" onKeyDown={event => {
    if (event.defaultPrevented || event.key !== 'Escape' || openResults) return;
    event.preventDefault();
    event.stopPropagation();
    onClose();
  }}>
    <form aria-label="Find in reader" role="search" className="reader-v8-find-bar" onSubmit={event => {
      event.preventDefault();
      if (trimmed !== submitted) setSubmitted(trimmed);
      else if (failed && !hits.length) retry();
      else step(1);
    }}>
      <input aria-label="Find text" type="search" enterKeyHint="search" autoFocus
        value={input} maxLength={SEARCH_QUERY_LIMIT} placeholder="Find text"
        onChange={event => {
          setInput(event.currentTarget.value);
          setActiveKey('');
          onClearFocus?.();
        }}
        onKeyDown={event => {
          if (event.key === 'Enter' && event.shiftKey && !event.nativeEvent.isComposing && query) {
            event.preventDefault();
            step(-1);
          }
        }}/>
      <select aria-label="Find scope" value={scope} onChange={event => {
        setScope(event.currentTarget.value as Scope);
        setActiveKey('');
        onClearFocus?.();
      }}>
        <option value="book">This book</option>
        <option value="library">Library</option>
      </select>
      <button type="button" className="v8-control reader-v8-find-count" aria-haspopup="dialog"
        aria-label={'View search matches, ' + matchesLabel} disabled={!hits.length && !failed && !partial}
        onClick={() => setOpenResults(true)}>
        {waiting && !hits.length ? '…' : position + '/' + hits.length + (waiting ? '+' : '')}
      </button>
      <IconButton label="Previous match" disabled={!hits.length} onClick={() => step(-1)}><ChevronUp/></IconButton>
      <IconButton label="Next match" disabled={!hits.length} onClick={() => step(1)}><ChevronDown/></IconButton>
      <IconButton label="Close find" onClick={onClose}><X/></IconButton>
    </form>
    <span className="v8-visually-hidden" role="status">
      {waiting ? 'Finding matches…' : trimmed && !owner ? 'Sign in to search your books.' :
        failed ? 'Search could not finish.' : query && !hits.length ? 'No matches.' : query ? matchesLabel : ''}
    </span>
    {(failed || partial) && <button type="button" className="v8-control v8-action-button reader-v8-find-message"
      onClick={() => setOpenResults(true)}>Some matches may be missing</button>}
    <Sheet title="Find matches" open={openResults} onClose={() => setOpenResults(false)} cancelLabel="Close">
      {failed && <Banner kind="error" title="Search could not finish" onRetry={retry}/>}
      {partial && <p role="status">Some matches could not be searched.</p>}
      {waiting && <p role="status">Finding matches…</p>}
      <ol className="reader-v8-find-results">
        {hits.map(hit => <li key={readerSearchHitKey(hit)}>
          <button type="button" className="v8-control" aria-current={activeKey === findHitKey(hit) ? 'true' : undefined}
            onClick={() => visit(hit)}>
            <small>{[scope === 'library' && hit.bookTitle, hit.sectionTitle, resultSource(hit)].filter(Boolean).join(' · ')}</small>
            <span dir="auto"><SearchText value={hit.snippet} query={query} quote={hit.quote}/></span>
          </button>
        </li>)}
      </ol>
    </Sheet>
  </div>;
}
