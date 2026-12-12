import { useEffect, useId, useRef, useState, type ReactNode, type Ref } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ArrowRight, BookOpen, CalendarDays, Camera, FileText, Layers3, Plus, Sparkles } from 'lucide-react';
import { Link, useNavigate } from 'react-router';
import { chatLink } from '../../../lib/chat';
import { AppBar, Banner, ListRow, ProgressRow, Skeleton } from '../../../ui/v8';
import { v12On } from '../../../ui/v12/flag';
import { StudyTabs } from '../../../app/v7/StudyTabs';
import { isResearchReport, researchEnabled, researchHref } from '../../research/links';
import { LAYER_TITLE, READER_LAYERS, sectionPath } from '../shared/readingModel';
import { fileDetails } from './BookRows';
import { libraryBookHref } from './entry';
import { libraryPlansKey, useLibraryRowActions } from './useLibraryRowActions';
import { sourceUploadKind, type LibraryBook, type PathChoice } from './model';
import { type ImportEntry } from './V8AddBook';
import V8LibrarySearch from './V8LibrarySearch';
import './v8-library.css';

export type LibraryJob = {
  title: string;
  text: string;
  kind: 'busy' | 'done' | 'error';
  photoChat?: string;
  sourceId?: string;
  source?: LibraryBook['source'];
};
type Props = {
  books: readonly LibraryBook[];
  recent: readonly LibraryBook[];
  active?: LibraryBook;
  selectedBook: Ref<HTMLDivElement>;
  bookJob: LibraryJob | null;
  importJob: LibraryJob | null;
  loading: boolean;
  offline: boolean;
  error: boolean;
  unavailable: boolean;
  signedIn: boolean;
  owner: string | null;
  paths: readonly PathChoice[];
  onRetry: () => void;
  onRetryBook?: () => void;
  onAdd: (entry: ImportEntry) => void;
  importSheet?: ReactNode;
};

const primary = 'v8-control v8-action-button v8-primary';
const secondary = 'v8-control v8-action-button';
const sourceHref = (source: LibraryBook['source']) => `/p/${encodeURIComponent(source.path.slug)}?${new URLSearchParams({ tab: 'sources', source: source.id })}`;
const bookHref = (book: LibraryBook) => `/read/${encodeURIComponent(book.source.id)}`;
const planHref = (book: LibraryBook, plan?: string) => `${bookHref(book)}?${new URLSearchParams({ plan: '1', ...(plan && { planId: plan }) })}`;
const planDate = new Intl.DateTimeFormat(undefined, { month: 'long', day: 'numeric' });

function needsTranscription(book: LibraryBook) {
  return book.scanPageCount !== null && book.scanPageCount < (book.pageCount ?? 0) ||
    book.awaitingTranscription || (!book.source.hasText && book.source.status === 'ready' && sourceUploadKind(book.source) === 'pdf');
}

function statusFor(book: LibraryBook) {
  if (book.source.status === 'failed') return 'Import failed';
  if (book.source.status !== 'ready') return 'Import in progress';
  if (needsTranscription(book)) return 'Awaiting transcription';
  if (!book.sections.length) return 'Awaiting structure';
  if (book.progress === 100) return 'Completed';
  return ['Prepared', book.currentSection?.title, book.progress ? `${book.progress}% read` : null].filter(Boolean).join(' · ');
}

function readTime(book: LibraryBook) {
  if (!book.minutesLeft) return book.minutesLeft === 0 ? 'Done' : 'Time unavailable';
  return `~${book.minutesLeft} min left`;
}

function Cover({ book, hero = false }: { book: LibraryBook; hero?: boolean }) {
  return <span className={hero ? 'reader-v8-cover reader-v8-cover-hero' : 'reader-v8-cover'} data-format={book.kind} aria-hidden="true">
    {book.source.kind === 'problems' || book.source.kind === 'notes' || book.source.kind === 'slides' ? <FileText size={19}/> : <BookOpen size={19}/>}
    {hero && <span>{book.source.title}</span>}
  </span>;
}

function Layers({ book }: { book: LibraryBook }) {
  return <span className="reader-v8-book-layers" aria-label="Available layers">
    {READER_LAYERS.filter(layer => book.written.has(layer)).map(layer => <span key={layer} data-layer={layer}>{LAYER_TITLE[layer]}</span>)}
  </span>;
}

