import {lazy, Suspense, useCallback, useEffect, useId, useLayoutEffect, useRef, useState} from 'react';
import {Link, useNavigate} from 'react-router';
import {BookOpen, Bookmark, ChevronDown, ChevronLeft, ChevronRight, List, Search, SlidersHorizontal, SquarePen, X} from 'lucide-react';
import {isFlagOn} from '../../../flags';
import type {ReaderColour} from '../../../data/reader';
import {Dock} from '../../../ui/v7/Dock';
import {recentSessionForMountedView} from '../../../ui/v7/recentScope';
import {AppBar, Banner, Segmented, Sheet as V8Sheet, Skeleton} from '../../../ui/v8';
import {ReaderModeButton} from './ReaderModeButton';
import {v12On} from '../../../ui/v12/flag';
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
import {AskSheet} from '../ask/AskSheet';
import {MarginAnswers} from '../ask/MarginAnswers';
import PassageActions, {type PassageEdit} from '../ask/PassageActions';
import PassageEditor, {type EditPassage} from '../ask/PassageEditor';
import ReadAlongPanel from '../ask/ReadAlongPanel';
import {canHighlightPassage, sectionPassage, type AskIntent, type Passage} from '../ask/model';
import {usePassageAsk} from '../ask/usePassageAsk';
import type {ReadAlong} from '../ask/useReadAlong';
import {ReadingBlocks, ReadingHeading} from './ReadingBlocks';
import ReaderContents, {V8ReaderContents} from '../tools/ReaderContents';
import ReaderDialog from './ReaderDialog';
import {useReaderLayout} from './ReaderFrame';
import {useReadingSession} from './useReadingSession';
import ReaderSearch, {V8ReaderFind} from '../tools/ReaderSearch';
import {ReaderSearchPassage, useReaderSearchHighlight} from '../tools/ReaderSearchHighlight';
import type {ReaderFindSession, ReaderSearchFocus, ReaderSearchHit} from '../tools/search';
import {MarkToolbar, MarksPanel, ReaderMarkPassage, useReaderMarks, V8MarksPanel} from '../tools/ReaderMarks';
import {ReaderReferencePeek, useReaderPeek, type OpenReaderPeek} from '../tools/ReaderReferencePeek';
import {OriginalCitations} from '../tools/ReaderReferenceLink';
import {ReaderDisplaySheet, useReaderDisplay} from './ReaderDisplay';
import {useReaderChrome} from './useReaderChrome';
import {useReaderPaneSync} from './useReaderPaneSync';
import '../tools/readerToolPlacement.css';
import '../ask/ask.css';
import './readerV8.css';

const PdfOriginal = lazy(() => import('./PdfOriginal'));
const dateFormat = new Intl.DateTimeFormat(undefined, {day: 'numeric', month: 'short', year: 'numeric'});

