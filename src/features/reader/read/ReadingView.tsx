import {lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState} from 'react';
import {Link, useNavigate} from 'react-router';
import {BookOpen, Bookmark, ChevronLeft, ChevronRight, List, Search, SquarePen, X} from 'lucide-react';
import {Dock} from '../../../ui/v7/Dock';
import {recentSessionForMountedView} from '../../../ui/v7/recentScope';
import {MiniBrowserPrompt} from '../../mini/MiniBrowserPrompt';
import {handleWorkspaceBrowserLink} from '../../mini/workspaceLinks';
import {useMiniBrowserLayout} from '../../mini/useMiniBrowserLayout';
import {
  bookReadPercent, chapterFor, LAYER_TITLE, READER_LAYERS, sectionCount, sectionPath, siblingSections,
  type ReaderBook, type ReadingLayer, type ReadingPosition, type ReadingAnchor, type ReadingSection,
  type ProgressChange, type SectionIndex, type ReadingTarget,
} from '../shared/readingModel';
import type {SectionContent, WrittenLayer} from '../shared/readingContent';
import AskPanel from '../ask/AskPanel';
import PassageActions, {type PassageEdit} from '../ask/PassageActions';
import PassageEditor, {type EditPassage} from '../ask/PassageEditor';
import ReadAlongPanel from '../ask/ReadAlongPanel';
import {canHighlightPassage, sectionPassage, type AskIntent, type Passage} from '../ask/model';
import {usePassageAsk} from '../ask/usePassageAsk';
import type {ReadAlong} from '../ask/useReadAlong';
import {ReadingBlocks, ReadingHeading} from './ReadingBlocks';
import ReaderContents from '../tools/ReaderContents';
import ReaderDialog from './ReaderDialog';
import {useReaderLayout} from './ReaderFrame';
import {useReadingSession} from './useReadingSession';
import ReaderSearch from '../tools/ReaderSearch';
import {ReaderSearchPassage, useReaderSearchHighlight} from '../tools/ReaderSearchHighlight';
import type {ReaderSearchFocus, ReaderSearchHit} from '../tools/search';
import {MarkToolbar, MarksPanel, ReaderMarkPassage, useReaderMarks} from '../tools/ReaderMarks';
import {ReaderReferencePeek, useReaderPeek, type OpenReaderPeek} from '../tools/ReaderReferencePeek';
import {OriginalCitations} from '../tools/ReaderReferenceLink';
import '../tools/readerToolPlacement.css';
import '../ask/ask.css';

const PdfOriginal = lazy(() => import('./PdfOriginal'));
const dateFormat = new Intl.DateTimeFormat(undefined, {day: 'numeric', month: 'short', year: 'numeric'});