function Hero({ book, resume }: { book: LibraryBook; resume: boolean }) {
  return <section className="reader-v8-card reader-v8-hero" aria-labelledby="reader-v8-continue">
    <Cover book={book} hero/>
    <div className="reader-v8-hero-copy">
      <p id="reader-v8-continue" className="reader-v8-eyebrow">{resume ? 'Continue reading' : 'Ready to read'}</p>
      <h2>{book.source.title}</h2>
      <p className="reader-v8-subtle">{[book.currentSection?.title, `${book.progress}% complete`].filter(Boolean).join(' · ')}</p>
      <progress max={100} value={book.progress} aria-label={`${book.source.title} reading progress`}/>
      <Link className={primary} to={bookHref(book)}><ArrowRight size={18} aria-hidden="true"/>{resume ? 'Resume reading' : 'Start reading'}</Link>
    </div>
  </section>;
}

function EmptyLibrary({ paths, onAdd }: { paths: readonly PathChoice[]; onAdd: (entry: ImportEntry) => void }) {
  const [link, setLink] = useState('');
  const id = useId();
  const field = useRef<HTMLInputElement>(null);
  async function paste() {
    try {
      const text = (await navigator.clipboard?.readText())?.trim();
      if (text) setLink(text.slice(0, 2000));
    } catch { /* The field still accepts an ordinary paste. */ }
    field.current?.focus();
  }
  return <>
    <section className="reader-v8-card reader-v8-empty" aria-labelledby="reader-v8-empty">
      <span className="reader-v8-empty-icon" aria-hidden="true"><BookOpen size={22}/></span>
      <h2 id="reader-v8-empty">No reading material yet</h2>
      <p className="reader-v8-subtle">Start with a PDF, EPUB, Markdown, LaTeX, or an arXiv paper.</p>
      <form onSubmit={event => { event.preventDefault(); onAdd(link.trim() ? { mode: 'link', link } : { mode: 'file' }); }}>
        <label className="reader-v8-field" htmlFor={id}>arXiv link or ID
          <input ref={field} id={id} className="reader-v8-input" value={link} autoCapitalize="none" spellCheck={false}
            maxLength={2000} placeholder="2411.04120 or https://…" onChange={event => setLink(event.target.value)}/>
        </label>
        <button type="button" className={secondary} onClick={() => void paste()}>Paste a link from the Browser</button>
        <button type="submit" className={primary}><Plus size={18} aria-hidden="true"/>Add material</button>
      </form>
    </section>
    <section className="reader-v8-layer-guide" aria-label="Reading layers">
      <dl><div><dt>Original</dt><dd>Read the source with its own notation.</dd></div>
        <div><dt>Explained</dt><dd>Work through explanations alongside the source.</dd></div>
        <div><dt>Crash</dt><dd>Review a short version before an exam.</dd></div></dl>
    </section>
    <section className="reader-v8-books" aria-labelledby="reader-v8-paths">
      <h2 id="reader-v8-paths">Already studying a path?</h2>
      <Link className="reader-v8-path-link" to={paths.length === 1 ? `/p/${encodeURIComponent(paths[0].slug)}?tab=sources` : '/projects'}>
        <Layers3 size={19} aria-hidden="true"/><span><strong>Manage path sources</strong><small>Find readings linked to a study path</small></span><ArrowRight size={17} aria-hidden="true"/>
      </Link>
    </section>
  </>;
}

export function V8JobStatus({ job, retry }: { job: LibraryJob; retry?: () => void }) {
  const status = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (job.kind === 'error') status.current?.scrollIntoView?.({ block: 'nearest' });
  }, [job.kind]);
  if (job.kind === 'busy') return <div role="status"><ProgressRow title={job.title} detail={job.text}/></div>;
  if (job.kind === 'error') return <div ref={status}><Banner kind="error" title={<span role="alert">{job.text}</span>} onRetry={retry}/></div>;
  return <p role="status" className="reader-v8-subtle">{job.text}</p>;
}

