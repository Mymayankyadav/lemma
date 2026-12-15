import { useEffect, useId, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Globe } from 'lucide-react';
import { Link } from 'react-router';
import { Banner, Sheet, Skeleton, UniversalBarProvider, UniversalBarSlot } from '../../../ui/v8';
import { BarSlot } from '../../../ui/v12/AppBar';
import { sectionPath } from '../shared/readingModel';
import { isGeneratedSearchHit, SEARCH_QUERY_LIMIT } from '../tools/search';
import type { LibraryBook } from './model';

export default function V8LibrarySearch({ books, owner, hrefFor, header = false }: {
  header?: boolean;
  books: readonly LibraryBook[];
  owner: string | null;
  hrefFor: (book: LibraryBook) => string;
}) {
  const [open, setOpen] = useState(false);
  return <>
    {header ? <BarSlot icon="search" label="Search the Library" onClick={() => setOpen(true)}/> : <UniversalBarProvider onOpen={() => setOpen(true)}>
      <UniversalBarSlot placeholder="Search the Library" command={null}/>
    </UniversalBarProvider>}
    <Sheet open={open} onClose={() => setOpen(false)} title="Search the Library" cancelLabel="Close">
      <SearchResults books={books} owner={owner} hrefFor={hrefFor} onPick={() => setOpen(false)}/>
    </Sheet>
  </>;
}

function SearchResults({ books, owner, hrefFor, onPick }: {
  books: readonly LibraryBook[];
  owner: string | null;
  hrefFor: (book: LibraryBook) => string;
  onPick: () => void;
}) {
  const field = useId();
  const [input, setInput] = useState('');
  const [submitted, setSubmitted] = useState('');
  const text = input.trim();
  const term = text.toLowerCase();
  const query = text === submitted ? text : '';
  useEffect(() => {
    const timer = window.setTimeout(() => setSubmitted(text), 250);
    return () => window.clearTimeout(timer);
  }, [text]);
  const results = useQuery({
    queryKey: ['reader-library-search', owner, query], enabled: !!owner && !!query, gcTime: 0, retry: false,
    queryFn: async ({ signal }) => {
      const { readerSearchPage } = await import('../tools/readerSearchApi');
      return readerSearchPage(owner!, query, null, 0, signal);
    },
  });
  const titles = term ? books.filter(({ source }) => `${source.title} ${source.filename} ${source.path.title}`.toLowerCase().includes(term)) : [];
  const available = new Set(books.map(book => book.source.id));
  const hits = results.data?.hits.filter(hit => available.has(hit.bookId)) ?? [];
  return <div className="reader-v8-search-results">
    <form role="search" onSubmit={event => { event.preventDefault(); setSubmitted(text); }}>
      <label className="reader-v8-field" htmlFor={field}>Search titles, paths, and book text
        <input autoFocus id={field} className="reader-v8-input" type="search" value={input} maxLength={SEARCH_QUERY_LIMIT}
          onChange={event => setInput(event.target.value)} placeholder="Search the Library"/>
      </label>
    </form>
    {term && <>
      <section aria-label="Books">
        <h3>Books</h3>
        {titles.length ? <ul>{titles.map(book => <li key={book.source.id}>
          <Link className="reader-v8-search-hit" to={hrefFor(book)} onClick={onPick}>{book.source.title}</Link>
        </li>)}</ul> : <p role="status">No matching titles.</p>}
      </section>
      <section aria-label="In text">
        <h3>In text</h3>
        {!owner ? <p>Sign in to search book text.</p> : !query || results.isPending ? <Skeleton rows={2} label="Searching book text"/> :
          results.isError ? <Banner kind="error" title="Could not search book text" onRetry={() => void results.refetch()}/> :
            hits.length ? <ul>{hits.map(hit => <li key={hit.id}>
              <Link className="reader-v8-search-hit" to={sectionPath(hit.bookId, hit, hit.layer)} onClick={onPick}
                state={{ readerFocus: 'heading', readerSearch: { hit, query } }}>
                <strong>{hit.bookTitle} · {hit.sectionTitle}</strong>
                {isGeneratedSearchHit(hit) && <small>Written by Claude</small>}
                <small>{hit.snippet}</small>
              </Link>
            </li>)}</ul> : <p role="status">No matches in book text.</p>}
      </section>
      <a className="v8-control v8-action-button" href={`https://www.google.com/search?${new URLSearchParams({ q: text })}`}
        target="_blank" rel="noopener noreferrer"><Globe size={18} aria-hidden="true"/>Search the web for “{text}”</a>
    </>}
  </div>;
}
