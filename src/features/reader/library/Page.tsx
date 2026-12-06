import { useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Search } from 'lucide-react';
import { Link, matchRoutes, Navigate, UNSAFE_DataRouterContext, useSearchParams } from 'react-router';
import { useSurfaceBeta } from '../../../app/surfaceBeta';
import { getApi } from '../../../data';
import { authGeneration, authOwner, onAccountChange } from '../../../data/authBoundary';
import { useProjects } from '../../../data/hooks';
import { getMode } from '../../../data/mode';
import { Button, Field, IconButton } from '../../../ui/v7/Controls';
import { AddBook, type AddRequest } from './AddBook';
import { BookPreparation, BookRows } from './BookRows';
import { addToLibrary, lastPath, loadLibrary, prepareExisting, rememberPath } from './data';
import { readerEnabled } from './entry';
import { libraryBooks, type LibraryBook } from './model';
import './library.css';

type Update = Parameters<typeof addToLibrary>[1];
type Run = (update: Update) => ReturnType<typeof addToLibrary>;
type Job = { title: string; text: string; kind: 'busy' | 'done' | 'error'; photoChat?: string; source?: LibraryBook['source'] };
const stages = { fetching: 'Getting the paper from arXiv…', reading: 'Reading the file…', saving: 'Saving the source and structure…' };
const libraryKey = ['reader-library'] as const;

export default function ReaderLibraryRoute() {
  useSurfaceBeta();
  return readerEnabled() ? <ReaderLibrary/> : <Navigate to="/" replace/>;
}