type Sheet = 'contents' | 'search' | 'marks' | 'ask' | 'original' | 'share';
type Props = {
  book: ReaderBook;
  ownerId: string;
  projectSlug?: string;
  sharing: ReadAlong;
  sourceVersion?: number;
  hasOriginalPdf?: boolean;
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
  searchFocus?: ReaderSearchFocus;
  mark?: string;
  loadPdf: () => Promise<string | null>;
  loadSection: (sectionId: string) => Promise<SectionContent>;
  loadPageTargets?: (signal: AbortSignal) => Promise<ReadonlyMap<number, ReadingTarget>>;
  savePosition: (position: ReadingPosition) => Promise<void>;
  saveProgress: (change: ProgressChange) => Promise<void>;
};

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
  const {book, index, section, layer, content, restore, target, error, retry, loadPdf, savePosition, saveProgress, ownerId, sharing} = props;
  const navigate = useNavigate();
  const layout = useReaderLayout();
  const wide = layout === 'wide';
  const [openSheet, setSheet] = useState<Sheet | null>(() => !wide && book.pdf && props.openPdf ? 'original' : null);
  const sheet = wide && (openSheet === 'original' || openSheet === 'contents') ? null : openSheet;
  const asking = sheet === 'ask';
  const [page, setPage] = useState(props.page ?? restore?.page ?? section.pageFrom ?? (book.pdf ? 1 : undefined));
  const [renderedPdfPage, setRenderedPdfPage] = useState<number>();
  const pdfReady = renderedPdfPage !== undefined;
  const [saveError, setSaveError] = useState(false);
  const [passageStatus, setPassageStatus] = useState('');
  const [browserScope] = useState(recentSessionForMountedView);
  const [editor, setEditor] = useState<EditPassage | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const originalHeadingRef = useRef<HTMLHeadingElement>(null);
  const focusOriginal = useRef(false);
  const layerRef = useRef<HTMLButtonElement>(null);
  const askRef = useRef<HTMLButtonElement>(null);
  const askTitle = useRef<HTMLHeadingElement>(null);
  const ask = usePassageAsk(ownerId, book.id, book.title, section.id, asking, sharing.attached);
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
  const readingVisible = !editor && (sheet === 'original' ? pdfReady
    : (!sheet || wide && asking) && (canRead || (wide && originalReady)));
  const sectionRead = book.progress.some(row => row.sectionId === section.id && row.layer === layer && row.state === 'done');
  const inlinePdf = book.pdf && layer === 'original' && !wide && !hasOriginalText;
  const resumedPdf = useRef(false);
  const session = useReadingSession({
    sectionId: section.id, layer, restore, target, page, ready: !!content && !error,
    trackTime: !!written || layer === 'original' || wide || book.pdf, timeLayer: written ? layer : 'original',
    timePaused: !readingVisible, knownPositionTime: book.position?.updatedAt,
    savePosition, saveProgress, reportError: () => setSaveError(true),
  });
  useMiniBrowserLayout(session.root);
  const marks = useReaderMarks({book, ownerId: props.ownerId, sourceVersion: props.sourceVersion,
    index, section, layer, page, root: session.root, targetMark: props.mark,
    content, loadSection: props.loadSection, loadPdf});
  useLayoutEffect(() => {
    if (marks.targetPage && marks.targetPage !== page) changePage(marks.targetPage);
  }, [marks.targetPage]);
  const {peek, open: peekReference, close: closeReference} = useReaderPeek({
    book, section, content, loadSection: props.loadSection,
  });
  const openReference: OpenReaderPeek = (...args) => {
    const opened = peekReference(...args);
    if (opened && asking) setSheet(null);
    return opened;
  };
  useLayoutEffect(() => {
    if (peek || asking || !focusOriginal.current) return;
    focusOriginal.current = false;
    originalHeadingRef.current?.focus({preventScroll: true});
  }, [peek, asking]);
  const searchFallback = useReaderSearchHighlight(session.root, props.searchFocus, content, book.pdf);
  const {trackPdf} = session;
  const trackOriginal = useCallback((frame: HTMLElement, number: number) => {
    const cleanup = trackPdf(frame, number);
    setRenderedPdfPage(number);
    return () => { cleanup?.(); setRenderedPdfPage(undefined); };
  }, [trackPdf]);

  useEffect(() => {
    if (!content || resumedPdf.current) return;
    resumedPdf.current = true;
    if (book.pdf && restore?.pdfOffset !== undefined && !wide && !inlinePdf) setSheet('original');
  }, [book.pdf, content, restore, wide, inlinePdf]);

  useLayoutEffect(() => {
    if (props.focus === 'layer') layerRef.current?.focus({preventScroll: true});
    else if (props.focus === 'heading' && !target && !props.searchFocus) headingRef.current?.focus({preventScroll: true});
  }, [props.focus, props.searchFocus, target]);
  useLayoutEffect(() => {
    if (wide && asking) askTitle.current?.focus({preventScroll: true});
  }, [wide, asking]);

  const markActionsVisible = !!marks.selection;
  useLayoutEffect(() => {
    if (!markActionsVisible) return;
    const container = session.root.current;
    const dock = container?.querySelector('.reader-mark-selection');
    if (!container || !dock) return;
    const measure = () => container.style.setProperty('--reader-mark-actions-height', `${dock.getBoundingClientRect().height}px`);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(dock);
    return () => {
      observer.disconnect();
      container.style.removeProperty('--reader-mark-actions-height');
    };
  }, [markActionsVisible, session.root, sheet]);

  useEffect(() => {
    if (!passageStatus) return;
    const timeout = window.setTimeout(() => setPassageStatus(''), 4500);
    return () => window.clearTimeout(timeout);
  }, [passageStatus]);

  const closeAsk = useCallback(() => {
    setSheet(null);
    askRef.current?.focus({preventScroll: true});
  }, []);

  function visit(target: ReadingTarget, nextLayer = layer, focus: Props['focus'] = 'heading') {
    session.flush();
    void navigate(sectionPath(book.id, target, nextLayer), {state: {readerFocus: focus}});
  }

  function visitSearch(hit: ReaderSearchHit, query: string) {
    session.flush();
    setSheet(null);
    void navigate(sectionPath(hit.bookId, hit, hit.layer), {
      state: {readerFocus: 'heading', readerSearch: {hit, query}},
    });
  }

  useEffect(() => {
    function keyboard(event: KeyboardEvent) {
      if (event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
      if (wide && asking && event.key === 'Escape' && !session.root.current?.querySelector('dialog[open]')) {
        event.preventDefault();
        closeAsk();
        return;
      }
      if ((sheet && sheet !== 'original') || editor) return;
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
  }, [asking, book.id, canRead, closeAsk, editor, layer, navigate, next, page, previous, section.id, session, sheet, wide]);

  function changePage(number: number) {
    setPage(number);
    session.changed({block: null, offset: 0, fraction: 0, page: number, pdfOffset: 0});
  }

  const original = book.pdf
    ? <div data-reader-mark-layer="original" data-reader-mark-pdf=""><Suspense fallback={<p className="reader-support" role="status">Opening original PDF…</p>}>
      <PdfOriginal key={props.sourceVersion} loadUrl={loadPdf} page={page ?? 1} onPage={changePage} onReady={trackOriginal}/>
    </Suspense></div>
    : content ? <div data-reader-mark-layer="original" data-reader-passage="original"><ReadingBlocks book={book.id} content={content.original}
      references={content.references} primary={false} onReference={openReference}/></div> : null;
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

  function showAsk() {
    if (peek) closeReference({restoreFocus: false});
    setSheet('ask');
  }
  function openAsk() {
    if (!ask.pinned) ask.pin(sectionPassage(section, layer, page));
    showAsk();
  }
  function matchingMarkAnchor(passage: Passage) {
    const selected = marks.selection;
    return selected?.surface.layer === passage.layer && selected.anchor?.exact === passage.anchor.exact
      ? selected.anchor : passage.anchor;
  }
  function askPassage(passage: Passage, question: string, intent: AskIntent) {
    const pinned = {...passage, anchor: matchingMarkAnchor(passage)};
    if (ask.pinAndSend(pinned, question, intent)) showAsk();
  }
  async function editPassage(passage: Passage, kind: PassageEdit) {
    const anchor = matchingMarkAnchor(passage);
    setPassageStatus('');
    if (kind !== 'highlight') {
      setEditor({kind, passage: {...passage, anchor}});
      return;
    }
    if (!canHighlightPassage(passage)) {
      setPassageStatus('Select up to 500 characters to highlight.');
      return;
    }
    const saved = await marks.create({kind, layer: passage.layer, anchor, colour: 'yellow'});
    setPassageStatus(saved ? 'Passage highlighted.' : 'Could not save the highlight. Select the passage and try again.');
  }
  function share() {
    setSheet('share');
    if (sharing.canStart && !sharing.busy && !sharing.needsEnable) {
      session.flush();
      void sharing.start();
    }
  }
  const openOriginal = () => {
    if (book.pdf && wide) {
      if (peek || asking) {
        focusOriginal.current = true;
        if (peek) closeReference({restoreFocus: false});
        if (asking) setSheet(null);
      } else {
        originalHeadingRef.current?.focus({preventScroll: true});
      }
    } else if (book.pdf) setSheet('original');
    else visit({sectionId: section.id}, 'original');
  };
  const conversation = <AskPanel owner={ownerId} book={book.id} pdf={props.hasOriginalPdf ?? book.pdf} section={section} index={index}
    structureVersion={book.structureVersion} sourceVersion={props.sourceVersion} loadPageTargets={props.loadPageTargets}
    ask={ask} attached={sharing.attached} edit={setEditor}/>;
  const selectionActions = <>
    <PassageActions root={session.root} section={section.id} sending={ask.sending} onAsk={askPassage}
      onEdit={(passage, kind) => {void editPassage(passage, kind);}}/>
    <Dock className={passageStatus ? 'reader-passage-notice fixed' : 'sr-only'} role="status">{passageStatus}</Dock>
  </>;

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

  return <div ref={session.root} className="reader-view" data-layout={layout} data-mini-browser-from="reader"
    onClick={event => handleWorkspaceBrowserLink(event, {scope: browserScope, from: 'reader', miniOnly: true})}
    onClickCapture={event => {
    if (event.target instanceof Element && event.target.closest('a[href^="#/read/"]')) session.flush();
    handleWorkspaceBrowserLink(event, {scope: browserScope, from: 'reader', miniOnly: true, nestedOnly: true});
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
        <button type="button" className="reader-icon reader-share-toggle" aria-label="Read with Claude" title="Read with Claude"
          aria-haspopup="dialog" data-connected={sharing.attached || undefined} onClick={share}>
          <BookOpen size={18} aria-hidden="true"/>
        </button>
        {wide && <button type="button" ref={askRef} className="reader-icon" aria-label="Ask the book" title="Ask the book"
          aria-expanded={asking} onClick={asking ? closeAsk : openAsk}><SquarePen size={18} aria-hidden="true"/></button>}
        <button type="button" className="reader-icon reader-search-toggle" aria-label="Search book" aria-keyshortcuts="/"
          aria-haspopup="dialog" onClick={() => setSheet('search')}>
          <Search size={18} aria-hidden="true"/>{wide && <><span>Search book</span><kbd aria-hidden="true">/</kbd></>}
        </button>
        <button type="button" className="reader-icon reader-bookmark" aria-label="Marks" aria-haspopup="dialog" onClick={() => setSheet('marks')}>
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
      <div ref={session.scroller} className="reader-section-scroll" data-reader-scroll data-reader-pdf-scroll={inlinePdf || undefined} tabIndex={0} role="region" aria-labelledby="reader-section-title">
        <article className="reader-section" data-reader-mark-layer={layer === 'original' ? 'original' : undefined}
          data-reader-passage={layer === 'original' && content && !error ? 'original' : undefined}
          data-reader-page={book.pdf ? page : undefined}>
          {content && !error && <MarkToolbar marks={marks} onOpenMarks={() => setSheet('marks')}/>}
          {saveError && <p className="reader-support" role="status">Reading progress could not sync yet.</p>}
          {content && !error && layer === 'original' && book.pdf && !wide && !inlinePdf &&
            <button type="button" className="reader-control reader-open-original" onClick={openOriginal} aria-haspopup="dialog">Original page</button>}
          <header className="reader-section-heading">
            {metadata && <p data-reader-mark-ignore="" data-reader-passage-ignore="">{metadata}</p>}
            <h1 id="reader-section-title" tabIndex={-1} ref={headingRef} data-reader-anchor={layer === 'original' ? heading?.id : undefined}
              data-reader-mark-page={layer === 'original' && !book.pdf ? heading?.page : undefined}>
              {heading && content && !book.pdf ? <ReadingHeading book={book.id} content={content.original}
                references={content.references} onReference={openReference}/> : section.title}
            </h1>
          </header>
          {error ? <div className="reader-message">
            <p role="status">This section could not be opened.</p>
            <button type="button" className="reader-control" onClick={retry}>Try again</button>
          </div> : !content ? <p className="reader-support" role="status">Opening section…</p> : layer === 'original' ? <>
            {inlinePdf ? (sheet === 'original' ? null : original) : !hasOriginalText && <p className="reader-support">
              {book.pdf ? 'The original page is in the side panel.' : 'This section has no original text.'}
            </p>}
            <div className="reader-mark-blocks"><ReadingBlocks book={book.id} content={content.original}
              references={content.references} omitHeading onReference={openReference}/></div>
          </> : written ? <>
            <div className="reader-written-meta"><Attribution written={written}/>
              <button type="button" className="reader-text-button" onClick={openOriginal}>Show original</button>
            </div>
            {written.stale && <p className="reader-support">The original changed after this layer was written.</p>}
            <div data-reader-mark-layer={layer} data-reader-passage={layer} data-reader-page={book.pdf ? page : undefined}>
              <ReadingBlocks book={book.id} content={written}
              references={content.references} layer={layer} onReference={openReference}/></div>
            <OriginalCitations book={book.id} written={written} onReference={openReference}/>
          </> : <div className="reader-message">
            <p>{LAYER_TITLE[layer]} hasn’t been written for this section yet.</p>
            <button type="button" className="reader-control" onClick={openAsk} aria-haspopup={wide ? undefined : 'dialog'}>Ask Claude</button>
          </div>}
          <ReaderSearchPassage focus={props.searchFocus} fallback={searchFallback}/>
          {!wide && travel}
        </article>
      </div>
      {wide && (asking ? <aside className="reader-original-pane reader-ask-aside" aria-labelledby="reader-ask-title">
        <header><h2 ref={askTitle} id="reader-ask-title" tabIndex={-1}>Ask Claude</h2>
          <button type="button" className="reader-icon" onClick={closeAsk} aria-label="Close ask claude"><X size={19} aria-hidden="true"/></button>
        </header>
        {conversation}
      </aside> : peek ? <ReaderReferencePeek book={book.id} peek={peek} close={closeReference} wide/> :
        <aside className="reader-original-pane" data-reader-scroll aria-labelledby="reader-original-title">
        <h2 id="reader-original-title" ref={originalHeadingRef} data-reader-scroll-heading tabIndex={-1}>{book.pdf ? 'Original page' : 'Original'}</h2>
        <div className="reader-original-body">{original}</div>
      </aside>)}
      {wide && travel}
    </div>

    {!wide && peek && <ReaderReferencePeek book={book.id} peek={peek} close={closeReference} wide={false}/>}

    {!wide && <footer className="reader-askbar">
      <button type="button" ref={askRef} className="reader-ask-prompt" onClick={openAsk} aria-haspopup="dialog">
        <span aria-hidden="true"/>Ask Claude about this section…
      </button>
      <button type="button" className="reader-icon reader-ask-icon" onClick={openAsk} aria-label="Ask Claude" aria-haspopup="dialog">
        <SquarePen size={17} aria-hidden="true"/>
      </button>
    </footer>}

    {sheet && !(wide && asking) && <ReaderDialog key={sheet}
      title={{contents: 'Contents', search: 'Search book', marks: 'Marks', ask: 'Ask Claude', original: 'Original page', share: 'Read with Claude'}[sheet]}
      onClose={() => setSheet(null)}>
      {sheet === 'contents' ? contents : sheet === 'original' ? <>
        {marks.targetPassage && marks.targetPassage.page === page && page === renderedPdfPage &&
          <ReaderMarkPassage passage={marks.targetPassage}/>}
        {props.searchFocus && ['page', 'label'].includes(props.searchFocus.hit.kind) && props.searchFocus.hit.layer === 'original' &&
          props.searchFocus.hit.page === page && <ReaderSearchPassage focus={props.searchFocus} fallback/>}
        {original}
        {selectionActions}
      </> :
        sheet === 'search' ? <ReaderSearch book={book} ownerId={ownerId} sourceVersion={props.sourceVersion}
          sectionId={section.id} content={content} onVisit={visitSearch}/> :
        sheet === 'marks' ? <MarksPanel marks={marks}/> :
        sheet === 'ask' ? conversation : <ReadAlongPanel sharing={sharing} index={index} section={section}/>}
    </ReaderDialog>}
    {editor && <ReaderDialog title={editor.kind === 'note' ? 'Note on this passage' : 'Make a card'} onClose={() => setEditor(null)}>
      <PassageEditor edit={editor} owner={ownerId} book={book.id} projectSlug={props.projectSlug}
        onSave={message => {setEditor(null); setPassageStatus(message);}}/>
    </ReaderDialog>}
    {sheet !== 'original' && selectionActions}
    <MiniBrowserPrompt/>
  </div>;
}
