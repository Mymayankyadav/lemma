import { Suspense, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Search } from 'lucide-react';
import { Link, matchRoutes, Navigate, UNSAFE_DataRouterContext, UNSAFE_DataRouterStateContext, useLocation, useSearchParams } from 'react-router';
import { retryLazy } from '../../../app/lazyModule';
import { useSurfaceBeta } from '../../../app/surfaceBeta';
import { getApi } from '../../../data';
import { authGeneration, authOwner, onAccountChange } from '../../../data/authBoundary';
import { subscribeDeviceSession } from '../../../data/deviceSession';
import { useProjects } from '../../../data/hooks';
import { getMode } from '../../../data/mode';
import { isFlagOn } from '../../../flags';
import { Button, Field, IconButton } from '../../../ui/v7/Controls';
import { SnackbarProvider } from '../../../ui/v8';
import { isResearchReport, researchEnabled, researchHref } from '../../research/links';
import { AddBook, type AddRequest } from './AddBook';
import { BookPreparation, BookRows } from './BookRows';
import { libraryKey } from './claudePreparation';
import { takeLibraryStage } from './lineImport';
import { addToLibrary, lastPath, loadLibrary, prepareExisting, rememberPath } from './data';
import { readerEnabled } from './entry';
import { libraryBooks, preparationStamp, type LibraryBook } from './model';
import V8AddBook, { type ImportEntry } from './V8AddBook';
import V8Library, { V8JobStatus, type LibraryJob } from './V8Library';
import './library.css';

type Update = Parameters<typeof addToLibrary>[1];
type Run = (update: Update) => ReturnType<typeof addToLibrary>;
const stages = { fetching: 'Getting the paper from arXiv…', downloading: 'Downloading the document…',
  reading: 'Reading the file…', saving: 'Saving the source and structure…' };
const ResearchPage = retryLazy(() => import('../../research/Page'));

export default function ReaderLibraryRoute() {
  useSurfaceBeta();
  const generation = useSyncExternalStore(onAccountChange, authGeneration, authGeneration);
  const [params] = useSearchParams();
  if (researchEnabled() && params.get('research') === '1') {
    return <Suspense fallback={<p role="status">Loading Research…</p>}><ResearchPage key={generation}/></Suspense>;
  }
  return readerEnabled() ? <ReaderLibrary key={generation} generation={generation}/> : <Navigate to="/" replace/>;
}