type Sheet = 'contents' | 'search' | 'marks' | 'ask' | 'original' | 'share' | 'display';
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
  findSession?: ReaderFindSession;
  askOnOpen?: boolean;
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
  const v8 = isFlagOn('v8Look');
  const layout = useReaderLayout();
  const wide = layout === 'wide';
  const findInText = v8 && !!props.findSession && !!props.searchFocus &&
    (props.searchFocus.hit.kind === 'section' || props.searchFocus.hit.kind === 'layer');
  const [openSheet, setSheet] = useState<Sheet | null>(() => !wide && book.pdf && props.openPdf && !findInText ? 'original' : null);
  const [v8AskOpen, setV8AskOpen] = useState(v8 && !!props.askOnOpen);
  const [v8FindOpen, setV8FindOpen] = useState(v8 && !!props.findSession);
  const [v8OriginalOpen, setV8OriginalOpen] = useState(v8 && wide && book.pdf && !findInText && (props.openPdf || restore?.pdfOffset !== undefined));
  const [inlineOriginal, setInlineOriginal] = useState(false);
  const [originalReveal, setOriginalReveal] = useState(0);
  const originalTextId = useId();
  const originalTextRef = useRef<HTMLElement>(null);
  const [answerRequest, setAnswerRequest] = useState<{passage: Passage; id: number} | null>(null);
  const originalPane = useRef<HTMLElement>(null);
  const sheet = wide && (openSheet === 'original' || openSheet === 'contents') ? null : openSheet;
  const finding = v8 ? v8FindOpen : sheet === 'search';
  const splitOriginal = v8 && wide && v8OriginalOpen && book.pdf;
  const asking = v8 ? v8AskOpen : sheet === 'ask';
  const [page, setPage] = useState(props.page ?? restore?.page ?? section.pageFrom ?? (book.pdf ? 1 : undefined));
  const [renderedPdfPage, setRenderedPdfPage] = useState<number>();
  const pdfReady = renderedPdfPage !== undefined;
  const [saveError, setSaveError] = useState(false);
  const [passageStatus, setPassageStatus] = useState('');
  const [browserScope] = useState(recentSessionForMountedView);
  const [editor, setEditor] = useState<EditPassage | null>(null);
  const [highlighting, setHighlighting] = useState<Passage | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const originalHeadingRef = useRef<HTMLHeadingElement>(null);
  const focusOriginal = useRef(false);
  const layerRef = useRef<HTMLButtonElement>(null);
  const [modeSheetOpen,setModeSheetOpen]=useState(false);
  const askRef = useRef<HTMLButtonElement>(null);
  const askTitle = useRef<HTMLHeadingElement>(null);
  useLayoutEffect(() => {
    // A menu request may originate far below the inline comparison. The
    // request counter also reveals a comparison that is already open.
    if (originalReveal) originalTextRef.current?.scrollIntoView?.({block: 'nearest'});
  }, [originalReveal]);
  const [askDraft, setAskDraft] = useState<{question: string; intent: AskIntent; followUp: boolean; range?: Range}>({question: '', intent: 'question', followUp: false});
  const [findFocus, setFindFocus] = useState(props.searchFocus);
  const searchFocus = v8 ? findFocus : props.searchFocus;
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
    : v8 ? canRead && !asking && sheet !== 'marks' && sheet !== 'share'
    : (!sheet || wide && asking) && (canRead || (wide && originalReady)));
  const sectionRead = book.progress.some(row => row.sectionId === section.id && row.layer === layer && row.state === 'done');
  const inlinePdf = book.pdf && layer === 'original' && (!wide || v8) && !hasOriginalText && !splitOriginal;
  const resumedPdf = useRef(false);
  const session = useReadingSession({
    sectionId: section.id, layer, restore, target, page, ready: !!content && !error,
    trackTime: !!written || layer === 'original' || wide || book.pdf, timeLayer: written ? layer : 'original',
    timePaused: !readingVisible, knownPositionTime: book.position?.updatedAt, previewingPassage: v8 && asking && !!askDraft.range,
    savePosition, saveProgress, reportError: () => setSaveError(true),
  });
  const ask = usePassageAsk(ownerId, book.id, book.title, section.id, v8 || asking, sharing.attached, session.root,
    props.hasOriginalPdf ? {loadUrl: loadPdf, version: props.sourceVersion} : undefined);
  useMiniBrowserLayout(session.root);
  const chrome = useReaderChrome(session.scroller, v8, modeSheetOpen || !!sheet || asking || !!editor || !!highlighting,
    splitOriginal ? originalPane : undefined);
  const display = useReaderDisplay(session.scroller, v8);
  useReaderPaneSync(session.scroller, originalPane, splitOriginal, asking || !!editor || !!sheet || finding);
  const marks = useReaderMarks({book, ownerId: props.ownerId, sourceVersion: props.sourceVersion,
    index, section, layer, page, root: session.root, targetMark: props.mark,
    content, loadSection: props.loadSection, loadPdf, flashTarget: v8});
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
  const searchFallback = useReaderSearchHighlight(session.root, searchFocus, content, book.pdf, v8);
  const {trackPdf} = session;
  const trackOriginal = useCallback((frame: HTMLElement, number: number) => {
    // The shared Sheet scrolls its body. Register that actual viewport with
    // the existing PDF position tracker, just as the legacy dialog does.
    const sheetBody = v8 ? frame.closest<HTMLElement>('.v8-sheet-body') : null;
    if (sheetBody) sheetBody.setAttribute('data-reader-scroll', '');
    const cleanup = trackPdf(frame, number);
    setRenderedPdfPage(number);
    return () => {
      cleanup?.();
      sheetBody?.removeAttribute('data-reader-scroll');
      setRenderedPdfPage(undefined);
    };
  }, [trackPdf, v8]);

  useEffect(() => {
    if (!content || resumedPdf.current) return;
    resumedPdf.current = true;
    if (book.pdf && restore?.pdfOffset !== undefined && !wide && !inlinePdf && !findInText) setSheet('original');
  }, [book.pdf, content, restore, wide, inlinePdf, findInText]);

  useLayoutEffect(() => {
    if (props.focus === 'layer') {
      if (v12On()) session.root.current?.querySelector<HTMLButtonElement>('[data-reader-mode-button]')?.focus({preventScroll:true});
      else if (v8) session.root.current?.querySelector<HTMLInputElement>('.reader-v8-layers input:checked')?.focus({preventScroll: true});
      else layerRef.current?.focus({preventScroll: true});
    }
    else if (props.focus === 'heading' && !target && !props.searchFocus) headingRef.current?.focus({preventScroll: true});
  }, [props.focus, props.searchFocus, target, v8, session.root]);
  useLayoutEffect(() => {
    if (wide && asking && !v8) askTitle.current?.focus({preventScroll: true});
  }, [wide, asking, v8]);
  useEffect(() => {
    if (v8 && props.askOnOpen && !ask.pinned) ask.pin(sectionPassage(section, layer, page));
  }, [v8, props.askOnOpen, ask.pinned, section, layer, page]);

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
    if (v8) setV8AskOpen(false);
    else {setSheet(null); askRef.current?.focus({preventScroll: true});}
  }, [v8]);

  function visit(target: ReadingTarget, nextLayer = layer, focus: Props['focus'] = 'heading') {
    session.flush();
    void navigate(sectionPath(book.id, target, nextLayer), {state: {readerFocus: focus}});
  }

  function visitSearch(hit: ReaderSearchHit, query: string, findSession?: ReaderFindSession) {
    session.flush();
    if (v8 && findSession && hit.bookId === book.id && hit.sectionId === section.id && hit.layer === layer && !(book.pdf && hit.page)) {
      setFindFocus({hit, query});
      return;
    }
    if (!v8 || !findSession) setSheet(null);
    void navigate(sectionPath(hit.bookId, hit, hit.layer), {
      state: {readerFocus: 'heading', readerSearch: {hit, query}, ...(findSession ? {readerFind: findSession} : {})},
    });
  }
  function closeFind() {setFindFocus(undefined); if (v8) setV8FindOpen(false); else setSheet(null);}
  function openFind() {if (v8) setV8FindOpen(true); else setSheet('search');}

  useEffect(() => {
    function keyboard(event: KeyboardEvent) {
      if (event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
      if (wide && asking && !v8 && event.key === 'Escape' && !session.root.current?.querySelector('dialog[open]')) {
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
        openFind();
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
  }, [asking, book.id, canRead, closeAsk, editor, layer, navigate, next, page, previous, section.id, session, sheet, wide, v8]);

  function changePage(number: number) {
    setPage(number);
    session.changed({block: null, offset: 0, fraction: 0, page: number, pdfOffset: 0});
  }

  const original = book.pdf
    ? <div data-reader-mark-layer="original" data-reader-mark-pdf=""><Suspense fallback={<p className="reader-support" role="status">Opening original PDF…</p>}>
      <PdfOriginal key={props.sourceVersion} loadUrl={loadPdf} page={page ?? 1} onPage={changePage} onReady={trackOriginal}/>
    </Suspense></div>
    : content ? <div data-reader-mark-layer="original" data-reader-passage="original"><ReadingBlocks book={book.id} content={content.original}
      references={content.references} primary={false} showFigures={v8 && inlineOriginal} onReference={openReference}/></div> : null;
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

  const contents = v8 ? <V8ReaderContents book={book} index={index} section={section} layer={layer} onVisit={() => setSheet(null)}/>
    : <ReaderContents book={book} index={index} section={section} layer={layer} onVisit={() => setSheet(null)}/>;

  function showAsk() {
    if (peek) closeReference({restoreFocus: false});
    if (v8) setV8AskOpen(true);
    else setSheet('ask');
  }
  function openAsk() {
    setAskDraft({question: '', intent: 'question', followUp: false});
    if (!ask.pinned) ask.pin(sectionPassage(section, layer, page));
    showAsk();
  }
  function matchingMarkAnchor(passage: Passage) {
    const selected = marks.selection;
    return selected?.surface.layer === passage.layer && selected.anchor?.exact === passage.anchor.exact
      ? selected.anchor : passage.anchor;
  }
  function askPassage(passage: Passage, question: string, intent: AskIntent, range?: Range) {
    const pinned = {...passage, anchor: matchingMarkAnchor(passage)};
    if (v8) {
      ask.pin(passage);
      setAskDraft({question, intent, followUp: false, range});
      showAsk();
      return;
    }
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
    if (v8) {setHighlighting({...passage, anchor}); return;}
    const saved = await marks.create({kind, layer: passage.layer, anchor, colour: 'yellow'});
    setPassageStatus(saved ? 'Passage highlighted.' : 'Could not save the highlight. Select the passage and try again.');
  }
  function share() {
    setSheet('share');
    if (sharing.canStart && !sharing.handoff && !sharing.busy && !sharing.needsEnable) {
      session.flush();
      void sharing.start();
    }
  }
  const openOriginal = () => {
    if (v8 && !book.pdf && !error && written) {
      setInlineOriginal(true);
      setOriginalReveal(request => request + 1);
    } else if (book.pdf && wide && v8) {
      setV8OriginalOpen(true);
    } else if (book.pdf && wide && !v8) {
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
  const marginAnswers = (marginLayer = layer) => <MarginAnswers owner={ownerId} book={book.id} pdf={props.hasOriginalPdf ?? book.pdf}
    section={section} index={index} structureVersion={book.structureVersion} sourceVersion={props.sourceVersion}
    loadPageTargets={props.loadPageTargets} ask={ask} edit={setEditor} layer={marginLayer}
    activePassage={asking ? ask.pinned : null} answerRequest={answerRequest} onFollowUp={passage => {
      ask.pin(passage); setAskDraft({question: '', intent: 'question', followUp: true}); showAsk();
    }}/>;
  const selectionActions = <>
    <PassageActions root={session.root} section={section.id} sending={ask.sending} onAsk={askPassage} v8={v8}
      onEdit={(passage, kind) => {void editPassage(passage, kind);}}/>
    <Dock className={passageStatus ? 'reader-passage-notice fixed' : 'sr-only'} role="status">{passageStatus}</Dock>
  </>;
  const findControls = <V8ReaderFind book={book} ownerId={ownerId} sourceVersion={props.sourceVersion}
    sectionId={section.id} content={content} readingRoot={session.root} layer={layer} session={props.findSession}
    onClose={closeFind} onClearFocus={() => setFindFocus(undefined)} onVisit={visitSearch}/>;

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

  const readingArticle = <article className="reader-section" data-reader-mark-layer={layer === 'original' ? 'original' : undefined}
    data-reader-passage={layer === 'original' && content && !error ? 'original' : undefined}
    data-reader-page={book.pdf ? page : undefined}>
    {content && !error && !v8 && <MarkToolbar marks={marks} onOpenMarks={() => setSheet('marks')}/>}
    {v8 && marks.notice && <p className="reader-support" role={marks.notice.error ? 'alert' : 'status'}>{marks.notice.message}</p>}
    {saveError && <p className="reader-support" role="status">Reading progress could not sync yet.</p>}
    {content && !error && layer === 'original' && book.pdf && (!wide || v8) && !inlinePdf &&
      <button type="button" className="reader-control reader-open-original" onClick={openOriginal} aria-haspopup="dialog">Original page</button>}
    <header className="reader-section-heading">
      {metadata && <p data-reader-mark-ignore="" data-reader-passage-ignore="">{metadata}</p>}
      <h1 id="reader-section-title" tabIndex={-1} ref={headingRef} data-reader-anchor={layer === 'original' ? heading?.id : undefined}
        data-reader-mark-page={layer === 'original' && !book.pdf ? heading?.page : undefined}>
        {heading && content && !book.pdf ? <ReadingHeading book={book.id} content={content.original}
          references={content.references} onReference={openReference}/> : section.title}
      </h1>
    </header>
    {error ? v8 ? <Banner kind="error" title="This section could not be opened." onRetry={retry}/> : <div className="reader-message">
      <p role="status">This section could not be opened.</p>
      <button type="button" className="reader-control" onClick={retry}>Try again</button>
    </div> : !content ? v8 ? <Skeleton rows={5} label="Opening section"/> : <p className="reader-support" role="status">Opening section…</p> : layer === 'original' ? <>
      {inlinePdf ? (sheet === 'original' ? null : original) : !hasOriginalText && <p className="reader-support">
        {book.pdf ? 'The original page is in the side panel.' : 'This section has no original text.'}
      </p>}
      <div className="reader-mark-blocks"><ReadingBlocks book={book.id} content={content.original}
        references={content.references} omitHeading onReference={openReference}/></div>
    </> : written ? <>
      <div className="reader-written-meta"><Attribution written={written}/>
        <button type="button" className="reader-text-button"
          onClick={v8 && !book.pdf ? () => setInlineOriginal(open => !open) : openOriginal}
          aria-expanded={v8 && !book.pdf ? inlineOriginal : undefined}
          aria-controls={v8 && !book.pdf && inlineOriginal ? originalTextId : undefined}>
          {v8 && !book.pdf && inlineOriginal ? 'Hide original' : 'Show original'}
        </button>
      </div>
      {written.stale && <p className="reader-support">The original changed after this layer was written.</p>}
      {v8 && !book.pdf && inlineOriginal && <section id={originalTextId} ref={originalTextRef} className="reader-v8-inline-original"
        aria-label="Original text" data-reader-scroll tabIndex={0}>
        <h2>Original</h2>
        {!hasOriginalText && <p className="reader-support">This section has no original text.</p>}
        {original}
      </section>}
      <div data-reader-mark-layer={layer} data-reader-passage={layer} data-reader-page={book.pdf ? page : undefined}>
        <ReadingBlocks book={book.id} content={written}
        references={content.references} layer={layer} onReference={openReference}/></div>
      <OriginalCitations book={book.id} written={written} onReference={openReference}/>
    </> : <div className="reader-message">
      <p>{LAYER_TITLE[layer]} hasn’t been written for this section yet.</p>
      <button type="button" className="reader-control" onClick={v8 ? () => {
        ask.pin(sectionPassage(section, layer, page));
        setAskDraft({question: `Write the ${LAYER_TITLE[layer]} layer for this section, with citations to the original.`, intent: 'question', followUp: false});
        showAsk();
      } : openAsk} aria-haspopup={v8 || !wide ? 'dialog' : undefined}>{v8 ? 'Write with Claude' : 'Ask Claude'}</button>
    </div>}
    {v8 && content && !error && canRead && <p className="reader-v8-selection-hint" data-reader-mark-ignore="" data-reader-passage-ignore="">Select text to ask about it, highlight it or make a card.</p>}
    <ReaderSearchPassage focus={searchFocus} fallback={searchFallback} v8={v8}/>
    {!wide && travel}
  </article>;

  return <div ref={session.root} className={v8 ? 'reader-view reader-v8' : 'reader-view'} data-layout={layout} data-mini-browser-from="reader"
    data-original-open={splitOriginal || undefined}
    data-chrome-collapsed={v8 ? chrome.collapsed : undefined} style={v8 ? display.style : undefined}
    data-v8-theme={v8 && display.display.theme !== 'app' ? display.display.theme : undefined}
    onClick={event => handleWorkspaceBrowserLink(event, {scope: browserScope, from: 'reader', miniOnly: true})}
    onClickCapture={event => {
    if (event.target instanceof Element && event.target.closest('a[href^="#/read/"]')) session.flush();
    handleWorkspaceBrowserLink(event, {scope: browserScope, from: 'reader', miniOnly: true, nestedOnly: true});
  }}>
    {v8 ? <div className="reader-v8-chrome">
      <div className="reader-v8-header-content" inert={chrome.collapsed || undefined}>
        {/* V12 (frames reader-*): Search book and a Reading tools menu; Read with Claude, Contents and Marks move into it. */}
        <AppBar title={book.title} eyebrow={headerDetail || (v12On()?'Library':'Reader')} onBack={() => {session.flush(); void navigate(book.returnTo);}}
          actions={v12On() ? [{label: 'Search book', icon: <Search/>, onClick: () => setSheet('search')}]
            : [{label: 'Read with Claude', icon: <BookOpen/>, onClick: share}]}
          menuLabel={v12On() ? 'Reading tools' : undefined}
          menu={[
            ...(v12On() ? [{label: 'Read with Claude', onClick: share}, {label: 'Contents', onClick: () => setSheet('contents')},
              {label: 'Marks', onClick: () => setSheet('marks')}] : []),
            {label: 'Bookmark this passage', onClick: () => {void marks.create({...marks.location(), kind: 'bookmark'});}, disabled: marks.working || !marks.owner},
            {label: book.pdf ? 'Original page' : 'Show original', onClick: openOriginal},
          ]}/>
        {v12On()?<div className="reader-v8-layers"><ReaderModeButton<ReadingLayer|'pdf'> value={book.pdf&&(splitOriginal||sheet==='original'||inlinePdf)?'pdf':layer} open={modeSheetOpen} onOpen={setModeSheetOpen}
          options={[...READER_LAYERS.map(choice=>({value:choice,label:choice==='crash'?'Crash plan':choice==='original'&&book.pdf?'Reading':LAYER_TITLE[choice]})),...(book.pdf?[{value:'pdf' as const,label:'Original PDF'}]:[])]}
          onChange={choice=>{if(choice==='pdf'){openOriginal();return;}setV8OriginalOpen(false);if(sheet==='original')setSheet(null);if(choice!==layer)visit({sectionId:section.id,page},choice,'layer');}}/></div>:<div className="reader-v8-layers"><Segmented label="Reading layer" value={layer}
          options={READER_LAYERS.map(choice => ({value: choice, label: LAYER_TITLE[choice]}))}
          onChange={choice => {if (choice !== layer) visit({sectionId: section.id, page}, choice, 'layer');}}/></div>}
        {/* V12: the bar has room for Search and the Reading tools menu only, so Read with Claude (and its connector opt-in)
            keeps a visible button under it, besides the menu item. */}
        {v12On() && <button type="button" className="reader-v12-share v8-control v8-action-button" aria-haspopup="dialog"
          data-connected={sharing.attached || undefined} onClick={share}><BookOpen size={16} aria-hidden="true"/>Read with Claude</button>}
      </div>
      <div className="reader-v8-progress" role="progressbar" aria-label="Book progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
        <span style={{width: `${percent}%`}}/>
      </div>
      {chrome.collapsed && <button type="button" className="reader-v8-reveal" aria-label="Show reader controls" onClick={chrome.reveal}>
        <ChevronDown size={18} aria-hidden="true"/><span className="sr-only">Show reader controls</span>
      </button>}
    </div> : <header className="reader-top">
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
    </header>}

    <div className="reader-panes">
      {wide && <aside className="reader-contents-pane" aria-labelledby="reader-contents-title">
        <h2 id="reader-contents-title">Contents</h2>{contents}
      </aside>}
      {v8 && finding && sheet !== 'original' && <div className="reader-v8-find-slot">{findControls}</div>}
      <div ref={session.scroller} className="reader-section-scroll" data-reader-scroll data-reader-pdf-scroll={inlinePdf || undefined} tabIndex={0} role="region" aria-labelledby="reader-section-title">
        {v8 ? <div className="reader-v8-margin-layout">{readingArticle}{marginAnswers()}</div> : readingArticle}
      </div>
      {splitOriginal && <aside ref={originalPane} className="reader-original-pane reader-v8-original-pane" data-reader-scroll aria-label="Original PDF beside the text" tabIndex={0}>
        <header data-reader-scroll-heading><h2>Original page</h2><button type="button" className="reader-icon" aria-label="Close original page"
          onClick={() => setV8OriginalOpen(false)}><X size={20} aria-hidden="true"/></button></header>
        {searchFocus && searchFocus.hit.layer === 'original' && searchFocus.hit.page === page &&
          <ReaderSearchPassage focus={searchFocus} fallback={searchFallback} v8/>}
        <div className="reader-v8-margin-layout">{original}{marginAnswers('original')}</div>
      </aside>}
      {wide && !v8 && (asking ? <aside className="reader-original-pane reader-ask-aside" aria-labelledby="reader-ask-title">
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

    {(!wide || v8) && peek && <ReaderReferencePeek book={book.id} peek={peek} close={closeReference} wide={false}/>}

    {v8 ? <footer className="reader-v8-tools" inert={chrome.collapsed || undefined} aria-label="Reader tools">
      <button type="button" ref={askRef} onClick={openAsk} aria-haspopup="dialog"><SquarePen size={20} aria-hidden="true"/>Ask</button>
      <button type="button" onClick={() => {
        if (wide) {session.root.current?.querySelector<HTMLElement>('.reader-contents-pane a')?.focus();}
        else setSheet('contents');
      }} aria-haspopup={wide ? undefined : 'dialog'}><List size={20} aria-hidden="true"/>Contents</button>
      <button type="button" onClick={() => {if (finding) closeFind(); else openFind();}} aria-expanded={finding}><Search size={20} aria-hidden="true"/>Find</button>
      <button type="button" onClick={() => setSheet('marks')} aria-haspopup="dialog"><Bookmark size={20} aria-hidden="true"/>Marks</button>
      <button type="button" onClick={() => setSheet('display')} aria-haspopup="dialog"><SlidersHorizontal size={20} aria-hidden="true"/>Display</button>
    </footer> : !wide && <footer className="reader-askbar">
      <button type="button" ref={askRef} className="reader-ask-prompt" onClick={openAsk} aria-haspopup="dialog">
        <span aria-hidden="true"/>Ask Claude about this section…
      </button>
      <button type="button" className="reader-icon reader-ask-icon" onClick={openAsk} aria-label="Ask Claude" aria-haspopup="dialog">
        <SquarePen size={17} aria-hidden="true"/>
      </button>
    </footer>}

    {!v8 && sheet && !(wide && asking) && <ReaderDialog key={sheet}
      title={{contents: 'Contents', search: 'Search book', marks: 'Marks', ask: 'Ask Claude', original: 'Original page', share: 'Read with Claude', display: 'Display'}[sheet]}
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
    {v8 && <>
      <AskSheet open={asking} onClose={closeAsk} ask={ask} attached={sharing.attached} initialQuestion={askDraft.question}
        readingColumn={session.scroller} range={askDraft.range}
        onViewAnswer={passage => setAnswerRequest(previous => ({passage, id: (previous?.id ?? 0) + 1}))}
        initialIntent={askDraft.intent} followUp={askDraft.followUp} returnTarget={() => sheet === 'original'
          ? session.root.current?.querySelector<HTMLElement>('.reader-pdf-bar button') ?? null : chrome.collapsed ? session.scroller.current : askRef.current}/>
      <ReaderDisplaySheet open={sheet === 'display'} onClose={() => setSheet(null)} display={display.display} onChange={display.update}/>
      {sheet && ['contents', 'marks', 'original', 'share'].includes(sheet) && <V8Sheet open onClose={() => setSheet(null)}
        title={{contents: 'Contents', marks: 'Marks', original: 'Original page', share: 'Read with Claude'}[sheet as 'contents' | 'marks' | 'original' | 'share']}
        cancelLabel="Close" initialDetent={sheet === 'original' ? 'full' : 'half'}>
        {sheet === 'contents' ? contents : sheet === 'marks' ? <V8MarksPanel marks={marks} onVisit={() => setSheet(null)} onDismiss={() => setSheet(null)}/>
          : sheet === 'original' ? <>
            {finding && <div className="reader-v8-pdf-find">{findControls}</div>}
            {marks.targetPassage && marks.targetPassage.page === page && page === renderedPdfPage &&
              <ReaderMarkPassage passage={marks.targetPassage}/>}
            {searchFocus && ['page', 'label'].includes(searchFocus.hit.kind) && searchFocus.hit.layer === 'original' &&
              searchFocus.hit.page === page && <ReaderSearchPassage focus={searchFocus} fallback v8/>}
            <div className="reader-v8-margin-layout">{original}{marginAnswers('original')}{selectionActions}</div>
          </>
          : <ReadAlongPanel sharing={sharing} index={index} section={section}/>}
      </V8Sheet>}
      <V8Sheet open={!!highlighting} onClose={() => setHighlighting(null)} title="Highlight passage" initialDetent="peek" cancelLabel="Cancel">
        <blockquote className="reader-passage-quote">{highlighting?.anchor.exact}</blockquote>
        {marks.notice?.error && <p className="reader-support" role="alert">{marks.notice.message}</p>}
        <div className="reader-v8-highlight-colours" role="group" aria-label="Highlight colour">
          {(['yellow', 'green', 'blue', 'pink'] as ReaderColour[]).map(colour => <button key={colour} type="button"
            className="v8-control v8-chip" disabled={marks.working || !marks.owner} onClick={() => {
              if (highlighting) void marks.create({kind: 'highlight', layer: highlighting.layer, anchor: highlighting.anchor, colour}).then(saved => {
                if (saved) {setHighlighting(null); setPassageStatus('Passage highlighted.');}
              });
            }}><span aria-hidden="true" data-mark-colour={colour}/>{colour[0].toUpperCase() + colour.slice(1)}</button>)}
        </div>
      </V8Sheet>
    </>}
    {editor && (v8 ? <V8Sheet open title={editor.kind === 'note' ? 'Note on this passage' : 'Make a card'} onClose={() => setEditor(null)} cancelLabel="Cancel">
      <PassageEditor edit={editor} owner={ownerId} book={book.id} projectSlug={props.projectSlug}
        onSave={message => {setEditor(null); setPassageStatus(message);}}/>
    </V8Sheet> : <ReaderDialog title={editor.kind === 'note' ? 'Note on this passage' : 'Make a card'} onClose={() => setEditor(null)}>
      <PassageEditor edit={editor} owner={ownerId} book={book.id} projectSlug={props.projectSlug}
        onSave={message => {setEditor(null); setPassageStatus(message);}}/>
    </ReaderDialog>)}
    {sheet !== 'original' && selectionActions}
    <MiniBrowserPrompt/>
  </div>;
}
