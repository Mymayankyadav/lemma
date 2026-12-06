import {lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState} from 'react';
import {Link, useNavigate} from 'react-router';
import {Bookmark, ChevronLeft, ChevronRight, List, Search, SquarePen} from 'lucide-react';
import {
  bookReadPercent, chapterFor, LAYER_TITLE, READER_LAYERS, sectionCount, sectionPath, siblingSections,
  type ReaderBook, type ReadingLayer, type ReadingPosition, type ReadingAnchor, type ReadingSection,
  type ProgressChange, type SectionIndex, type ReadingTarget,
} from '../shared/readingModel';
import type {SectionContent, WrittenLayer} from '../shared/readingContent';
import {ReadingBlocks, ReadingHeading} from './ReadingBlocks';
import ReaderContents from './ReaderContents';
import ReaderDialog from './ReaderDialog';
import {useReaderLayout} from './ReaderFrame';
import {useReadingSession} from './useReadingSession';

const PdfOriginal = lazy(() => import('./PdfOriginal'));
const dateFormat = new Intl.DateTimeFormat(undefined, {day: 'numeric', month: 'short', year: 'numeric'});

type Sheet = 'contents' | 'search' | 'bookmark' | 'ask' | 'original';
type Props = {
  book: ReaderBook;
  index: SectionIndex;
  section: ReadingSection;
  layer: ReadingLayer;
  content?: SectionContent;
  restore: ReadingAnchor | null;
  target?: string;
  page?: number;
  openPdf: boolean;
  error: boolean;
  retry: () => void;
  focus?: 'layer' | 'heading';
  loadPdf: () => Promise<string | null>;
  savePosition: (position: ReadingPosition) => Promise<void>;
  saveProgress: (change: ProgressChange) => Promise<void>;
};

function CitationList({book, written}: {book: ReaderBook; written: WrittenLayer}) {
  if (!written.citations.length) return null;
  return <nav className="reader-citations" aria-label="Original citations">
    {written.citations.map((citation, index) => <Link key={index}
      to={sectionPath(book.id, citation, 'original')} state={{readerFocus: 'heading'}}>
      {citation.label}
    </Link>)}
  </nav>;
}

function Attribution({written}: {written: WrittenLayer}) {
  if (!written.claude) return null;
  const date = written.writtenAt ? new Date(written.writtenAt) : undefined;
  return <p className="reader-attribution">Written by Claude{date && Number.isFinite(date.valueOf())
    ? <> · <time dateTime={date.toISOString()}>{dateFormat.format(date)}</time></> : null}</p>;
}

function labelForPage(page: number | undefined, pageCount: number | null) {
  if (page === undefined) return undefined;
  return 'p. ' + page + (pageCount ? ' of ' + pageCount : '');
}