function ReaderLibrary({ generation }: { generation: number }) {
  const v8 = isFlagOn('v8Look');
  const mode = getMode(), owner = authOwner();
  const router = useContext(UNSAFE_DataRouterContext)?.router;
  const routerState = useContext(UNSAFE_DataRouterStateContext);
  const location = useLocation(), locationKey = location.key;
  const lineImportEnabled = isFlagOn('lineLook') && isFlagOn('fileIntake');
  const lineBook = lineImportEnabled && typeof location.state?.lineBook === 'string' ? location.state.lineBook : null;
  const [params, setParams] = useSearchParams();
  const requested = params.get('book');
  const client = useQueryClient();
  const paths = useProjects();
  const library = useQuery({
    queryKey: [...libraryKey, mode, owner, generation], queryFn: loadLibrary,
    staleTime: 15_000, refetchInterval: requested && mode === 'live' ? 8_000 : false,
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
  const [job, setJob] = useState<LibraryJob | null>(null);
  const [importEntry, setImportEntry] = useState<ImportEntry | null>(null);
  const claimedLine = useRef<string | null>(null);
  useEffect(() => {
    if (!lineBook) {
      claimedLine.current = null;
      setImportEntry(entry => entry?.lineKey ? null : entry);
      return;
    }
    if (claimedLine.current === lineBook) return;
    claimedLine.current = lineBook;
    const staged = takeLibraryStage(lineBook);
    setImportEntry(staged ? {mode:'file',lineKey:lineBook,...staged} :
      {mode:'file',lineKey:lineBook,problem:'Pick this file again.'});
  }, [lineBook]);
  useEffect(() => {
    if (!importEntry?.current) return;
    return subscribeDeviceSession(() => {
      if (!importEntry.current?.()) setImportEntry(null);
    });
  }, [importEntry]);
  const [attempt, setAttempt] = useState(0);
  const [showSearch, setShowSearch] = useState(false);
  const [search, setSearch] = useState('');
  const inFlight = useRef(false);
  const mounted = useRef(true);
  const attemptedBook = useRef<{ sourceId: string; key: string } | null>(null);
  const verifiedBook = useRef<string | null>(null);
  const committedLocation = useRef(locationKey);
  const importNavigationOrigin = useRef<{ rendered: string; routed?: string } | null>(null);
  const selectedBook = useRef<HTMLDivElement>(null);
  const activeId = active?.source.id;
  useLayoutEffect(() => { committedLocation.current = locationKey; }, [locationKey]);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  useEffect(() => {
    if (!activeId) return;
    selectedBook.current?.scrollIntoView({ block: 'start' });
    selectedBook.current?.focus({ preventScroll: true });
  }, [activeId]);

  const run = useCallback(async (operation: Run, title: string, request?: AddRequest, source?: LibraryBook['source']) => {
    if (inFlight.current) return;
    inFlight.current = true;
    const target = { source, sourceId: source?.id };
    setJob({ ...target, title, kind: 'busy', text: stages.reading });
    const current = () => mounted.current && generation === authGeneration();
    try {
      let jobTitle = title;
      const result = await operation((stage, name) => {
        if (name) jobTitle = name;
        if (current()) setJob({ ...target, title: jobTitle, kind: 'busy', text: stages[stage] });
      });
      if (generation !== authGeneration()) return;
      if (request) rememberPath(request.path.id);
      await Promise.all([libraryKey, ['project'], ['projects'], ['home']].map(queryKey => client.invalidateQueries({ queryKey })));
      if (!current()) return;
      verifiedBook.current = result.sourceId;
      if (request) {
        importNavigationOrigin.current = { rendered: committedLocation.current, routed: router?.state.location.key };
        setAttempt(value => value + 1);
        setImportEntry(null);
        setParams(new URLSearchParams({ book: result.sourceId }));
      }
      if (result.photoChat) setJob({
        title: jobTitle, kind: 'done', sourceId: result.sourceId, photoChat: result.photoChat,
        text: 'Photos saved. Open Claude to transcribe the pages into your Path.',
      });
      else if (result.transcription) setJob({
        ...target, title: jobTitle, kind: 'done', sourceId: result.sourceId,
        text: 'A transcription makes the text on the scanned pages readable.',
      });
      else setJob(null);
    } catch (error) {
      if (current()) {
        setJob({ ...target, title, kind: 'error', text: error instanceof Error ? error.message : 'Could not prepare this book. Try again.' });
        if (request) void client.invalidateQueries({ queryKey: libraryKey });
      }
    } finally { inFlight.current = false; }
  }, [client, generation, router, setParams]);

  useEffect(() => {
    // Success can render before the import's URL commits. Keep its verified
    // handoff until that commit or a deliberate navigation elsewhere.
    const origin = importNavigationOrigin.current;
    const route = router?.state.navigation?.location ?? router?.state.location;
    const selectingImport = !route || new URLSearchParams(route.search).get('book') === verifiedBook.current;
    if (origin && (origin.rendered === locationKey || origin.routed === locationKey) &&
        verifiedBook.current !== requested && selectingImport) return;
    importNavigationOrigin.current = null;
    if (attemptedBook.current?.sourceId !== requested) attemptedBook.current = null;
    if (verifiedBook.current !== requested) verifiedBook.current = null;
    if (!requested) return;
    if (!active || inFlight.current) return;
    const scanChanged = active.scanPageCount !== null && transcribed > active.scanPageCount;
    const operation = active.preparationOperationId ?? preparationStamp(active.sections.map(section => section.anchor))?.operationId;
    if (active.sections.length && !scanChanged && (!operation || verifiedBook.current === requested)) return;
    const key = `${requested}/${active.source.status}/${transcribed}/${operation ?? ''}`;
    if (key === attemptedBook.current?.key) return;
    attemptedBook.current = { sourceId: requested, key };
    void run(update => prepareExisting(active.source, update), active.source.title, undefined, active.source);
  }, [active, requested, run, job?.kind, transcribed, locationKey, router, routerState]);

  function add(request: AddRequest) {
    const title = request.kind === 'file' ? request.file.name : request.kind === 'arxiv' ? request.id
      : request.kind === 'url' ? 'Linked document' : 'Photos of pages';
    void run(update => addToLibrary(request, update), title, request);
  }

  const candidate = preparation ? `/read/${encodeURIComponent(preparation.source.id)}` : '';
  const readHref = active?.sections.length && router && matchRoutes(router.routes, candidate)?.some(match => match.route.path?.startsWith('/read/:'))
    ? candidate : undefined;
  const term = search.trim().toLowerCase();
  const filtered = term ? books.filter(book => `${book.source.title} ${book.source.filename} ${book.source.path.title}`.toLowerCase().includes(term)) : books;
  const researchOn = researchEnabled();
  const reports = researchOn ? filtered.filter(book => isResearchReport(book.source.filename)) : [];
  const otherBooks = reports.length ? filtered.filter(book => !isResearchReport(book.source.filename)) : filtered;
  const pathOptions = (paths.data ?? []).filter(path => path.status !== 'archived' && !path.system);
  const bookJob = job?.sourceId === activeId && activeId ? job : null;
  const importJob = job && !job.sourceId ? job : null;
  const retrySource = bookJob?.source;
  const report = researchOn && active && isResearchReport(active.source.filename) ? active.source : null;
  const manageHref = report ? `/p/${encodeURIComponent(report.path.slug)}?${new URLSearchParams({tab: 'sources', source: report.id})}` : undefined;
  const retry = retrySource && bookJob ? () => void run(update => prepareExisting(retrySource, update), bookJob.title, undefined, retrySource) : undefined;
  if (v8 || lineImportEnabled && importEntry?.lineKey) return <SnackbarProvider><V8Library books={books} recent={recent} active={active} selectedBook={selectedBook}
    bookJob={bookJob} importJob={importJob} loading={library.isPending} offline={library.isPaused} error={library.isError}
    unavailable={!!requested && library.isSuccess && !active} owner={mode === 'live' ? owner : null} signedIn={mode === 'live'} paths={pathOptions}
    onRetry={() => void library.refetch()} onRetryBook={retry} onAdd={setImportEntry}
    importSheet={importEntry && <V8AddBook key={importEntry.lineKey ?? 'library'} entry={importEntry} paths={pathOptions}
      preferredPath={pathOptions.find(path => path.slug === importEntry.pathSlug)?.id ?? lastPath()}
      pathsLoading={paths.isPending} pathsError={paths.isError} onRetryPaths={() => void paths.refetch()}
      busy={job?.kind === 'busy'} onAdd={add} onClose={() => {
        setImportEntry(null);
        if (importJob?.kind === 'error') setJob(null);
      }} feedback={importJob && <V8JobStatus job={importJob}/>}/>}/></SnackbarProvider>;

  const preparationCard = preparation && (preparation.sections.length > 0 || !bookJob)
    ? <BookPreparation book={preparation} selected={!!active} readHref={readHref} manageHref={manageHref}/> : null;

  return <main id="main-content" className="v7-page reader-library" aria-labelledby="reader-title">
    <header className="reader-library-heading">
      <h1 id="reader-title">Library</h1>
      <div className="reader-library-actions">
        {researchOn && <Link className="v7-button v7-secondary" to={researchHref()}>Research runs</Link>}
        <IconButton label="Search Library" aria-expanded={showSearch} onClick={() => { setShowSearch(!showSearch); if (showSearch) setSearch(''); }}>
          <Search aria-hidden="true" size={22}/>
        </IconButton>
      </div>
    </header>
    {showSearch && <div className="reader-library-search"><Field label="Find a book" type="search" autoFocus value={search} onChange={event => setSearch(event.target.value)}/></div>}
    <div className="reader-library-layout">
      <div className="reader-library-books reader-library-upper">
        {active ? <div ref={selectedBook} className="reader-selected-book" role="group" aria-label={active.source.title} tabIndex={-1}>
          {bookJob && <JobStatus job={bookJob} retry={retry}/>}
          {preparationCard}
        </div> : preparationCard}
        {library.isError && <div className="reader-job"><p role="alert">Could not load the Library.</p><Button onClick={() => void library.refetch()}>Try again</Button></div>}
        {library.isPending && <p role="status">{library.isPaused ? 'Connect to load the Library.' : 'Loading the Library…'}</p>}
        {requested && library.isSuccess && !active && <p role="status">This source is unavailable in your Library.</p>}
        {!term && recent.length > 0 && <section aria-labelledby="reader-continue"><h2 id="reader-continue">Continue</h2><BookRows books={recent} recent/></section>}
      </div>
      <AddBook key={attempt} paths={pathOptions} preferredPath={lastPath()} loading={paths.isPending} busy={job?.kind === 'busy'} onAdd={add}
        feedback={importJob && <JobStatus job={importJob} revealError/>}/>
      {library.isSuccess && (reports.length ? <div className="reader-library-books reader-library-all">
        <section aria-labelledby="reader-research"><h2 id="reader-research">Research</h2><BookRows books={reports}/></section>
        {otherBooks.length > 0 && <section aria-labelledby="reader-all"><h2 id="reader-all">Books</h2><BookRows books={otherBooks}/></section>}
      </div> : <section className="reader-library-books reader-library-all" aria-labelledby="reader-all"><h2 id="reader-all">All books</h2>
        {otherBooks.length ? <BookRows books={otherBooks}/> : <p>{term ? 'No books match your search.' : 'No books yet.'}</p>}
      </section>)}
    </div>
  </main>;
}

function JobStatus({ job, retry, revealError = false }: { job: LibraryJob; retry?: () => void; revealError?: boolean }) {
  const status = useRef<HTMLElement>(null);
  useEffect(() => {
    if (revealError && job.kind === 'error') status.current?.scrollIntoView({ block: 'nearest' });
  }, [job, revealError]);
  const source = job.source;
  const sourceHref = source ? `/p/${encodeURIComponent(source.path.slug)}?${new URLSearchParams({ tab: 'sources', source: source.id })}` : undefined;
  return <article ref={status} className="reader-job" aria-label="Import status">
    <h2>{job.title}</h2>
    <p role={job.kind === 'error' ? 'alert' : 'status'}>{job.text}</p>
    {job.kind === 'busy' && <progress aria-label="Preparing the book"/>}
    {job.photoChat && <a className="v7-button v7-primary" href={job.photoChat} rel="noreferrer" target="_blank">Open Claude to transcribe</a>}
    {job.kind !== 'busy' && sourceHref && <div className="flex flex-wrap gap-2">
      <Link className="v7-button v7-secondary" to={sourceHref}>Open Path Sources</Link>
      {retry && <Button onClick={retry}>Try again</Button>}
    </div>}
  </article>;
}