function BookDetails({ book, job, read, retry }: { book: LibraryBook; job: LibraryJob | null; read: boolean; retry?: () => void }) {
  const scan = needsTranscription(book) || !!job?.photoChat || job?.kind === 'done';
  const claude = scan && (read || !!job?.photoChat) ? job?.photoChat ?? chatLink('claude',
    `Use the Lemma connector to transcribe the remaining pages of source ${book.source.short} on the Path ${book.source.path.slug}. Read the page images in order, flag illegible text, and save with save_pages.`) : null;
  const preparation = book.preparation;
  const written = preparation.explained + preparation.crash;
  const chapter = book.chapters.some(section => section.kind === 'chapter');
  const unit = chapter ? 'chapter' : 'section';
  const prepareFrom = preparation.next ? book.chapters[preparation.next - 1] : undefined;
  const prepareLayer = preparation.explained < preparation.total ? 'explained' : 'crash';
  const canOpen = read && book.sections.length > 0;
  return <article className="reader-v8-card reader-v8-details" aria-label={`${book.source.title} preparation`}>
    <header><Cover book={book}/><div><p className="reader-v8-eyebrow">{statusFor(book)}</p>
      <h2>{book.source.title}</h2><p className="reader-v8-subtle">{fileDetails(book)}</p></div></header>
    {job && <V8JobStatus job={job} retry={retry}/>}
    {scan && !job?.photoChat && <p className="reader-v8-subtle">The original pages are saved. Transcribe them to read and search the text.</p>}
    <Layers book={book}/>
    {!scan && preparation.total > 0 && <div className="reader-v8-preparation">
      {written > 0 && <p>Written by Claude</p>}
      <progress value={written} max={2 * preparation.total} aria-label="Claude preparation progress"/>
      <p className="reader-v8-subtle">Explained {preparation.explained} of {preparation.total} · Crash {preparation.crash} of {preparation.total}</p>
      {read && prepareFrom && <Link className={secondary} to={sectionPath(book.source.id, { sectionId: prepareFrom.id }, prepareLayer)}>
        <Sparkles size={17} aria-hidden="true"/>Prepare with Claude · {unit} {preparation.next} of {preparation.total}
      </Link>}
    </div>}
    {book.chapters.length > 0 && !scan && <details className="reader-v8-details-contents"><summary>Contents</summary>
      <ol>{book.sections.filter(section => ['part', 'chapter', 'section', 'subsection'].includes(section.kind)).map(section =>
        <li key={section.id}>{section.title || 'Untitled section'}</li>)}</ol>
    </details>}
    <footer>
      {claude && <a className={primary} href={claude} target="_blank" rel="noopener noreferrer"><Camera size={18} aria-hidden="true"/>Transcribe with Claude</a>}
      {canOpen && <Link className={claude ? secondary : primary} to={bookHref(book)}>{scan ? 'Open original' : 'Open book'}</Link>}
      <Link className={claude || canOpen ? secondary : primary} to={sourceHref(book.source)}>
        {researchEnabled() && isResearchReport(book.source.filename) ? 'Manage report' : 'Open path sources'}
      </Link>
    </footer>
  </article>;
}