function ReaderLibrary() {
  const router = useContext(UNSAFE_DataRouterContext)?.router;
  const [params, setParams] = useSearchParams();
  const requested = params.get('book');
  const generation = useSyncExternalStore(onAccountChange, authGeneration, authGeneration);
  const client = useQueryClient();
  const paths = useProjects();
  const library = useQuery({
    queryKey: [...libraryKey, getMode(), authOwner(), generation], queryFn: loadLibrary,
    staleTime: 15_000, refetchInterval: requested && getMode() === 'live' ? 8_000 : false,
  });
  const { books, recent } = useMemo(() => library.data ? libraryBooks(library.data) : { books: [], recent: [] }, [library.data]);
  const active = books.find(book => book.source.id === requested);
  const scanPathId = active && active.scanPageCount !== null && active.scanPageCount < (active.pageCount ?? 0) ? active.source.path.id : null;
  const scanStats = useQuery({
    queryKey: ['source-transcript-stats', scanPathId], enabled: !!scanPathId,
    queryFn: () => getApi().getSourceTranscriptionStats(scanPathId!), refetchInterval: 8_000,
  });
  const transcribed = scanStats.data?.find(row => row.sourceId === requested)?.transcribed ?? 0;
  const preparation = active ?? books.find(book => book.preparation.next !== null && book.preparation.explained + book.preparation.crash > 0);
  const [job, setJob] = useState<Job | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [showSearch, setShowSearch] = useState(false);
  const [search, setSearch] = useState('');
  const inFlight = useRef(false);
  const mounted = useRef(true);
  const attemptedBook = useRef<string | null>(null);
  const previousGeneration = useRef(generation);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => {
    if (previousGeneration.current === generation) return;
    previousGeneration.current = generation;
    setJob(null);
    setAttempt(value => value + 1);
    attemptedBook.current = null;
  }, [generation]);

  const run = useCallback(async (operation: Run, title: string, request?: AddRequest, source?: LibraryBook['source']) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setJob({ title, kind: 'busy', text: stages.reading });
    const current = () => mounted.current && generation === authGeneration();
    try {
      let jobTitle = title;
      const result = await operation((stage, name) => {
        if (name) jobTitle = name;
        if (current()) setJob({ title: jobTitle, kind: 'busy', text: stages[stage] });
      });
      if (generation !== authGeneration()) return;
      if (request) rememberPath(request.path.id);
      await Promise.all([libraryKey, ['project'], ['projects'], ['home']].map(queryKey => client.invalidateQueries({ queryKey })));
      if (!current()) return;
      if (request) {
        setAttempt(value => value + 1);
        setParams(new URLSearchParams({ book: result.sourceId }));
      }
      if (result.photoChat) setJob({ title: jobTitle, kind: 'done', text: 'Photos saved. Open Claude to transcribe the pages into your Path.', photoChat: result.photoChat });
      else if (result.transcription) setJob({ title: jobTitle, kind: 'done', text: 'A transcription makes the text on the scanned pages readable.', source });
      else setJob(null);
    } catch (error) {
      if (current()) {
        setJob({ title, kind: 'error', text: error instanceof Error ? error.message : 'Could not prepare this book. Try again.', source });
        if (request) void client.invalidateQueries({ queryKey: libraryKey });
      }
    } finally { inFlight.current = false; }
  }, [client, generation, setParams]);

  useEffect(() => {
    if (!requested) { attemptedBook.current = null; return; }
    if (!active || inFlight.current) return;
    const scanChanged = active.scanPageCount !== null && transcribed > active.scanPageCount;
    if (active.sections.length && !scanChanged) return;
    const key = `${requested}/${active.source.status}/${transcribed}`;
    if (key === attemptedBook.current) return;
    attemptedBook.current = key;
    void run(update => prepareExisting(active.source, update), active.source.title, undefined, active.source);
  }, [active, requested, run, job?.kind, transcribed]);

  function add(request: AddRequest) {
    const title = request.kind === 'file' ? request.file.name : request.kind === 'arxiv' ? request.id : 'Photos of pages';
    void run(update => addToLibrary(request, update), title, request);
  }

  const candidate = preparation ? `/read/${encodeURIComponent(preparation.source.id)}` : '';
  const readHref = active?.sections.length && router && matchRoutes(router.routes, candidate)?.some(match => match.route.path?.startsWith('/read/:'))
    ? candidate : undefined;
  const term = search.trim().toLowerCase();
  const filtered = term ? books.filter(book => `${book.source.title} ${book.source.filename} ${book.source.path.title}`.toLowerCase().includes(term)) : books;
  const pathOptions = (paths.data ?? []).filter(path => path.status !== 'archived' && !path.system);
  const jobSource = job?.source ?? active?.source;
  const sourceHref = jobSource ? `/p/${encodeURIComponent(jobSource.path.slug)}?${new URLSearchParams({ tab: 'sources', source: jobSource.id })}` : undefined;

  return <main id="main-content" className="v7-page reader-library" aria-labelledby="reader-title">
    <header className="reader-library-heading">
      <h1 id="reader-title">Library</h1>
      <IconButton label="Search Library" aria-expanded={showSearch} onClick={() => { setShowSearch(!showSearch); if (showSearch) setSearch(''); }}>
        <Search aria-hidden="true" size={22}/>
      </IconButton>
    </header>
    {showSearch && <div className="reader-library-search"><Field label="Find a book" type="search" autoFocus value={search} onChange={event => setSearch(event.target.value)}/></div>}
    <div className="reader-library-layout">
      <div className="reader-library-books reader-library-upper">
        {job && <article className="reader-job" aria-label="Import status">
          <h2>{job.title}</h2>
          <p role={job.kind === 'error' ? 'alert' : 'status'}>{job.text}</p>
          {job.kind === 'busy' && <progress aria-label="Preparing the book"/>}
          {job.photoChat && <a className="v7-button v7-primary" href={job.photoChat} rel="noreferrer" target="_blank">Open Claude to transcribe</a>}
          {job.kind !== 'busy' && jobSource && sourceHref && <div className="flex flex-wrap gap-2">
            <Link className="v7-button v7-secondary" to={sourceHref}>Open Path Sources</Link>
            {job.source && <Button onClick={() => void run(update => prepareExisting(job.source!, update), job.title, undefined, job.source)}>Try again</Button>}
          </div>}
        </article>}
        {preparation && (preparation.sections.length > 0 || !job) && <BookPreparation book={preparation} selected={!!active} readHref={readHref}/>}
        {library.isError && <div className="reader-job"><p role="alert">Could not load the Library.</p><Button onClick={() => void library.refetch()}>Try again</Button></div>}
        {library.isPending && <p role="status">{library.isPaused ? 'Connect to load the Library.' : 'Loading the Library…'}</p>}
        {requested && library.isSuccess && !active && <p role="status">This source is unavailable in your Library.</p>}
        {!term && recent.length > 0 && <section aria-labelledby="reader-continue"><h2 id="reader-continue">Continue</h2><BookRows books={recent} recent/></section>}
      </div>
      <AddBook key={attempt} paths={pathOptions} preferredPath={lastPath()} loading={paths.isPending} busy={job?.kind === 'busy'} onAdd={add}/>
      {library.isSuccess && <section className="reader-library-books reader-library-all" aria-labelledby="reader-all"><h2 id="reader-all">All books</h2>
        {filtered.length ? <BookRows books={filtered}/> : <p>{term ? 'No books match your search.' : 'No books yet.'}</p>}
      </section>}
    </div>
  </main>;
}
