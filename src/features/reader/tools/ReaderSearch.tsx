import {useEffect, useId, useMemo, useState, useSyncExternalStore} from 'react';
import {useInfiniteQuery} from '@tanstack/react-query';
import {subscribeDeviceSession} from '../../../data/deviceSession';
import type {SectionContent} from '../shared/readingContent';
import {LAYER_TITLE, type ReaderBook} from '../shared/readingModel';
import {readerSearchOwner, readerSearchPage, searchOriginalBooks} from './readerSearchApi';
import {
  groupSearchHits, localSearchLabels, rankedSearchHits, SEARCH_PAGE_SIZE, SEARCH_QUERY_LIMIT, type ReaderSearchHit,
} from './search';
import {SearchText} from './ReaderSearchHighlight';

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
  const results = useInfiniteQuery({
    queryKey: ['reader-search', owner, searchedBook, query, sourceVersion],
    enabled: Boolean(owner && query),
    initialPageParam: 0,
    queryFn: ({pageParam, signal}) => readerSearchPage(owner!, query, searchedBook, pageParam, signal),
    getNextPageParam: last => last.nextOffset ?? undefined,
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: false,
  });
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