export default function ReadingView(props: Props) {
  const {book, index, section, layer, content, restore, target, error, retry, loadPdf, savePosition, saveProgress} = props;
  const navigate = useNavigate();
  const layout = useReaderLayout();
  const wide = layout === 'wide';
  const [openSheet, setSheet] = useState<Sheet | null>(() => !wide && book.pdf && props.openPdf ? 'original' : null);
  const sheet = wide && (openSheet === 'original' || openSheet === 'contents') ? null : openSheet;
  const [page, setPage] = useState(props.page ?? restore?.page ?? section.pageFrom ?? (book.pdf ? 1 : undefined));
  const [pdfReady, setPdfReady] = useState(false);
  const [saveError, setSaveError] = useState(false);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const layerRef = useRef<HTMLButtonElement>(null);
  const {previous, next} = siblingSections(index, section);
  const {number, total} = sectionCount(index, section);
  const chapter = chapterFor(index, section);
  const pageLabel = labelForPage(page, book.pageCount);
  const percent = bookReadPercent(index, book.progress);
  const written = layer === 'original' ? undefined : content?.[layer];
  const heading = content?.original.blocks[0]?.type === 'heading' ? content.original.blocks[0] : undefined;
  const hasOriginalText = !!content?.original.blocks.some(block => block.type !== 'heading');
  const originalReady = hasOriginalText || pdfReady;
  const canRead = layer === 'original' ? originalReady : !!written;
  const readingVisible = sheet === 'original' ? pdfReady : !sheet && (canRead || (wide && originalReady));
  const sectionRead = book.progress.some(row => row.sectionId === section.id && row.layer === layer && row.state === 'done');
  const inlinePdf = book.pdf && layer === 'original' && !wide && !hasOriginalText;
  const resumedPdf = useRef(false);
  const session = useReadingSession({
    sectionId: section.id, layer, restore, target, page, ready: !!content && !error,
    trackTime: !!written || layer === 'original' || wide || book.pdf, timeLayer: written ? layer : 'original',
    timePaused: !readingVisible, knownPositionTime: book.position?.updatedAt,
    savePosition, saveProgress, reportError: () => setSaveError(true),
  });
  const {trackPdf} = session;
  const trackOriginal = useCallback((frame: HTMLElement, number: number) => {
    const cleanup = trackPdf(frame, number);
    setPdfReady(true);
    return () => { cleanup?.(); setPdfReady(false); };
  }, [trackPdf]);

  useEffect(() => {
    if (!content || resumedPdf.current) return;
    resumedPdf.current = true;
    if (book.pdf && restore?.pdfOffset !== undefined && !wide && !inlinePdf) setSheet('original');
  }, [book.pdf, content, restore, wide, inlinePdf]);

  useLayoutEffect(() => {
    if (props.focus === 'layer') layerRef.current?.focus({preventScroll: true});
    else if (props.focus === 'heading' && !target) headingRef.current?.focus({preventScroll: true});
  }, [props.focus, target]);

  function visit(target: ReadingTarget, nextLayer = layer, focus: Props['focus'] = 'heading') {
    session.flush();
    void navigate(sectionPath(book.id, target, nextLayer), {state: {readerFocus: focus}});
  }

  useEffect(() => {
    function keyboard(event: KeyboardEvent) {
      if ((sheet && sheet !== 'original') || event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
      const focused = event.target instanceof Element ? event.target : null;
      if (focused?.closest('input,textarea,select,[contenteditable]') || (sheet !== 'original' && focused?.closest('dialog'))) return;
      const key = event.key.toLowerCase();
      if (key === 'arrowleft' || key === 'arrowright') {
        if (sheet || focused?.closest('.reader-figure,.reader-pdf,[data-math-scroll]') || window.getSelection()?.isCollapsed === false) return;
        const scrollArea = focused?.closest('.reader-table,.reader-code');
        if (scrollArea && scrollArea.scrollWidth > scrollArea.clientWidth) return;
      }
      if (key === '/') {
        event.preventDefault();
        setSheet('search');
      } else if (key === 'l') {
        event.preventDefault();
        session.flush();
        const nextLayer = READER_LAYERS[(READER_LAYERS.indexOf(layer) + 1) % READER_LAYERS.length];
        void navigate(sectionPath(book.id, {sectionId: section.id, page}, nextLayer), {state: {readerFocus: 'layer'}});
      } else if (key === 'arrowleft' && previous) {
        event.preventDefault();
        session.flush();
        void navigate(sectionPath(book.id, {sectionId: previous.id}, layer), {state: {readerFocus: 'heading'}});
      } else if (key === 'arrowright' && next) {
        event.preventDefault();
        if (canRead) session.finish();
        void navigate(sectionPath(book.id, {sectionId: next.id}, layer), {state: {readerFocus: 'heading'}});
      }
    }
    window.addEventListener('keydown', keyboard);
    return () => window.removeEventListener('keydown', keyboard);
  }, [book.id, canRead, layer, navigate, next, page, previous, section.id, session, sheet]);

  function changePage(number: number) {
    setPage(number);
    session.changed({block: null, offset: 0, fraction: 0, page: number, pdfOffset: 0});
  }

  const original = book.pdf
    ? <Suspense fallback={<p className="reader-support" role="status">Opening original PDF…</p>}>
      <PdfOriginal loadUrl={loadPdf} page={page ?? 1} onPage={changePage} onReady={trackOriginal}/>
    </Suspense>
    : content ? <ReadingBlocks book={book.id} content={content.original} references={content.references} primary={false}/> : null;
  const minutes = section.minutes[layer];
  const metadata = [
    section.label && (section.label.startsWith('§') || !/^\d/.test(section.label) ? section.label : '§' + section.label),
    minutes !== undefined && Math.max(1, Math.round(minutes)) + ' min',
    number > 0 && total > 1 && number + ' of ' + total + (chapter ? ' in chapter' : ' in book'),
  ].filter(Boolean).join(' · ');
  const headerDetail = [
    chapter ? (chapter.label ? 'Ch. ' + chapter.label : chapter.title) : (section.label ?? null),
    pageLabel,
    percent > 0 && percent + '% read',
  ].filter(Boolean).join(' · ');

  const contents = <ReaderContents book={book} index={index} section={section} layer={layer} onVisit={() => setSheet(null)}/>;
  const ask = () => setSheet('ask');
  const openOriginal = () => {
    if (book.pdf && wide) document.getElementById('reader-original-title')?.focus({preventScroll: true});
    else if (book.pdf) setSheet('original');
    else visit({sectionId: section.id}, 'original');
  };

  const travel = <nav className="reader-travel" aria-label="Section navigation">
        {previous ? <Link to={sectionPath(book.id, {sectionId: previous.id}, layer)} state={{readerFocus: 'heading'}}
          aria-label={'Previous section, ' + previous.title} aria-keyshortcuts="ArrowLeft"><ChevronLeft size={16} aria-hidden="true"/>{previous.label ?? 'Previous'}</Link> : <span/>}
        {wide && <span className="reader-keys" aria-hidden="true"><kbd>←</kbd><kbd>→</kbd> section <kbd>/</kbd> search <kbd>L</kbd> layer</span>}
        {next ? <Link to={sectionPath(book.id, {sectionId: next.id}, layer)} state={{readerFocus: 'heading'}}
          aria-label={'Next section, ' + next.title} aria-keyshortcuts="ArrowRight" onClick={() => {if (canRead) session.finish();}}>
          {next.label ?? 'Next'}<ChevronRight size={16} aria-hidden="true"/>
        </Link> : content && !error && canRead ? <button type="button" className="reader-text-button"
          aria-disabled={sectionRead || undefined} onClick={() => {if (!sectionRead) session.finish();}}>
          <span aria-live="polite">{sectionRead ? 'Section read' : 'Finish section'}</span>
        </button> : <span/>}
  </nav>;

  return <div ref={session.root} className="reader-view" data-layout={layout} onClickCapture={event => {
    if (event.target instanceof Element && event.target.closest('a[href^="#/read/"]')) session.flush();
  }}>
    <header className="reader-top">
      <div className="reader-identity">
        <Link className="reader-icon" to={book.returnTo} aria-label="Back"><ChevronLeft size={20} aria-hidden="true"/></Link>
        <div><p className="reader-book-title" title={book.title}>{book.title}</p>
          {headerDetail && <p className="reader-meta">{headerDetail}</p>}
        </div>
      </div>
      <div className="reader-layers" role="group" aria-label="Reading layer">
        {READER_LAYERS.map(choice => <button key={choice} ref={layer === choice ? layerRef : undefined}
          type="button" aria-pressed={layer === choice} aria-keyshortcuts={layer === choice ? "L" : undefined} onClick={() => {
            if (choice !== layer) visit({sectionId: section.id, page}, choice, 'layer');
          }}>{LAYER_TITLE[choice]}</button>)}
      </div>
      <div className="reader-actions">
        <button type="button" className="reader-icon reader-search-toggle" aria-label="Search book" aria-keyshortcuts="/"
          aria-haspopup="dialog" onClick={() => setSheet('search')}>
          <Search size={18} aria-hidden="true"/>{wide && <><span>Search book</span><kbd aria-hidden="true">/</kbd></>}
        </button>
        <button type="button" className="reader-icon reader-bookmark" aria-label="Bookmark" aria-haspopup="dialog" onClick={() => setSheet('bookmark')}>
          <Bookmark size={18} aria-hidden="true"/>
        </button>
        {!wide && <button type="button" className="reader-icon" aria-label="Contents" aria-haspopup="dialog" onClick={() => setSheet('contents')}>
          <List size={20} aria-hidden="true"/>
        </button>}
      </div>
    </header>

    <div className="reader-panes">
      {wide && <aside className="reader-contents-pane" aria-labelledby="reader-contents-title">
        <h2 id="reader-contents-title">Contents</h2>{contents}
      </aside>}
      <div ref={session.scroller} className="reader-section-scroll" data-reader-scroll data-reader-pdf-scroll={inlinePdf || undefined}
        tabIndex={0} role="region" aria-labelledby="reader-section-title">
        <article className="reader-section">
          <header className="reader-section-heading">
            {metadata && <p>{metadata}</p>}
            <h1 id="reader-section-title" tabIndex={-1} ref={headingRef} data-reader-anchor={layer === 'original' ? heading?.id : undefined}>
              {heading && content && !book.pdf ? <ReadingHeading book={book.id} content={content.original} references={content.references}/> : section.title}
            </h1>
          </header>
          {saveError && <p className="reader-support" role="status">Reading progress could not sync yet.</p>}
          {error ? <div className="reader-message">
            <p role="status">This section could not be opened.</p>
            <button type="button" className="reader-control" onClick={retry}>Try again</button>
          </div> : !content ? <p className="reader-support" role="status">Opening section…</p> : layer === 'original' ? <>
            {book.pdf && !wide && !inlinePdf && <button type="button" className="reader-control reader-open-original" onClick={openOriginal} aria-haspopup="dialog">Original page</button>}
            {inlinePdf ? (sheet === 'original' ? null : original) : !hasOriginalText && <p className="reader-support">
              {book.pdf ? 'The original page is in the side panel.' : 'This section has no original text.'}
            </p>}
            <ReadingBlocks book={book.id} content={content.original} references={content.references} omitHeading/>
          </> : written ? <>
            <div className="reader-written-meta"><Attribution written={written}/>
              <button type="button" className="reader-text-button" onClick={openOriginal}>Show original</button>
            </div>
            {written.stale && <p className="reader-support">The original changed after this layer was written.</p>}
            <ReadingBlocks book={book.id} content={written} references={content.references} layer={layer}/>
            <CitationList book={book} written={written}/>
          </> : <div className="reader-message">
            <p>{LAYER_TITLE[layer]} hasn’t been written for this section yet.</p>
            <button type="button" className="reader-control" onClick={ask} aria-haspopup="dialog">Ask Claude</button>
          </div>}
          {!wide && travel}
        </article>
      </div>
      {wide && <aside className="reader-original-pane" data-reader-scroll aria-labelledby="reader-original-title">
        <h2 id="reader-original-title" data-reader-scroll-heading tabIndex={-1}>{book.pdf ? 'Original page' : 'Original'}</h2>
        <div className="reader-original-body">{original}</div>
      </aside>}
      {wide && travel}
    </div>

    {!wide && <footer className="reader-askbar">
      <button type="button" className="reader-ask-prompt" onClick={ask} aria-haspopup="dialog">
        <span aria-hidden="true"/>Ask Claude about this section…
      </button>
      <button type="button" className="reader-icon reader-ask-icon" onClick={ask} aria-label="Ask Claude" aria-haspopup="dialog">
        <SquarePen size={17} aria-hidden="true"/>
      </button>
    </footer>}

    {sheet && <ReaderDialog key={sheet} title={{contents: 'Contents', search: 'Search book', bookmark: 'Bookmark', ask: 'Ask Claude', original: 'Original page'}[sheet]}
      onClose={() => setSheet(null)}>
      {sheet === 'contents' ? contents : sheet === 'original' ? original :
        <p className="reader-support">{{search: 'Book search is coming soon.', bookmark: 'Reader bookmarks are coming soon.', ask: 'Asking Claude from the reader is coming soon.'}[sheet]}</p>}
    </ReaderDialog>}
  </div>;
}