export default function V8Library({ books, recent, active, selectedBook, bookJob, importJob, loading, offline, error,
  unavailable, signedIn, owner, paths, onRetry, onRetryBook, onAdd, importSheet }: Props) {
  const navigate = useNavigate();
  const rowActions = useLibraryRowActions(owner);
  const visible = books.filter(book => !rowActions.removing.has(book.source.id));
  const researchOn = researchEnabled();
  const reports = researchOn ? visible.filter(book => isResearchReport(book.source.filename)) : [];
  const shelves = [
    {id: 'reader-research', title: 'Research', books: reports},
    {id: 'reader-v8-all', title: 'Your books', books: reports.length ? visible.filter(book => !isResearchReport(book.source.filename)) : visible},
  ].filter(shelf => shelf.books.length > 0);
  const hasBooks = visible.length > 0;
  const studyPlans = useQuery({ queryKey: [...libraryPlansKey, owner], enabled: !!owner && hasBooks, staleTime: 30_000, retry: false,
    queryFn: async () => (await import('./live')).liveLibraryPlans() });
  const visibleBooks = new Map(visible.map(book => [book.source.id, book]));
  const plans = (studyPlans.data ?? []).flatMap(plan => {
    const book = visibleBooks.get(plan.sourceId);
    return book?.sections.length ? [{ ...plan, book }] : [];
  });
  const now = Date.now();
  const urgent = plans.some(plan => plan.examDate && Date.parse(plan.examDate) >= now && Date.parse(plan.examDate) - now <= 14 * 86_400_000);
  const studyPlanRows = plans.length > 0 && <section className="reader-v8-books" aria-labelledby="reader-v8-plans">
    <h2 id="reader-v8-plans">Study plans</h2>
    <ul className="reader-v8-book-list">{plans.map(plan => <li key={plan.id}>
      <ListRow title={`${plan.book.source.title} crash plan`} leading={<CalendarDays size={19}/>}
        subtitle={`${plan.blocks} ${plan.blocks === 1 ? 'block' : 'blocks'} · ${plan.examDate ? 'Exam on' : 'Finish by'} ${planDate.format(new Date(plan.examDate ?? plan.endsAt))}`}
        onOpen={() => void navigate(planHref(plan.book, plan.id))}/>
    </li>)}</ul>
  </section>;
  const empty = !hasBooks && !loading && !offline && !error;
  const ready = (book: LibraryBook) => signedIn && book.sections.length > 0 && !needsTranscription(book);
  const selected = active && visibleBooks.get(active.source.id);
  const resume = recent.find(book => visibleBooks.has(book.source.id) && ready(book) && book.progress < 100);
  const hero = resume ?? visible.find(book => ready(book) && book.progress < 100);
  const hrefFor = (book: LibraryBook) => ready(book) ? bookHref(book) : libraryBookHref(book.source.id);
  const open = (href: string) => { void navigate(href); };
  // V12 (frame reader-library): the Library is the Study hub's last tab, with a page head that carries Add material.
  const v12 = v12On(), v12Hub = v12 && !active && !unavailable;
  return <main id="main-content" className="v7-page reader-v8-library" aria-label="Library">
    <AppBar title={v12Hub ? 'Study' : 'Library'} onBack={active || unavailable ? () => open('/read') : undefined} eyebrow={v12 && !v12Hub ? 'Study' : undefined}
      actions={empty || v12 ? undefined : [{ label: 'Add material', icon: <Plus/>, onClick: () => onAdd({ mode: 'file' }) }]}/>
    {v12Hub && <StudyTabs current="library"/>}
    {v12Hub && <header className="reader-v12-head">
      <div><p className="v12-kicker">Reader</p><h2 className="v12-display">Library</h2></div>
      {!empty && <button type="button" className="v12-btn v12-primary" onClick={() => onAdd({ mode: 'file' })}>Add material</button>}
    </header>}
    <div className="reader-v8-library-content">
      {researchOn && <Link className={secondary} to={researchHref()}>Research runs</Link>}
      {offline && <Banner kind="offline" title="Connect to load the Library" onRetry={onRetry}/>}
      {error && <Banner kind="error" title="Could not load the Library" onRetry={onRetry}/>}
      {loading && !offline && <Skeleton rows={4} label="Loading the Library"/>}
      {unavailable && <p role="status">This source is unavailable in your Library.</p>}
      {importJob && !importSheet && <V8JobStatus job={importJob}/>}
      {selected ? <div ref={selectedBook} className="reader-v8-selected" role="group" aria-label={selected.source.title} tabIndex={-1}>
        <BookDetails book={selected} job={bookJob} read={signedIn} retry={onRetryBook}/>
      </div> : hero && <Hero book={hero} resume={!!resume}/>}
      {empty && <EmptyLibrary paths={paths} onAdd={onAdd}/>}
      {hasBooks && !selected && !hero && !v12Hub && <button type="button" className={primary} onClick={() => onAdd({mode: 'file'})}>
        <Plus size={18} aria-hidden="true"/>Add reading material
      </button>}
      {hasBooks && <>
        <V8LibrarySearch books={visible} owner={owner} hrefFor={hrefFor}/>
        {urgent && studyPlanRows}
        {shelves.map(shelf => <section key={shelf.id} className="reader-v8-books" aria-labelledby={shelf.id}>
          <h2 id={shelf.id}>{shelf.title}</h2>
          <ul className="reader-v8-book-list">{shelf.books.map(book => <li key={book.source.id}>
            <ListRow title={book.source.title} subtitle={<><span>{statusFor(book)}</span><Layers book={book}/></>}
              value={<span className="reader-v8-time" title={`Estimated time left in ${LAYER_TITLE[book.currentLayer]}`}>{readTime(book)}</span>}
              leading={<Cover book={book}/>} onOpen={() => open(hrefFor(book))}
              actions={ready(book) ? [
                ...(owner && book.unreadSections.length ? [{ label: 'Mark done', onClick: () => void rowActions.markDone(book), disabled: !!rowActions.marking }] : []),
                { label: 'Preparation details', onClick: () => open(libraryBookHref(book.source.id)) },
                { label: 'Open crash plan', onClick: () => open(planHref(book)) },
              ] : undefined} swipe={{ left: rowActions.remove(book) }}/>
          </li>)}</ul>
        </section>)}
        {!urgent && studyPlanRows}
      </>}
    </div>
    {importSheet}
  </main>;
}
